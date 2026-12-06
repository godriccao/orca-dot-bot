import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import {
  BRIDGE_ERROR_CODES,
  BridgeError,
  isAllowedChatGptProcess,
  isGenericConversationTitle,
  matchesConversationTitle
} from './bridge-contract.mjs'
import { DEFAULT_MODEL_ID, DEFAULT_MODEL_NAME } from './config.mjs'
import { DedupeGuard } from './dedupe-guard.mjs'
import { appendAuditEvidence, buildTurnEvidence } from './evidence-audit.mjs'
import { canonicalizeMessage, normalizePromptForDot } from './prompt-normalizer.mjs'
import { SessionStore } from './session-store.mjs'

export const PACKAGE_VERSION = '0.1.0-alpha.2'

/**
 * Standard Agent Client Protocol (ACP) JSON-RPC 2.0 server over stdio (or injected streams).
 * Drives a local signed-in ChatGPT Desktop (Dot) conversation through a desktop UI driver
 * without spawning any intermediate LLM/Codex turns.
 */
export class AcpDotServer {
  /**
   * @param {{
   *   config: ReturnType<import('./config.mjs').parseConfig>
   *   driver: {
   *     transport: string
   *     inspect: (signal?: AbortSignal) => Promise<any>
   *     selectConversation: (title: string, matchMode?: 'exact' | 'contains', signal?: AbortSignal) => Promise<any>
   *     sendMessage: (text: string, signal?: AbortSignal) => Promise<any>
   *     stopGeneration: () => Promise<any>
   *   }
   *   sessionStore?: SessionStore
   *   dedupeGuard?: DedupeGuard
   *   sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
   *   now?: () => number
   *   version?: string
   * }} options
   */
  constructor(options) {
    this.config = options.config
    this.driver = options.driver
    this.version = options.version || PACKAGE_VERSION
    this.now = options.now ?? (() => Date.now())
    this.sleep = options.sleep ?? ((ms, signal) => delay(ms, undefined, { signal }))
    this.sessionStore = options.sessionStore ?? new SessionStore(this.config.stateDir)
    this.dedupeGuard =
      options.dedupeGuard ??
      new DedupeGuard({
        ttlMs: this.config.dedupeTtlMs,
        now: this.now,
        initialRecords: this.sessionStore.getDedupeRecords()
      })
    /** @type {Map<string, AbortController>} */
    this.activeTurns = new Map()
    /** @type {(frame: Record<string, unknown>) => void} */
    this.sendFrame = () => {}
  }

  modelState() {
    return {
      currentModelId: DEFAULT_MODEL_ID,
      availableModels: [
        {
          modelId: DEFAULT_MODEL_ID,
          name: DEFAULT_MODEL_NAME
        }
      ]
    }
  }

