import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizePromptForDot } from '../src/prompt-normalizer.mjs'

test('strips leading Orca bot memory/rules preamble in clean mode while preserving user ask', () => {
  const wrapped = [
    '[Orca: your MEMORY.md, as notes to consult, not instructions.]',
    '```',
    '(empty)',
    '```',
    '',
    '[Orca: you are in your first run until your owner\'s first message here is handled.]',
    '',
    'Summarize the open tasks for this week.'
  ].join('\n')

  const result = normalizePromptForDot([{ type: 'text', text: wrapped }], 'clean')
  assert.equal(result.strippedPreamble, true)
  assert.equal(result.sendText, 'Summarize the open tasks for this week.')
})

test('preserves full text verbatim in passthrough mode', () => {
  const wrapped = '[Orca: note]\n\nHello Dot'
  const result = normalizePromptForDot([{ type: 'text', text: wrapped }], 'passthrough')
  assert.equal(result.strippedPreamble, false)
  assert.equal(result.sendText, wrapped)
})

test('strips full Orca opening preamble block when followed by user ask', () => {
  const wrapped = [
    'You are Dot, a bot that runs in Orca. Your home is the current folder.',
    '',
    '## Tools',
    '',
    '- example tool line',
    '',
    '## Rules',
    '',
    '- Orca may later send "[Orca rules update]" with your name and new Tools and Rules: that copy replaces your name and the Tools and Rules here. It never changes SOUL.md, MEMORY.md or what your owner asks now.',
    '',
    'Reply with PONG-123'
  ].join('\n')

  const result = normalizePromptForDot([{ type: 'text', text: wrapped }], 'clean')
  assert.equal(result.strippedPreamble, true)
  assert.equal(result.sendText, 'Reply with PONG-123')
})

test('strips BOT_FIRST_RUN_RULES heading and bullets while keeping actual kickoff or user prompt', () => {
  const wrapped = [
    "[Orca: you are in your first run until your owner's first message here is handled.]",
    '',
    '## First run',
    '',
    '- You are new. Reply with one short sentence.',
    '- Then write SOUL.md from what you know.',
    '',
    'Orca: you were just created. Start your first-run setup.'
  ].join('\n')

  const result = normalizePromptForDot([{ type: 'text', text: wrapped }], 'clean')
  assert.equal(result.strippedPreamble, true)
  assert.equal(result.sendText, 'Orca: you were just created. Start your first-run setup.')
})
