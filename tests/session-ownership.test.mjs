import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AcpDotServer } from '../src/acp-server.mjs'
import { BRIDGE_ERROR_CODES } from '../src/bridge-contract.mjs'
import { parseConfig } from '../src/config.mjs'

test('refuses to send when active ChatGPT conversation does not match bound session', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'orca-dot-owner-'))
  try {
    let sendCount = 0
    const driver = {
      transport: 'mock-desktop-ui',
      async inspect() {
        return {
          ok: true,
          processName: 'ChatGPT',
          activeConversationTitle: 'Unrelated Personal Chat',
          messages: [],
          isGenerating: false
        }
      },
      async selectConversation() {
        throw new Error('selectConversation should not be called without --auto-select-conversation')
      },
      async sendMessage() {
        sendCount += 1
      },
      async stopGeneration() {}
    }

    const config = parseConfig(
      ['--state-dir', stateDir, '--conversation', 'Work Assistant', '--poll-ms', '5', '--stable-ms', '10'],
      {}
    )
    const server = new AcpDotServer({ config, driver })
    await assert.rejects(
      () =>
        server.handlePrompt({
          sessionId: 'dot-bound-1',
          prompt: [{ type: 'text', text: 'Should be refused' }]
        }),
      (err) => err.code === BRIDGE_ERROR_CODES.CONVERSATION_MISMATCH
    )
    assert.equal(sendCount, 0)
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('refuses to bridge a non-ChatGPT process (prevents impersonation by another model CLI)', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'orca-dot-proc-'))
  try {
    const driver = {
      transport: 'mock-desktop-ui',
      async inspect() {
        return {
          ok: true,
          processName: 'codex',
          activeConversationTitle: 'Work Assistant',
          messages: [],
          isGenerating: false
        }
      },
      async selectConversation() {},
      async sendMessage() {},
      async stopGeneration() {}
    }

    const config = parseConfig(['--state-dir', stateDir, '--conversation', 'Work Assistant'], {})
    const server = new AcpDotServer({ config, driver })
    await assert.rejects(
      () =>
        server.handlePrompt({
          sessionId: 'dot-proc-1',
          prompt: [{ type: 'text', text: 'Hello' }]
        }),
      (err) => err.code === BRIDGE_ERROR_CODES.PROCESS_MISMATCH
    )
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('never treats echoed user message as an assistant reply (strict author verification)', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'orca-dot-author-'))
  try {
    const state = {
      ok: true,
      processName: 'ChatGPT',
      activeConversationTitle: 'Work Assistant',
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
        // Only a user node appears; no assistant node ever arrives.
        state.messages.push({ role: 'user', text })
        return structuredClone(state)
      },
      async stopGeneration() {}
    }

    const config = parseConfig(
      [
        '--state-dir',
        stateDir,
        '--conversation',
        'Work Assistant',
        '--poll-ms',
        '10',
        '--stable-ms',
        '15',
        '--timeout-ms',
        '80'
      ],
      {}
    )
    const server = new AcpDotServer({ config, driver })
    await assert.rejects(
      () =>
        server.handlePrompt({
          sessionId: 'dot-author-1',
          prompt: [{ type: 'text', text: 'Echo only test' }]
        }),
      (err) => err.code === BRIDGE_ERROR_CODES.REPLY_TIMEOUT
    )
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('refuses generic window title fallback (e.g. ChatGPT) even when sidebar lists target name', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'orca-dot-generic-'))
  try {
    let sendCount = 0
    const driver = {
      transport: 'mock-desktop-ui',
      async inspect() {
        return {
          ok: true,
          processName: 'ChatGPT',
          windowTitle: 'ChatGPT',
          activeConversationTitle: 'ChatGPT',
          conversationBindingSource: 'generic_document_title',
          conversations: ['Work Assistant'],
          messages: [],
          isGenerating: false
        }
      },
      async selectConversation() {
        throw new Error('selectConversation should not run without --auto-select-conversation')
      },
      async sendMessage() {
        sendCount += 1
      },
      async stopGeneration() {}
    }

    const config = parseConfig(['--state-dir', stateDir, '--conversation', 'Work Assistant'], {})
    const server = new AcpDotServer({ config, driver })
    await assert.rejects(
      () =>
        server.handlePrompt({
          sessionId: 'dot-generic-1',
          prompt: [{ type: 'text', text: 'Should refuse generic ChatGPT title' }]
        }),
      (err) => err.code === BRIDGE_ERROR_CODES.CONVERSATION_MISMATCH
    )
    assert.equal(sendCount, 0)
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('refuses ambiguous active composer documents cleanly without sending', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'orca-dot-ambiguous-'))
  try {
    let sendCount = 0
    const driver = {
      transport: 'mock-desktop-ui',
      async inspect() {
        return {
          ok: true,
          processName: 'ChatGPT',
          activeConversationTitle: 'Work Assistant',
          conversationAmbiguous: true,
          ambiguousDocumentTitles: ['Work Assistant', 'OtherChat'],
          messages: [],
          isGenerating: false
        }
      },
      async selectConversation() {},
      async sendMessage() {
        sendCount += 1
      },
      async stopGeneration() {}
    }

    const config = parseConfig(['--state-dir', stateDir, '--conversation', 'Work Assistant'], {})
    const server = new AcpDotServer({ config, driver })
    await assert.rejects(
      () =>
        server.handlePrompt({
          sessionId: 'dot-ambig-1',
          prompt: [{ type: 'text', text: 'Should refuse ambiguous documents' }]
        }),
      (err) => err.code === BRIDGE_ERROR_CODES.CONVERSATION_MISMATCH
    )
    assert.equal(sendCount, 0)
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})
