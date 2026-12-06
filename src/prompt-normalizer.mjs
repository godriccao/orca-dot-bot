/**
 * Extracts plain text from ACP `session/prompt` content blocks and applies
 * the configured preamble handling policy for Orca Bot turns.
 */

const ORCA_PREAMBLE_BLOCK_PATTERNS = [
  /^\[Orca:[^\]]*\][\s\S]*?(?=\n{2,}|\s*$)/i,
  /^\[Orca rules update\][\s\S]*?(?=\n{2,}|\s*$)/i
]

/**
 * @param {unknown} promptBlocks
 * @returns {string}
 */
export function extractPromptText(promptBlocks) {
  if (typeof promptBlocks === 'string') {
    return promptBlocks.trim()
  }
  if (!Array.isArray(promptBlocks)) {
    return ''
  }
  const parts = []
  for (const block of promptBlocks) {
    if (!block || typeof block !== 'object') {
      continue
    }
    if (block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    } else if (block.type === 'resource' && block.resource && typeof block.resource.text === 'string') {
      parts.push(block.resource.text)
    }
  }
  return parts.join('\n').trim()
}

/**
 * Normalizes a prompt before sending it to the local ChatGPT Desktop composer.
 *
 * In `clean` mode, strips Orca's internal bot preamble wrappers (such as `[Orca: ...]`
 * or fenced MEMORY.md notes) if a user message follows them, so the target ChatGPT Dot
 * conversation receives the actual human/bot message cleanly without leaking Orca-internal
 * CLI rules into the Dot conversation.
 *
 * In `passthrough` mode, sends the exact extracted text unchanged.
 *
 * @param {unknown} promptBlocks
 * @param {'clean' | 'passthrough'} [mode='clean']
 * @returns {{ rawText: string, sendText: string, strippedPreamble: boolean }}
 */
export function normalizePromptForDot(promptBlocks, mode = 'clean') {
  const rawText = extractPromptText(promptBlocks)
  if (!rawText || mode === 'passthrough') {
    return { rawText, sendText: rawText, strippedPreamble: false }
  }

  let working = rawText.replace(/\r\n/g, '\n').trim()
  let stripped = false

  // Strip leading fenced [Orca: your MEMORY.md ...] blocks if followed by actual message content.
  const fencedMemoryPattern = /^\[Orca:[^\]]*MEMORY\.md[^\]]*\]\n```[\s\S]*?\n```\n+/i
  if (fencedMemoryPattern.test(working)) {
    const candidate = working.replace(fencedMemoryPattern, '').trim()
    if (candidate.length > 0) {
      working = candidate
      stripped = true
    }
  }

  // Strip repeated leading [Orca: ...] wrapper paragraphs when followed by user text.
  let changed = true
  while (changed) {
    changed = false
    for (const pattern of ORCA_PREAMBLE_BLOCK_PATTERNS) {
      const match = working.match(pattern)
      if (match && match[0].length < working.length) {
        const remainder = working.slice(match[0].length).trim()
        if (remainder.length > 0) {
          working = remainder
          stripped = true
          changed = true
        }
      }
    }
  }

  return {
    rawText,
    sendText: working,
    strippedPreamble: stripped
  }
}

/**
 * Canonicalizes message text for duplicate-send comparison.
 *
 * @param {string} text
 * @returns {string}
 */
export function canonicalizeMessage(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim()
}
