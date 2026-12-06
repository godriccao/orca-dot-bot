import { homedir } from 'node:os'
import { join } from 'node:path'

export const DEFAULT_MODEL_ID = 'chatgpt-dot-desktop'
export const DEFAULT_MODEL_NAME = 'ChatGPT Desktop (Dot)'
export const DEFAULT_POLL_INTERVAL_MS = 400
export const DEFAULT_STABLE_WINDOW_MS = 1500
export const DEFAULT_REPLY_TIMEOUT_MS = 180_000
export const DEFAULT_DEDUPE_TTL_MS = 10 * 60 * 1000

/**
 * Parse CLI arguments and environment variables for `chatgpt-dot-acp`.
 * Never hardcodes user-specific conversation names, credentials, or local paths.
 */
export function parseConfig(argv = process.argv.slice(2), env = process.env) {
  const config = {
    mode: 'acp',
    conversationTitle: normalizeOptional(env.ORCA_DOT_CONVERSATION),
    conversationMatch: normalizeMatchMode(env.ORCA_DOT_CONVERSATION_MATCH || 'exact'),
    autoSelectConversation: parseBoolean(env.ORCA_DOT_AUTO_SELECT, false),
    promptMode: normalizePromptMode(env.ORCA_DOT_PROMPT_MODE || 'clean'),
    pollIntervalMs: parsePositiveInt(env.ORCA_DOT_POLL_MS, DEFAULT_POLL_INTERVAL_MS),
    stableWindowMs: parsePositiveInt(env.ORCA_DOT_STABLE_MS, DEFAULT_STABLE_WINDOW_MS),
    replyTimeoutMs: parsePositiveInt(env.ORCA_DOT_TIMEOUT_MS, DEFAULT_REPLY_TIMEOUT_MS),
    dedupeTtlMs: parsePositiveInt(env.ORCA_DOT_DEDUPE_TTL_MS, DEFAULT_DEDUPE_TTL_MS),
    stateDir: normalizeOptional(env.ORCA_DOT_STATE_DIR) || join(homedir(), '.orca-dot-bot'),
    auditLogPath: normalizeOptional(env.ORCA_DOT_AUDIT_LOG),
    windowTitleHint: normalizeOptional(env.ORCA_DOT_WINDOW_TITLE) || 'ChatGPT',
    verifyMessage: null,
    showHelp: false,
    showVersion: false
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    switch (arg) {
      case '--help':
      case '-h':
        config.showHelp = true
        break
      case '--version':
      case '-v':
        config.showVersion = true
        break
      case '--check':
        config.mode = 'check'
        break
      case '--list-conversations':
        config.mode = 'list-conversations'
        break
      case '--verify-roundtrip':
        config.mode = 'verify-roundtrip'
        if (argv[i + 1] && !argv[i + 1].startsWith('-')) {
          config.verifyMessage = argv[++i]
        }
        break
      case '--conversation':
        config.conversationTitle = normalizeOptional(argv[++i])
        break
      case '--conversation-match':
        config.conversationMatch = normalizeMatchMode(argv[++i])
        break
      case '--auto-select-conversation':
        config.autoSelectConversation = true
        break
      case '--no-auto-select-conversation':
        config.autoSelectConversation = false
        break
      case '--prompt-mode':
        config.promptMode = normalizePromptMode(argv[++i])
        break
      case '--poll-ms':
        config.pollIntervalMs = parsePositiveInt(argv[++i], DEFAULT_POLL_INTERVAL_MS)
        break
      case '--stable-ms':
        config.stableWindowMs = parsePositiveInt(argv[++i], DEFAULT_STABLE_WINDOW_MS)
        break
      case '--timeout-ms':
        config.replyTimeoutMs = parsePositiveInt(argv[++i], DEFAULT_REPLY_TIMEOUT_MS)
        break
      case '--dedupe-ttl-ms':
        config.dedupeTtlMs = parsePositiveInt(argv[++i], DEFAULT_DEDUPE_TTL_MS)
        break
      case '--state-dir':
        config.stateDir = normalizeOptional(argv[++i]) || config.stateDir
        break
      case '--audit-log':
        config.auditLogPath = normalizeOptional(argv[++i])
        break
      case '--window-title':
        config.windowTitleHint = normalizeOptional(argv[++i]) || config.windowTitleHint
        break
      case 'acp':
      case 'stdio':
        config.mode = 'acp'
        break
      default:
        if (arg.startsWith('-')) {
          throw new Error(`Unknown option: ${arg}`)
        }
        break
    }
  }

  return config
}

function normalizeOptional(value) {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function normalizeMatchMode(value) {
  const mode = String(value || 'exact').toLowerCase()
  if (mode === 'exact' || mode === 'contains') {
    return mode
  }
  throw new Error(`Invalid conversation match mode "${value}". Expected "exact" or "contains".`)
}

function normalizePromptMode(value) {
  const mode = String(value || 'clean').toLowerCase()
  if (mode === 'clean' || mode === 'passthrough') {
    return mode
  }
  throw new Error(`Invalid prompt mode "${value}". Expected "clean" or "passthrough".`)
}

function parsePositiveInt(value, fallback) {
  if (value === undefined || value === null || value === '') {
    return fallback
  }
  const parsed = Number.parseInt(String(value), 10)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Expected positive integer, received "${value}"`)
  }
  return parsed
}

function parseBoolean(value, fallback) {
  if (value === undefined || value === null || value === '') {
    return fallback
  }
  const normalized = String(value).trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(normalized)) {
    return true
  }
  if (['0', 'false', 'no', 'off'].includes(normalized)) {
    return false
  }
  return fallback
}
