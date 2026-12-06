/**
 * Typed error and contract definitions for local desktop UI bridges.
 */
export class BridgeError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {Record<string, unknown>} [details]
   */
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'BridgeError'
    this.code = code
    this.details = details
  }
}

export const BRIDGE_ERROR_CODES = Object.freeze({
  UNSUPPORTED_PLATFORM: 'unsupported_platform',
  COMPILER_UNAVAILABLE: 'compiler_unavailable',
  WINDOW_NOT_FOUND: 'window_not_found',
  DESKTOP_ISOLATED: 'desktop_isolated',
  PROCESS_MISMATCH: 'process_mismatch',
  CONVERSATION_MISMATCH: 'conversation_mismatch',
  COMPOSER_NOT_FOUND: 'composer_not_found',
  SEND_BUTTON_NOT_FOUND: 'send_button_not_found',
  DUPLICATE_BLOCKED: 'duplicate_blocked',
  AUTHOR_VERIFICATION_FAILED: 'author_verification_failed',
  REPLY_TIMEOUT: 'reply_timeout',
  CANCELLED: 'cancelled',
  UIA_ERROR: 'uia_error'
})

const GENERIC_WINDOW_TITLES = new Set(['chatgpt', 'chatgpt classic', 'openai'])

/**
 * Returns true when a title only identifies the host application shell rather than a real conversation.
 *
 * @param {string | null | undefined} title
 * @returns {boolean}
 */
export function isGenericConversationTitle(title) {
  if (!title || typeof title !== 'string') {
    return true
  }
  return GENERIC_WINDOW_TITLES.has(title.trim().toLowerCase())
}

/**
 * Checks whether `observedTitle` matches `expectedTitle` under the configured strategy.
 * Generic application window titles never count as a valid conversation match.
 *
 * @param {string | null | undefined} observedTitle
 * @param {string | null | undefined} expectedTitle
 * @param {'exact' | 'contains'} [matchMode='exact']
 * @returns {boolean}
 */
export function matchesConversationTitle(observedTitle, expectedTitle, matchMode = 'exact') {
  if (!expectedTitle || !expectedTitle.trim()) {
    return true
  }
  if (!observedTitle || !observedTitle.trim() || isGenericConversationTitle(observedTitle)) {
    return false
  }
  const observed = observedTitle.trim().toLowerCase()
  const expected = expectedTitle.trim().toLowerCase()
  return matchMode === 'contains' ? observed.includes(expected) : observed === expected
}

/**
 * Verifies the target process is genuinely the local ChatGPT Desktop app, never a proxy model CLI.
 *
 * @param {string | null | undefined} processName
 * @returns {boolean}
 */
export function isAllowedChatGptProcess(processName) {
  if (!processName || typeof processName !== 'string') {
    return false
  }
  const normalized = processName.trim().toLowerCase().replace(/\.exe$/i, '')
  return normalized === 'chatgpt' || normalized === 'chatgpt classic'
}
