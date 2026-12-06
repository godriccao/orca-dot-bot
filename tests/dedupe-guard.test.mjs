import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AcpDotServer } from '../src/acp-server.mjs'
import { parseConfig } from '../src/config.mjs'
import { DedupeGuard } from '../src/dedupe-guard.mjs'

test('DedupeGuard blocks duplicate retries with same clientMessageId without re-sending to desktop', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'orca-dot-dedupe-'))
  try {
    let sendCount = 0
    const state = {
      ok: true,
      processName: 'ChatGPT',
      activeConversationTitle: 'Team Chat',
      messages: [],
      isGenerating: false
    }
    const driver = {
      transport: 'mock-desktop-ui',
      async inspect() {
        return structuredClone(state)
      },
      async selectConversation() {
        return structuredClone(state)
      },
      async sendMessage(text) {
        sendCount += 1
        state.messages.push({ role: 'user', text })
        state.messages.push({ role: 'assistant', text: `Reply #${sendCount}: ${text}` })
        return structuredClone(state)
      },
      async stopGeneration() {
        return structuredClone(state)
      }
    }

    const config = parseConfig(
      ['--state-dir', stateDir, '--conversation', 'Team Chat', '--poll-ms', '5', '--stable-ms', '10'],
      {}
    )
    const server = new AcpDotServer({ config, driver })
    const sentFrames = []
    server.sendFrame = (f) => sentFrames.push(f)

    await server.handleFrame({ id: 1, method: 'session/new', params: {} })
    const sessionId = sentFrames.find((f) => f.id === 1).result.sessionId

    const first = await server.handlePrompt({
      sessionId,
      prompt: [{ type: 'text', text: 'Hello Dot' }],
      _meta: { clientMessageId: 'msg-100' }
    })
    assert.equal(sendCount, 1)
    assert.equal(first._meta.dotEvidence.duplicateProtection.duplicateBlocked, false)

    // Retry with identical clientMessageId must NOT touch driver.sendMessage again.
    const second = await server.handlePrompt({
      sessionId,
      prompt: [{ type: 'text', text: 'Hello Dot' }],
      _meta: { clientMessageId: 'msg-100' }
    })
    assert.equal(sendCount, 1)
    assert.equal(second._meta.dotEvidence.duplicateProtection.duplicateBlocked, true)
    assert.equal(second._meta.dotEvidence.duplicateProtection.idempotentReplay, true)
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('DedupeGuard detects identical unanswered user tail after reconnect and avoids double-send', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'orca-dot-tail-'))
  try {
    let sendCount = 0
    let inspectCalls = 0
    const state = {
      ok: true,
      processName: 'ChatGPT',
      activeConversationTitle: 'Team Chat',
      messages: [{ role: 'user', text: 'Already landed prompt' }],
      isGenerating: true
    }
    const driver = {
      transport: 'mock-desktop-ui',
      async inspect() {
        inspectCalls += 1
        if (inspectCalls >= 2) {
          state.messages = [
            { role: 'user', text: 'Already landed prompt' },
            { role: 'assistant', text: 'Dot finished replying' }
          ]
          state.isGenerating = false
        }
        return structuredClone(state)
      },
      async selectConversation() {
        return structuredClone(state)
      },
      async sendMessage() {
        sendCount += 1
        return structuredClone(state)
      },
      async stopGeneration() {
        return structuredClone(state)
      }
    }

    const config = parseConfig(
      ['--state-dir', stateDir, '--conversation', 'Team Chat', '--poll-ms', '5', '--stable-ms', '10'],
      {}
    )
    const server = new AcpDotServer({ config, driver })
    const chunks = []
    server.sendFrame = (f) => {
      if (f.method === 'session/update') {
        chunks.push(f.params.update.content.text)
      }
    }

    const res = await server.handlePrompt({
      sessionId: 'dot-reconnect-1',
      prompt: [{ type: 'text', text: 'Already landed prompt' }]
    })
    assert.equal(sendCount, 0)
    assert.equal(chunks.join(''), 'Dot finished replying')
    assert.equal(res._meta.dotEvidence.duplicateProtection.duplicateBlocked, true)
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('DedupeGuard single-flight lock rejects overlapping in-flight prompts', () => {
  const guard = new DedupeGuard()
  const release = guard.acquire('s1', 'k1')
  assert.throws(() => guard.acquire('s1', 'k2'), /already in flight/i)
  assert.throws(() => guard.acquire('s2', 'k1'), /Duplicate in-flight/i)
  release()
  const release2 = guard.acquire('s1', 'k1')
  release2()
})
