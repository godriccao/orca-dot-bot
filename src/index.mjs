export { AcpDotServer, PACKAGE_VERSION } from './acp-server.mjs'
export {
  BRIDGE_ERROR_CODES,
  BridgeError,
  isAllowedChatGptProcess,
  matchesConversationTitle
} from './bridge-contract.mjs'
export {
  DEFAULT_DEDUPE_TTL_MS,
  DEFAULT_MODEL_ID,
  DEFAULT_MODEL_NAME,
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_REPLY_TIMEOUT_MS,
  DEFAULT_STABLE_WINDOW_MS,
  parseConfig
} from './config.mjs'
export { DedupeGuard } from './dedupe-guard.mjs'
export { appendAuditEvidence, buildTurnEvidence } from './evidence-audit.mjs'
export { canonicalizeMessage, extractPromptText, normalizePromptForDot } from './prompt-normalizer.mjs'
export { SessionStore } from './session-store.mjs'
export {
  WinUiaDesktopDriver,
  ensureCompiledBridgeBinary,
  resolveWindowsCscPath
} from './win-uia-driver.mjs'
