#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { AcpDotServer, PACKAGE_VERSION } from '../src/acp-server.mjs'
import { BridgeError } from '../src/bridge-contract.mjs'
import { parseConfig } from '../src/config.mjs'
import { WinUiaDesktopDriver } from '../src/win-uia-driver.mjs'

const HELP_TEXT = `chatgpt-dot-acp v${PACKAGE_VERSION}
Local ACP (Agent Client Protocol) stdio bridge for a signed-in Windows ChatGPT Desktop (Dot) conversation.

Usage:
  chatgpt-dot-acp [options]                 Start ACP JSON-RPC 2.0 server on stdio
  chatgpt-dot-acp --check [options]         Compile UIA bridge and inspect local ChatGPT Desktop status
  chatgpt-dot-acp --list-conversations      List visible ChatGPT Desktop sidebar conversation titles
  chatgpt-dot-acp --verify-roundtrip [msg]  Run one guarded ACP round-trip and print verifiable evidence JSON

Options:
  --conversation <title>       Bind and verify target ChatGPT Desktop conversation title
  --conversation-match <mode>  Title match mode: exact (default) | contains
  --auto-select-conversation   Allow selecting the bound conversation in the sidebar if inactive
  --prompt-mode <mode>         Orca bot preamble handling: clean (default) | passthrough
  --window-title <hint>        Window title hint (default: ChatGPT)
  --poll-ms <ms>               Reply polling interval in ms (default: 400)
  --stable-ms <ms>             Reply stability window in ms (default: 1500)
  --timeout-ms <ms>            Maximum wait for reply in ms (default: 180000)
  --dedupe-ttl-ms <ms>         Duplicate-send idempotency TTL in ms (default: 600000)
  --state-dir <path>           Directory for session bindings and compiled bridge cache
  --audit-log <path>           Optional JSONL file path for structured verification evidence
  --version, -v                Print version
  --help, -h                   Print this help
`

async function main() {
  let config
  try {
    config = parseConfig(process.argv.slice(2), process.env)
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
    process.exit(2)
  }

  if (config.showHelp) {
    process.stdout.write(HELP_TEXT)
    return
  }

  if (config.showVersion) {
    process.stdout.write(`${PACKAGE_VERSION}\n`)
    return
  }

  const driver = new WinUiaDesktopDriver({
    stateDir: config.stateDir,
    windowTitleHint: config.windowTitleHint
  })

  if (config.mode === 'check') {
    const selfTest = await driver.selfTest()
    let desktop = null
    let desktopError = null
    try {
      const state = await driver.inspect()
      const messages = Array.isArray(state.messages) ? state.messages : []
      desktop = {
        processName: state.processName,
        windowTitle: state.windowTitle,
        activeConversationTitle: state.activeConversationTitle,
        conversationBindingSource: state.conversationBindingSource ?? null,
        conversationAmbiguous: state.conversationAmbiguous === true,
        composerInActiveDocument: state.composerInActiveDocument === true,
        documentCount: state.documentCount ?? null,
        hasComposer: state.hasComposer,
        hasSendButton: state.hasSendButton,
        isGenerating: state.isGenerating,
        messageCount: messages.length,
        userMessageCount: messages.filter((m) => m?.role === 'user').length,
        assistantMessageCount: messages.filter((m) => m?.role === 'assistant').length,
        tailRoles: messages.slice(-4).map((m) => ({
          role: m?.role ?? null,
          textLength: typeof m?.text === 'string' ? m.text.length : 0
        }))
      }
    } catch (err) {
      desktopError =
        err instanceof BridgeError
          ? { code: err.code, message: err.message, details: err.details }
          : { code: 'unknown', message: err instanceof Error ? err.message : String(err) }
    }
    process.stdout.write(
      `${JSON.stringify({ ok: desktopError === null, version: PACKAGE_VERSION, selfTest, desktop, desktopError }, null, 2)}\n`
    )
    if (desktopError) {
      process.exitCode = 1
    }
    return
  }

  if (config.mode === 'list-conversations') {
    const state = await driver.inspect()
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: true,
          processName: state.processName,
          activeConversationTitle: state.activeConversationTitle,
          conversations: state.conversations || []
        },
        null,
        2
      )}\n`
    )
    return
  }

  if (config.mode === 'verify-roundtrip') {
    const token = `ORCA-VERIFY-${randomUUID().slice(0, 8).toUpperCase()}`
    const promptText =
      config.verifyMessage ||
      `Verification ping. Reply with the exact token ${token} and nothing else.`
    const server = new AcpDotServer({ config, driver })
    const chunks = []
    server.sendFrame = (frame) => {
      if (
        frame.method === 'session/update' &&
        frame.params?.update?.sessionUpdate === 'agent_message_chunk'
      ) {
        chunks.push(frame.params.update.content?.text || '')
      }
    }
    const created = await new Promise((resolve) => {
      const orig = server.sendFrame
      server.sendFrame = (frame) => {
        if (frame.id === 1) {
          server.sendFrame = orig
          resolve(frame)
        }
      }
      void server.handleFrame({ id: 1, method: 'session/new', params: { cwd: process.cwd() } })
    })
    const sessionId = created.result.sessionId
    const result = await server.handlePrompt({
      sessionId,
      prompt: [{ type: 'text', text: promptText }],
      _meta: { clientMessageId: `verify-${token}` }
    })
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: true,
          sessionId,
          promptToken: token,
          replyText: chunks.join(''),
          stopReason: result.stopReason,
          evidence: result._meta?.dotEvidence ?? null
        },
        null,
        2
      )}\n`
    )
    return
  }

  const server = new AcpDotServer({ config, driver })
  server.attach(process.stdin, process.stdout)
  process.stdin.on('end', () => process.exit(0))
}

main().catch((err) => {
  const message =
    err instanceof BridgeError
      ? `[${err.code}] ${err.message}`
      : err instanceof Error
        ? err.message
        : String(err)
  process.stderr.write(`${message}\n`)
  process.exit(1)
})
