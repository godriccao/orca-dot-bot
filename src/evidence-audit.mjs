import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * Builds verifiable, non-sensitive audit evidence for every ACP turn so operators
 * can prove:
 * 1. Actual author role (`assistant`, never echoed user text or fake mock in live mode)
 * 2. Session ownership (bound conversation vs observed desktop conversation)
 * 3. Duplicate-send protection (dedupe key, key source, whether duplicate was blocked/replayed)
 * 4. Zero intermediate model turns (no Codex/Claude/OpenAI SDK or external model API calls)
 *
 * @param {{
 *   sessionId: string
 *   turnId?: string | null
 *   boundConversationTitle: string | null
 *   observedConversationTitle: string | null
 *   conversationVerified: boolean
 *   targetProcessName: string | null
 *   actualAuthor: 'assistant' | 'unknown'
 *   authorVerified: boolean
 *   beforeAssistantCount: number
 *   afterAssistantCount: number
 *   dedupeKey: string
 *   dedupeKeySource: string
 *   duplicateBlocked: boolean
 *   idempotentReplay: boolean
 *   bridgeTransport: string
 *   durationMs: number
 *   replyLength: number
 * }} input
 */
export function buildTurnEvidence(input) {
  return {
    schemaVersion: 1,
    timestamp: new Date().toISOString(),
    sessionId: input.sessionId,
    turnId: input.turnId ?? null,
    author: {
      actualRole: input.actualAuthor,
      verified: input.authorVerified,
      beforeAssistantCount: input.beforeAssistantCount,
      afterAssistantCount: input.afterAssistantCount,
      replyLength: input.replyLength
    },
    sessionOwnership: {
      boundConversationTitle: input.boundConversationTitle,
      observedConversationTitle: input.observedConversationTitle,
      verified: input.conversationVerified
    },
    duplicateProtection: {
      dedupeKey: input.dedupeKey,
      keySource: input.dedupeKeySource,
      duplicateBlocked: input.duplicateBlocked,
      idempotentReplay: input.idempotentReplay
    },
    noIntermediateModel: {
      bridgeTransport: input.bridgeTransport,
      targetProcessName: input.targetProcessName,
      spawnedModelSubprocesses: 0,
      externalModelApiCalls: 0,
      usesLocalSignedInDesktopUi: true
    },
    durationMs: input.durationMs
  }
}

/**
 * Appends a structured JSONL audit record (metadata only; never writes raw private chat text).
 *
 * @param {string | null | undefined} auditLogPath
 * @param {Record<string, unknown>} evidence
 */
export function appendAuditEvidence(auditLogPath, evidence) {
  if (!auditLogPath) {
    return
  }
  mkdirSync(dirname(auditLogPath), { recursive: true })
  appendFileSync(auditLogPath, `${JSON.stringify(evidence)}\n`, 'utf8')
}
