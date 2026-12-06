import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { appendAuditEvidence, buildTurnEvidence } from '../src/evidence-audit.mjs'
import { WinUiaDesktopDriver, resolveWindowsCscPath } from '../src/win-uia-driver.mjs'

test('buildTurnEvidence records author, ownership, dedupe, and zero intermediate models', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orca-dot-audit-'))
  try {
    const logPath = join(dir, 'audit.jsonl')
    const ev = buildTurnEvidence({
      sessionId: 'dot-1',
      turnId: 'turn-1',
      boundConversationTitle: 'Project Chat',
      observedConversationTitle: 'Project Chat',
      conversationVerified: true,
      targetProcessName: 'ChatGPT',
      actualAuthor: 'assistant',
      authorVerified: true,
      beforeAssistantCount: 2,
      afterAssistantCount: 3,
      dedupeKey: 'dot-1:cmid:1',
      dedupeKeySource: 'clientMessageId',
      duplicateBlocked: false,
      idempotentReplay: false,
      bridgeTransport: 'windows-ui-automation',
      durationMs: 420,
      replyLength: 14
    })
    appendAuditEvidence(logPath, ev)
    const parsed = JSON.parse(readFileSync(logPath, 'utf8').trim())
    assert.equal(parsed.author.actualRole, 'assistant')
    assert.equal(parsed.sessionOwnership.verified, true)
    assert.equal(parsed.noIntermediateModel.spawnedModelSubprocesses, 0)
    assert.equal(parsed.noIntermediateModel.externalModelApiCalls, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test(
  'ChatGptDotBridge.cs compiles cleanly with built-in Windows csc.exe and passes self-test',
  { skip: process.platform !== 'win32' || !resolveWindowsCscPath() },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orca-dot-uia-'))
    try {
      const driver = new WinUiaDesktopDriver({ stateDir: dir })
      const result = await driver.selfTest()
      assert.equal(result.ok, true)
      assert.equal(result.bridge, 'ChatGptDotBridge')
      assert.equal(typeof result.desktopName, 'string')
      const rules = await driver.invokeBridge(['self-test-rules'])
      assert.equal(rules.ok, true)
      assert.equal(rules.checksPassed, 7)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
)
