import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { AcpDotServer } from '../src/acp-server.mjs'
import { parseConfig } from '../src/config.mjs'

function createMockDriver(initial = {}) {
  let state = {
    ok: true,
    processName: initial.processName ?? 'ChatGPT',
    windowTitle: initial.windowTitle ?? 'Project Chat - ChatGPT',
    activeConversationTitle: initial.activeConversationTitle ?? 'Project Chat',
    conversations: initial.conversations ?? ['Project Chat', 'Other Chat'],
    messages: structuredClone(initial.messages ?? []),
    isGenerating: false,
    hasComposer: true,
    hasSendButton: true
  }
  const sent = []
  let stopCalls = 0
  let onSendHook = initial.onSend || null

  return {
    transport: 'mock-desktop-ui',
    sent,
    get stopCalls() {
      return stopCalls
    },
    setState(patch) {
      state = { ...state, ...patch }
    },
    async inspect() {
      return structuredClone(state)
    },
    async selectConversation(title) {
      if (state.conversations.includes(title)) {
        state.activeConversationTitle = title
      }
      return structuredClone(state)
    },
    async sendMessage(text) {
      sent.push(text)
      state.messages.push({ index: state.messages.length, role: 'user', text })
      if (onSendHook) {
        onSendHook(text, state)
      } else {
        // Simulate realistic streaming across two polls before settling.
        state.isGenerating = true
        const replyIndex = state.messages.length
        state.messages.push({ index: replyIndex, role: 'assistant', text: 'ACK: ' })
        setTimeout(() => {
          state.messages[replyIndex].text = `ACK: ${text}`
          state.isGenerating = false
        }, 25)
      }
      return structuredClone(state)
    },
    async stopGeneration() {
      stopCalls += 1
      state.isGenerating = false
      return structuredClone(state)
    }
  }
}

function createHarness(driver, extraArgs = []) {
  const stateDir = mkdtempSync(join(tmpdir(), 'orca-dot-test-'))
  const config = parseConfig(
    [
      '--state-dir',
      stateDir,
      '--poll-ms',
      '10',
      '--stable-ms',
      '20',
      '--timeout-ms',
      '3000',
      ...extraArgs
    ],
    {}
  )
  const server = new AcpDotServer({ config, driver })
  const input = new PassThrough()
  const output = new PassThrough()
  const frames = []
  let buf = ''
  output.on('data', (chunk) => {
    buf += chunk.toString('utf8')
    let nl
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (line) {
        frames.push(JSON.parse(line))
      }
    }
  })
  server.attach(input, output)

  const rpc = (id, method, params = {}) =>
    new Promise((resolve) => {
      const check = () => {
        const idx = frames.findIndex((f) => f.id === id)
        if (idx !== -1) {
          resolve(frames[idx])
          return
        }
        setTimeout(check, 5)
      }
      input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      check()
    })

  const cleanup = () => {
    input.end()
    rmSync(stateDir, { recursive: true, force: true })
  }

  return { server, rpc, frames, cleanup, stateDir }
}

test('ACP initialize -> session/new -> streaming session/prompt -> session/load round-trip', async () => {
  const driver = createMockDriver()
  const h = createHarness(driver, ['--conversation', 'Project Chat'])
  try {
    const init = await h.rpc(1, 'initialize', { protocolVersion: 1 })
    assert.equal(init.result.protocolVersion, 1)
    assert.equal(init.result.agentCapabilities.loadSession, true)
    assert.equal(init.result._meta.modelState.currentModelId, 'chatgpt-dot-desktop')

    const created = await h.rpc(2, 'session/new', { cwd: '/tmp/workspace' })
    assert.ok(created.result.sessionId.startsWith('dot-'))

    const promptRes = await h.rpc(3, 'session/prompt', {
      sessionId: created.result.sessionId,
      prompt: [{ type: 'text', text: 'PING-001' }],
      _meta: { promptId: 'p-1', clientMessageId: 'cm-1' }
    })

    assert.equal(promptRes.result.stopReason, 'end_turn')
    const evidence = promptRes.result._meta.dotEvidence
    assert.equal(evidence.author.actualRole, 'assistant')
    assert.equal(evidence.author.verified, true)
    assert.equal(evidence.sessionOwnership.verified, true)
    assert.equal(evidence.sessionOwnership.boundConversationTitle, 'Project Chat')
    assert.equal(evidence.noIntermediateModel.spawnedModelSubprocesses, 0)
    assert.equal(evidence.noIntermediateModel.externalModelApiCalls, 0)

    const chunks = h.frames
      .filter(
        (f) =>
          f.method === 'session/update' &&
          f.params?.update?.sessionUpdate === 'agent_message_chunk'
      )
      .map((f) => f.params.update.content.text)
    assert.equal(chunks.join(''), 'ACK: PING-001')
    assert.equal(driver.sent.length, 1)

    const loaded = await h.rpc(4, 'session/load', { sessionId: created.result.sessionId })
    assert.ok(loaded.result.models)
  } finally {
    h.cleanup()
  }
})

test('session/cancel aborts waiting turn and invokes desktop stop button', async () => {
  const driver = createMockDriver({
    onSend(_text, state) {
      state.isGenerating = true
    }
  })
  const h = createHarness(driver, ['--conversation', 'Project Chat'])
  try {
    const created = await h.rpc(1, 'session/new', {})
    const promptPromise = h.rpc(2, 'session/prompt', {
      sessionId: created.result.sessionId,
      prompt: [{ type: 'text', text: 'long task' }]
    })
    await new Promise((r) => setTimeout(r, 40))
    const cancelRes = await h.rpc(3, 'session/cancel', {
      sessionId: created.result.sessionId
    })
    assert.deepEqual(cancelRes.result, {})
    const promptRes = await promptPromise
    assert.equal(promptRes.result.stopReason, 'cancelled')
    assert.equal(driver.stopCalls, 1)
  } finally {
    h.cleanup()
  }
})

test('completes turn when virtualized desktop message list trims top turns so count stays <= baseline', async () => {
  const driver = createMockDriver({
    messages: [
      { index: 0, role: 'user', text: 'older prompt' },
      { index: 1, role: 'assistant', text: 'older assistant reply' }
    ],
    onSend(text, state) {
      // Simulate virtualized DOM dropping oldest user + assistant row while adding new turn at bottom.
      state.messages.shift()
      state.messages.shift()
      state.messages.push({ index: 2, role: 'assistant', text: `Virtual reply: ${text}` })
      state.isGenerating = false
    }
  })
  const h = createHarness(driver, ['--conversation', 'Project Chat'])
  try {
    const created = await h.rpc(1, 'session/new', {})
    const res = await h.rpc(2, 'session/prompt', {
      sessionId: created.result.sessionId,
      prompt: [{ type: 'text', text: 'PING-VIRTUAL' }]
    })
    assert.equal(res.result.stopReason, 'end_turn')
    const chunks = h.frames
      .filter(
        (f) =>
          f.method === 'session/update' &&
          f.params?.update?.sessionUpdate === 'agent_message_chunk'
      )
      .map((f) => f.params.update.content.text)
    assert.equal(chunks.join(''), 'Virtual reply: PING-VIRTUAL')
  } finally {
    h.cleanup()
  }
})
