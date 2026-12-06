import { createHash } from 'node:crypto'
import { canonicalizeMessage } from './prompt-normalizer.mjs'

/**
 * Protects desktop UI automation against duplicate message sends caused by
 * RPC retries, session reconnects, or concurrent turn dispatches.
 */
export class DedupeGuard {
  /**
   * @param {{ ttlMs?: number, now?: () => number, initialRecords?: Array<{ key: string, fingerprint: string, replyText: string, at: number, evidence?: Record<string, unknown> }> }} [options]
   */
  constructor(options = {}) {
    this.ttlMs = options.ttlMs ?? 10 * 60 * 1000
    this.now = options.now ?? (() => Date.now())
    /** @type {Map<string, { key: string, fingerprint: string, replyText: string, at: number, evidence?: Record<string, unknown> }>} */
    this.completedByKey = new Map()
    /** @type {Set<string>} */
    this.inFlightSessions = new Set()
    /** @type {Set<string>} */
    this.inFlightKeys = new Set()

    for (const rec of options.initialRecords ?? []) {
      if (rec && typeof rec.key === 'string') {
        this.completedByKey.set(rec.key, rec)
      }
    }
  }

  /**
   * Computes a deterministic deduplication key for an ACP prompt request.
   * Prefers explicit caller IDs (`clientMessageId`, `promptId`, `operationId`) when present;
   * falls back to session + normalized prompt hash.
   *
   * @param {{ sessionId: string, text: string, clientMessageId?: string | null, promptId?: string | null, operationId?: string | null }} input
   * @returns {{ key: string, fingerprint: string, keySource: 'clientMessageId' | 'promptId' | 'operationId' | 'content-hash' }}
   */
  computeKey(input) {
    const normalized = canonicalizeMessage(input.text)
    const fingerprint = createHash('sha256')
      .update(`${input.sessionId}\0${normalized}`)
      .digest('hex')
      .slice(0, 24)

    if (input.clientMessageId && String(input.clientMessageId).trim()) {
      return {
        key: `${input.sessionId}:cmid:${String(input.clientMessageId).trim()}`,
        fingerprint,
        keySource: 'clientMessageId'
      }
    }
    if (input.operationId && String(input.operationId).trim()) {
      return {
        key: `${input.sessionId}:op:${String(input.operationId).trim()}`,
        fingerprint,
        keySource: 'operationId'
      }
    }
    if (input.promptId && String(input.promptId).trim()) {
      return {
        key: `${input.sessionId}:pid:${String(input.promptId).trim()}`,
        fingerprint,
        keySource: 'promptId'
      }
    }
    return {
      key: `${input.sessionId}:hash:${fingerprint}`,
      fingerprint,
      keySource: 'content-hash'
    }
  }

  prune() {
    const cutoff = this.now() - this.ttlMs
    for (const [key, entry] of this.completedByKey.entries()) {
      if (entry.at < cutoff) {
        this.completedByKey.delete(key)
      }
    }
  }

  /**
   * Checks whether the key was already completed within TTL (for idempotent replay without re-sending).
   * Only replays on explicit ID keys or exact-same content hash within TTL when `allowContentReplay` is true.
   *
   * @param {{ key: string, keySource: string }} keyInfo
   * @param {{ allowContentReplay?: boolean }} [options]
   */
  findCompleted(keyInfo, options = {}) {
    this.prune()
    const record = this.completedByKey.get(keyInfo.key)
    if (!record) {
      return null
    }
    if (keyInfo.keySource === 'content-hash' && !options.allowContentReplay) {
      return null
    }
    return record
  }

  /**
   * Checks desktop conversation tail against the outbound message to block accidental double-send
   * immediately after a crash/reconnect where the user message already landed in ChatGPT Desktop.
   *
   * @param {{ outboundText: string, messages: Array<{ role: string, text: string }>, keySource: string }} input
   * @returns {{ duplicate: boolean, reason: string | null, existingAssistantReply: string | null }}
   */
  checkDesktopTail(input) {
    const messages = Array.isArray(input.messages) ? input.messages : []
    if (messages.length === 0) {
      return { duplicate: false, reason: null, existingAssistantReply: null }
    }
    const target = canonicalizeMessage(input.outboundText)
    const last = messages[messages.length - 1]
    if (last && last.role === 'user' && canonicalizeMessage(last.text) === target) {
      return {
        duplicate: true,
        reason: 'identical_unanswered_user_tail',
        existingAssistantReply: null
      }
    }
    // If caller supplied an explicit idempotency key (clientMessageId/promptId/operationId)
    // and the immediately preceding turn already has the exact same user message + assistant reply,
    // treat as duplicate retry.
    if (input.keySource !== 'content-hash' && messages.length >= 2) {
      const prev = messages[messages.length - 2]
      if (
        prev &&
        prev.role === 'user' &&
        last &&
        last.role === 'assistant' &&
        canonicalizeMessage(prev.text) === target &&
        canonicalizeMessage(last.text).length > 0
      ) {
        return {
          duplicate: true,
          reason: 'identical_answered_tail_with_id',
          existingAssistantReply: last.text
        }
      }
    }
    return { duplicate: false, reason: null, existingAssistantReply: null }
  }

  /**
   * Acquires single-flight lock for both session and dedupe key.
   *
   * @param {string} sessionId
   * @param {string} key
   * @returns {() => void}
   */
  acquire(sessionId, key) {
    if (this.inFlightKeys.has(key)) {
      throw new Error(`Duplicate in-flight prompt blocked for key ${key}`)
    }
    if (this.inFlightSessions.has(sessionId)) {
      throw new Error(`Another prompt is already in flight for session ${sessionId}`)
    }
    this.inFlightSessions.add(sessionId)
    this.inFlightKeys.add(key)
    let released = false
    return () => {
      if (!released) {
        released = true
        this.inFlightSessions.delete(sessionId)
        this.inFlightKeys.delete(key)
      }
    }
  }

  /**
   * Records a completed turn for idempotent retry handling.
   *
   * @param {{ key: string, fingerprint: string, replyText: string, evidence?: Record<string, unknown> }} record
   */
  recordCompleted(record) {
    this.prune()
    this.completedByKey.set(record.key, {
      ...record,
      at: this.now()
    })
  }

  exportRecords() {
    this.prune()
    return Array.from(this.completedByKey.values())
  }
}
