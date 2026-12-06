#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AcpDotServer } from '../src/acp-server.mjs'
import { parseConfig } from '../src/config.mjs'
import { WinUiaDesktopDriver } from '../src/win-uia-driver.mjs'

const args = process.argv.slice(2)
const isMock = args.includes('--mock') || !args.includes('--desktop')
const filteredArgs = args.filter((a) => a !== '--mock' && a !== '--desktop')

async function runMockVerification() {
  const stateDir = mkdtempSync(join(tmpdir(), 'orca-dot-verify-'))
  try {
    const token = `ORCA-MOCK-${randomUUID().slice(0, 6).toUpperCase()}`
    let sendCount = 0
    const state = {
      ok: true,
      processName: 'ChatGPT',
      activeConversationTitle: 'Demo Assistant',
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
        state.messages.push({ role: 'assistant', text: token })
        return structuredClone(state)
      },
      async stopGeneration() {
        return structuredClone(state)
      }
    }

    const config = parseConfig(
      ['--state-dir', stateDir, '--conversation', 'Demo Assistant', '--poll-ms', '5', '--stable-ms', '10'],
      {}
    )
    const server = new AcpDotServer({ config, driver })
    const chunks = []
    server.sendFrame = (frame) => {
      if (frame.method === 'session/update') {
        chunks.push(frame.params?.update?.content?.text || '')
      }
    }

    const first = await server.handlePrompt({
      sessionId: 'dot-verify-session',
      prompt: [{ type: 'text', text: `Reply with ${token}` }],
      _meta: { clientMessageId: `verify-${token}` }
    })
    const duplicate = await server.handlePrompt({
      sessionId: 'dot-verify-session',
      prompt: [{ type: 'text', text: `Reply with ${token}` }],
      _meta: { clientMessageId: `verify-${token}` }
    })

    const report = {
      mode: 'mock',
      ok:
        chunks.slice(0, 1).join('') === token &&
        sendCount === 1 &&
        first._meta.dotEvidence.author.verified === true &&
        first._meta.dotEvidence.sessionOwnership.verified === true &&
        first._meta.dotEvidence.noIntermediateModel.spawnedModelSubprocesses === 0 &&
        duplicate._meta.dotEvidence.duplicateProtection.duplicateBlocked === true,
      sendCount,
      firstEvidence: first._meta.dotEvidence,
      duplicateRetryEvidence: duplicate._meta.dotEvidence
    }

    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    if (!report.ok) {
      process.exitCode = 1
    }
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
}

async function runDesktopVerification() {
  const config = parseConfig(filteredArgs, process.env)
  const driver = new WinUiaDesktopDriver({
    stateDir: config.stateDir,
    windowTitleHint: config.windowTitleHint
  })
  const token = `ORCA-LIVE-${randomUUID().slice(0, 6).toUpperCase()}`
  const server = new AcpDotServer({ config, driver })
  const chunks = []
  server.sendFrame = (frame) => {
    if (frame.method === 'session/update') {
      chunks.push(frame.params?.update?.content?.text || '')
    }
  }
  const res = await server.handlePrompt({
    sessionId: `dot-live-${randomUUID().slice(0, 8)}`,
    prompt: [
      {
        type: 'text',
        text: `Verification ping. Reply with the exact token ${token} and nothing else.`
      }
    ],
    _meta: { clientMessageId: `live-${token}` }
  })
  const replyText = chunks.join('').trim()
  const report = {
    mode: 'desktop',
    ok: replyText.includes(token) && res._meta?.dotEvidence?.author?.verified === true,
    expectedToken: token,
    replyText,
    evidence: res._meta?.dotEvidence ?? null
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  if (!report.ok) {
    process.exitCode = 1
  }
}

if (isMock) {
  await runMockVerification()
} else {
  await runDesktopVerification()
}
