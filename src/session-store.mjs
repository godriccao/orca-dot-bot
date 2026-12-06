import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Persists ACP session bindings (`sessionId` <-> target desktop conversation metadata)
 * and recent deduplication receipts atomically in the local state directory.
 */
export class SessionStore {
  /**
   * @param {string} stateDir
   */
  constructor(stateDir) {
    this.stateDir = stateDir
    this.filePath = join(stateDir, 'sessions.json')
    /** @type {{ version: 1, sessions: Record<string, { sessionId: string, cwd: string | null, conversationTitle: string | null, conversationMatch: 'exact' | 'contains', createdAt: number, updatedAt: number, turnCount: number }>, dedupe: Array<{ key: string, fingerprint: string, replyText: string, at: number, evidence?: Record<string, unknown> }> }} */
    this.data = this.load()
  }

  load() {
    try {
      const raw = readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed && parsed.version === 1 && parsed.sessions && typeof parsed.sessions === 'object') {
        return {
          version: 1,
          sessions: parsed.sessions,
          dedupe: Array.isArray(parsed.dedupe) ? parsed.dedupe : []
        }
      }
    } catch {
      // Fresh store when missing or unreadable.
    }
    return { version: 1, sessions: {}, dedupe: [] }
  }

  save() {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmpPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`
    writeFileSync(tmpPath, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8')
    renameSync(tmpPath, this.filePath)
  }

  /**
   * @param {string} sessionId
   */
  get(sessionId) {
    return this.data.sessions[sessionId] ?? null
  }

  /**
   * @param {{ sessionId: string, cwd?: string | null, conversationTitle?: string | null, conversationMatch?: 'exact' | 'contains' }} entry
   */
  upsert(entry) {
    const now = Date.now()
    const existing = this.data.sessions[entry.sessionId]
    const record = {
      sessionId: entry.sessionId,
      cwd: entry.cwd ?? existing?.cwd ?? null,
      conversationTitle: entry.conversationTitle ?? existing?.conversationTitle ?? null,
      conversationMatch: entry.conversationMatch ?? existing?.conversationMatch ?? 'exact',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      turnCount: existing?.turnCount ?? 0
    }
    this.data.sessions[entry.sessionId] = record
    this.save()
    return record
  }

  /**
   * @param {string} sessionId
   */
  incrementTurns(sessionId) {
    const existing = this.data.sessions[sessionId]
    if (!existing) {
      return
    }
    existing.turnCount += 1
    existing.updatedAt = Date.now()
    this.save()
  }

  /**
   * @param {Array<{ key: string, fingerprint: string, replyText: string, at: number, evidence?: Record<string, unknown> }>} records
   */
  saveDedupeRecords(records) {
    this.data.dedupe = records.slice(-200)
    this.save()
  }

  getDedupeRecords() {
    return this.data.dedupe
  }
}