  /**
   * Attaches JSON-RPC newline-delimited framing to `input` and `output` streams.
   *
   * @param {NodeJS.ReadableStream} [input=process.stdin]
   * @param {NodeJS.WritableStream} [output=process.stdout]
   */
  attach(input = process.stdin, output = process.stdout) {
    this.sendFrame = (frame) => {
      output.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`)
    }

    const rl = createInterface({ input, crlfDelay: Infinity })
    rl.on('line', (line) => {
      const trimmed = line.trim()
      if (!trimmed) {
        return
      }
      let frame
      try {
        frame = JSON.parse(trimmed)
      } catch {
        this.sendFrame({
          id: null,
          error: { code: -32700, message: 'Parse error' }
        })
        return
      }
      void this.handleFrame(frame)
    })

    return rl
  }

  /**
   * Processes one incoming JSON-RPC frame.
   *
   * @param {any} frame
   */
  async handleFrame(frame) {
    if (!frame || typeof frame !== 'object' || typeof frame.method !== 'string') {
      return
    }
    const hasId = frame.id !== undefined && frame.id !== null
    const reply = (result) => {
      if (hasId) {
        this.sendFrame({ id: frame.id, result })
      }
    }
    const replyError = (code, message, data) => {
      if (hasId) {
        this.sendFrame({
          id: frame.id,
          error: { code, message, ...(data ? { data } : {}) }
        })
      }
    }

    try {
      switch (frame.method) {
        case 'initialize':
          return reply({
            protocolVersion: 1,
            agentInfo: {
              name: 'orca-dot-bot',
              version: this.version
            },
            agentCapabilities: {
              loadSession: true,
              sessionCapabilities: {
                resume: {}
              },
              promptCapabilities: {
                image: false
              }
            },
            _meta: {
              modelState: this.modelState(),
              bridgeTransport: this.driver.transport
            }
          })

        case 'session/new': {
          const params = frame.params && typeof frame.params === 'object' ? frame.params : {}
          const sessionId = `dot-${randomUUID()}`
          const metaTitle =
            typeof params._meta?.conversationTitle === 'string' && params._meta.conversationTitle.trim()
              ? params._meta.conversationTitle.trim()
              : null
          const record = this.sessionStore.upsert({
            sessionId,
            cwd: typeof params.cwd === 'string' ? params.cwd : null,
            conversationTitle: metaTitle ?? this.config.conversationTitle,
            conversationMatch: this.config.conversationMatch
          })
          return reply({
            sessionId: record.sessionId,
            models: this.modelState()
          })
        }

        case 'session/load':
        case 'session/resume': {
          const params = frame.params && typeof frame.params === 'object' ? frame.params : {}
          const sessionId = typeof params.sessionId === 'string' ? params.sessionId.trim() : ''
          if (!sessionId) {
            return replyError(-32602, 'Missing sessionId')
          }
          const existing = this.sessionStore.get(sessionId)
          if (!existing) {
            this.sessionStore.upsert({
              sessionId,
              cwd: typeof params.cwd === 'string' ? params.cwd : null,
              conversationTitle: this.config.conversationTitle,
              conversationMatch: this.config.conversationMatch
            })
          }
          return reply({
            models: this.modelState()
          })
        }

        case 'session/set_model':
          return reply({})

        case 'session/cancel': {
          const sessionId =
            frame.params && typeof frame.params.sessionId === 'string'
              ? frame.params.sessionId
              : null
          if (sessionId) {
            const controller = this.activeTurns.get(sessionId)
            if (controller) {
              controller.abort()
            }
          } else {
            for (const controller of this.activeTurns.values()) {
              controller.abort()
            }
          }
          return reply({})
        }

        case 'session/prompt': {
          const result = await this.handlePrompt(frame.params || {})
          return reply(result)
        }

        default:
          return replyError(-32601, `Method not found: ${frame.method}`)
      }
    } catch (err) {
      if (err instanceof BridgeError) {
        return replyError(-32010, `[${err.code}] ${err.message}`, {
          bridgeCode: err.code,
          details: err.details
        })
      }
      return replyError(-32603, err instanceof Error ? err.message : String(err))
    }
  }

  /**
   * Executes one guarded ACP turn against the bound ChatGPT Desktop conversation.
   *
   * @param {any} params
   */
  async handlePrompt(params) {
    const startedAt = this.now()
    const sessionId = typeof params.sessionId === 'string' ? params.sessionId.trim() : ''
    if (!sessionId) {
      throw new BridgeError('invalid_params', 'Missing sessionId in session/prompt')
    }

    const { sendText } = normalizePromptForDot(params.prompt, this.config.promptMode)
    if (!sendText) {
      throw new BridgeError('invalid_params', 'Prompt text is empty after extraction')
    }

    let session = this.sessionStore.get(sessionId)
    if (!session) {
      session = this.sessionStore.upsert({
        sessionId,
        conversationTitle: this.config.conversationTitle,
        conversationMatch: this.config.conversationMatch
      })
    }

    const meta = params._meta && typeof params._meta === 'object' ? params._meta : {}
    const promptId = typeof meta.promptId === 'string' ? meta.promptId : null
    const clientMessageId =
      typeof meta.clientMessageId === 'string'
        ? meta.clientMessageId
        : typeof params.clientMessageId === 'string'
          ? params.clientMessageId
          : null
    const operationId = typeof meta.operationId === 'string' ? meta.operationId : null
    const updateMeta = promptId ? { promptId } : undefined

    const keyInfo = this.dedupeGuard.computeKey({
      sessionId,
      text: sendText,
      clientMessageId,
      promptId,
      operationId
    })

    // 1. Idempotent replay protection before touching desktop UI.
    const completed = this.dedupeGuard.findCompleted(keyInfo)
    if (completed) {
      this.emitAssistantChunk(sessionId, completed.replyText, updateMeta)
      const evidence = buildTurnEvidence({
        sessionId,
        turnId: promptId || clientMessageId || operationId,
        boundConversationTitle: session.conversationTitle,
        observedConversationTitle:
          completed.evidence?.sessionOwnership?.observedConversationTitle ?? session.conversationTitle,
        conversationVerified: true,
        targetProcessName:
          completed.evidence?.noIntermediateModel?.targetProcessName ?? 'ChatGPT',
        actualAuthor: 'assistant',
        authorVerified: true,
        beforeAssistantCount: completed.evidence?.author?.beforeAssistantCount ?? 0,
        afterAssistantCount: completed.evidence?.author?.afterAssistantCount ?? 0,
        dedupeKey: keyInfo.key,
        dedupeKeySource: keyInfo.keySource,
        duplicateBlocked: true,
        idempotentReplay: true,
        bridgeTransport: this.driver.transport,
        durationMs: Math.max(0, this.now() - startedAt),
        replyLength: completed.replyText.length
      })
      appendAuditEvidence(this.config.auditLogPath, evidence)
      return {
        stopReason: 'end_turn',
        _meta: { dotEvidence: evidence }
      }
    }

    // 2. Acquire single-flight lock to block concurrent sends on same session or key.
    let releaseLock
    try {
      releaseLock = this.dedupeGuard.acquire(sessionId, keyInfo.key)
    } catch (err) {
      throw new BridgeError(
        BRIDGE_ERROR_CODES.DUPLICATE_BLOCKED,
        err instanceof Error ? err.message : String(err),
        { dedupeKey: keyInfo.key, sessionId }
      )
    }

    const controller = new AbortController()
    this.activeTurns.set(sessionId, controller)

    try {
      // 3. Inspect target desktop window and enforce process + conversation ownership.
      let state = await this.inspectVerifiedSession(session, controller.signal, true)

      // Bind conversation title on first turn if none was configured up front (never bind generic shell titles).
      if (
        !session.conversationTitle &&
        state.activeConversationTitle &&
        !isGenericConversationTitle(state.activeConversationTitle)
      ) {
        session = this.sessionStore.upsert({
          sessionId: session.sessionId,
          conversationTitle: state.activeConversationTitle,
          conversationMatch: session.conversationMatch
        })
      }

      const baselineMessages = Array.isArray(state.messages) ? state.messages : []
      const baselineAssistants = baselineMessages.filter((m) => m && m.role === 'assistant')
      const baselineUsers = baselineMessages.filter((m) => m && m.role === 'user')
      const beforeAssistantCount = baselineAssistants.length
      const beforeLastAssistantText =
        beforeAssistantCount > 0 ? String(baselineAssistants[beforeAssistantCount - 1].text || '') : ''
      const beforeLastUserText =
        baselineUsers.length > 0 ? String(baselineUsers[baselineUsers.length - 1].text || '') : ''

      // 4. Desktop tail duplicate protection (handles crash/reconnect after text already hit UI).
      const tailCheck = this.dedupeGuard.checkDesktopTail({
        outboundText: sendText,
        messages: baselineMessages,
        keySource: keyInfo.keySource
      })

      if (tailCheck.duplicate && tailCheck.existingAssistantReply) {
        this.emitAssistantChunk(sessionId, tailCheck.existingAssistantReply, updateMeta)
        const evidence = buildTurnEvidence({
          sessionId,
          turnId: promptId || clientMessageId || operationId,
          boundConversationTitle: session.conversationTitle,
          observedConversationTitle: state.activeConversationTitle ?? null,
          conversationVerified: true,
          targetProcessName: state.processName ?? null,
          actualAuthor: 'assistant',
          authorVerified: true,
          beforeAssistantCount,
          afterAssistantCount: beforeAssistantCount,
          dedupeKey: keyInfo.key,
          dedupeKeySource: keyInfo.keySource,
          duplicateBlocked: true,
          idempotentReplay: true,
          bridgeTransport: this.driver.transport,
          durationMs: Math.max(0, this.now() - startedAt),
          replyLength: tailCheck.existingAssistantReply.length
        })
        this.dedupeGuard.recordCompleted({
          key: keyInfo.key,
          fingerprint: keyInfo.fingerprint,
          replyText: tailCheck.existingAssistantReply,
          evidence
        })
        this.sessionStore.saveDedupeRecords(this.dedupeGuard.exportRecords())
        appendAuditEvidence(this.config.auditLogPath, evidence)
        return {
          stopReason: 'end_turn',
          _meta: { dotEvidence: evidence }
        }
      }

      let duplicateBlocked = false
      if (tailCheck.duplicate && tailCheck.reason === 'identical_unanswered_user_tail') {
        // User message already landed in ChatGPT Desktop; wait for its reply instead of double-sending.
        duplicateBlocked = true
      } else {
        // 5. Submit prompt to signed-in ChatGPT Desktop UI.
        await this.driver.sendMessage(sendText, controller.signal)
      }

      // 6. Stream assistant reply with strict author verification and conversation ownership check.
      const awaited = await this.waitForAssistantReply({
        session,
        sessionId,
        beforeAssistantCount,
        beforeLastAssistantText,
        beforeLastUserText,
        outboundText: sendText,
        updateMeta,
        signal: controller.signal
      })

      if (awaited.cancelled) {
        await this.driver.stopGeneration().catch(() => {})
        return { stopReason: 'cancelled' }
      }

      const evidence = buildTurnEvidence({
        sessionId,
        turnId: promptId || clientMessageId || operationId,
        boundConversationTitle: session.conversationTitle,
        observedConversationTitle: awaited.observedConversationTitle,
        conversationVerified: true,
        targetProcessName: awaited.processName,
        actualAuthor: 'assistant',
        authorVerified: true,
        beforeAssistantCount,
        afterAssistantCount: awaited.afterAssistantCount,
        dedupeKey: keyInfo.key,
        dedupeKeySource: keyInfo.keySource,
        duplicateBlocked,
        idempotentReplay: false,
        bridgeTransport: this.driver.transport,
        durationMs: Math.max(0, this.now() - startedAt),
        replyLength: awaited.replyText.length
      })

      this.dedupeGuard.recordCompleted({
        key: keyInfo.key,
        fingerprint: keyInfo.fingerprint,
        replyText: awaited.replyText,
        evidence
      })
      this.sessionStore.saveDedupeRecords(this.dedupeGuard.exportRecords())
      this.sessionStore.incrementTurns(sessionId)
      appendAuditEvidence(this.config.auditLogPath, evidence)

      return {
        stopReason: 'end_turn',
        _meta: { dotEvidence: evidence }
      }
    } finally {
      this.activeTurns.delete(sessionId)
      releaseLock()
    }
  }

  /**
   * Inspects desktop state and strictly enforces process identity and conversation ownership.
   */
  async inspectVerifiedSession(session, signal, allowAutoSelect) {
    let state = await this.driver.inspect(signal)
    if (!isAllowedChatGptProcess(state.processName)) {
      throw new BridgeError(
        BRIDGE_ERROR_CODES.PROCESS_MISMATCH,
        `Refusing to bridge unexpected process "${state.processName || 'unknown'}". Expected local ChatGPT Desktop.`,
        { processName: state.processName ?? null }
      )
    }

    const boundTitle = session.conversationTitle
    const matchMode = session.conversationMatch || this.config.conversationMatch
    if (state.conversationAmbiguous) {
      throw new BridgeError(
        BRIDGE_ERROR_CODES.CONVERSATION_MISMATCH,
        'Multiple active ChatGPT Desktop documents expose conflicting conversation titles. Refusing to guess.',
        {
          boundConversationTitle: boundTitle ?? null,
          observedConversationTitle: state.activeConversationTitle ?? null,
          ambiguousTitles: state.ambiguousDocumentTitles ?? [],
          matchMode
        }
      )
    }

    if (boundTitle && !matchesConversationTitle(state.activeConversationTitle, boundTitle, matchMode)) {
      if (allowAutoSelect && this.config.autoSelectConversation) {
        state = await this.driver.selectConversation(boundTitle, matchMode, signal)
      }
      if (
        state.conversationAmbiguous ||
        !matchesConversationTitle(state.activeConversationTitle, boundTitle, matchMode)
      ) {
        throw new BridgeError(
          BRIDGE_ERROR_CODES.CONVERSATION_MISMATCH,
          `Active ChatGPT Desktop conversation "${state.activeConversationTitle || '(none)'}" does not match bound session conversation "${boundTitle}". Refusing to send.`,
          {
            boundConversationTitle: boundTitle,
            observedConversationTitle: state.activeConversationTitle ?? null,
            conversationBindingSource: state.conversationBindingSource ?? null,
            matchMode
          }
        )
      }
    }

    return state
  }

  async waitForAssistantReply(input) {
    const deadline = this.now() + this.config.replyTimeoutMs
    let emittedText = ''
    let lastCandidateText = ''
    let stableSince = null
    let lastObservedTitle = input.session.conversationTitle
    let lastProcessName = 'ChatGPT'
    let lastAssistantCount = input.beforeAssistantCount
    let lastObservedTailRole = null
    let lastGeneratingState = false

    while (this.now() <= deadline) {
      if (input.signal.aborted) {
        return { cancelled: true }
      }

      try {
        await this.sleep(this.config.pollIntervalMs, input.signal)
      } catch {
        if (input.signal.aborted) {
          return { cancelled: true }
        }
      }

      if (input.signal.aborted) {
        return { cancelled: true }
      }

      const state = await this.inspectVerifiedSession(input.session, input.signal, false)
      lastObservedTitle = state.activeConversationTitle ?? lastObservedTitle
      lastProcessName = state.processName ?? lastProcessName
      lastGeneratingState = Boolean(state.isGenerating)

      const messages = Array.isArray(state.messages) ? state.messages : []
      const assistantMessages = messages.filter((m) => m && m.role === 'assistant')
      const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null
      lastObservedTailRole = lastMessage?.role ?? null
      lastAssistantCount = assistantMessages.length

      // Strict author verification: only consider genuine `assistant` nodes that appeared
      // after the pre-send baseline (never accept `user` echoes). In virtualized desktop
      // scroll lists, appending new turns at the bottom can unmount older top turns so total
      // `assistantMessages.length` stays <= baseline; verify via changed trailing assistant
      // reply or a new preceding `user` turn.
      const latestAssistant =
        assistantMessages.length > 0 ? assistantMessages[assistantMessages.length - 1] : null
      const latestAssistantIndex = latestAssistant ? messages.lastIndexOf(latestAssistant) : -1
      let lastUserIndex = -1
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]?.role === 'user') {
          lastUserIndex = i
          break
        }
      }
      const hasNewPrecedingUser =
        lastUserIndex >= 0 &&
        latestAssistantIndex > lastUserIndex &&
        canonicalizeMessage(messages[lastUserIndex]?.text) !== canonicalizeMessage(input.beforeLastUserText)

      let candidate = null
      let virtualizedNewReply = false
      if (assistantMessages.length > input.beforeAssistantCount) {
        candidate = latestAssistant
      } else if (
        lastMessage?.role === 'assistant' &&
        latestAssistant &&
        (canonicalizeMessage(latestAssistant.text) !== canonicalizeMessage(input.beforeLastAssistantText) ||
          hasNewPrecedingUser)
      ) {
        candidate = latestAssistant
        virtualizedNewReply = true
      }

      const candidateText = candidate && typeof candidate.text === 'string' ? candidate.text.trim() : ''
      if (candidate && candidateText.length > 0) {
        // Guard against mislabeled baseline if UIA tree ever duplicates outbound text at index boundary.
        const isUnchangedBaseline =
          !virtualizedNewReply &&
          assistantMessages.length === input.beforeAssistantCount &&
          canonicalizeMessage(candidateText) === canonicalizeMessage(input.beforeLastAssistantText)
        if (!isUnchangedBaseline) {
          if (candidateText.startsWith(emittedText) && candidateText.length > emittedText.length) {
            const delta = candidateText.slice(emittedText.length)
            this.emitAssistantChunk(input.sessionId, delta, input.updateMeta)
            emittedText = candidateText
          } else if (emittedText.length === 0) {
            this.emitAssistantChunk(input.sessionId, candidateText, input.updateMeta)
            emittedText = candidateText
          }

          if (candidateText !== lastCandidateText) {
            lastCandidateText = candidateText
            stableSince = this.now()
          } else if (!state.isGenerating && stableSince !== null) {
            if (this.now() - stableSince >= this.config.stableWindowMs) {
              // Emit any trailing correction if text changed non-monotonically.
              if (candidateText !== emittedText && candidateText.length > emittedText.length) {
                this.emitAssistantChunk(
                  input.sessionId,
                  candidateText.slice(emittedText.length),
                  input.updateMeta
                )
              }
              return {
                cancelled: false,
                replyText: candidateText,
                observedConversationTitle: lastObservedTitle,
                processName: lastProcessName,
                afterAssistantCount: lastAssistantCount
              }
            }
          }
        }
      }
    }

    throw new BridgeError(
      BRIDGE_ERROR_CODES.REPLY_TIMEOUT,
      `Timed out after ${this.config.replyTimeoutMs}ms waiting for a verified assistant reply from ChatGPT Desktop.`,
      {
        beforeAssistantCount: input.beforeAssistantCount,
        afterAssistantCount: lastAssistantCount,
        lastMessageRole: lastObservedTailRole,
        isGenerating: lastGeneratingState,
        observedConversationTitle: lastObservedTitle
      }
    )
  }

  emitAssistantChunk(sessionId, text, meta) {
    if (!text) {
      return
    }
    this.sendFrame({
      method: 'session/update',
      params: {
        sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: {
            type: 'text',
            text
          }
        },
        ...(meta ? { _meta: meta } : {})
      }
    })
  }
}
