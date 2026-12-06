#!/usr/bin/env node
/**
 * Scans working tree files and Git history for accidental secrets, private paths,
 * screenshots, compiled binaries, or caller-supplied custom redaction patterns.
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative } from 'node:path'

const ROOT = process.cwd()
const FORBIDDEN_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.bmp',
  '.exe',
  '.dll',
  '.pdb',
  '.env'
])

const SECRET_AND_PRIVACY_PATTERNS = [
  { name: 'github-token', regex: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g },
  { name: 'openai-key', regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { name: 'aws-key', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'private-key-header', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  { name: 'windows-user-path', regex: /[A-Za-z]:\\Users\\(?!alice\b|user\b|username\b|<user>\b)[A-Za-z0-9._-]+/gi },
  { name: 'macos-user-path', regex: /\/Users\/(?!alice\b|user\b|username\b|<user>\b)[A-Za-z0-9._-]+/g },
  { name: 'local-cache-path', regex: /[A-Za-z]:\\(?:Cache\\UserTemp|AI\\Projects)\\/gi }
]

const extraRaw = process.env.PRIVACY_EXTRA_PATTERNS || ''
for (const entry of extraRaw.split(',').map((s) => s.trim()).filter(Boolean)) {
  SECRET_AND_PRIVACY_PATTERNS.push({
    name: `custom:${entry}`,
    regex: new RegExp(entry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
  })
}

const SKIP_DIRS = new Set(['.git', 'node_modules', '.cache', '.tmp'])
const findings = []

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) {
      continue
    }
    const full = join(dir, name)
    const rel = relative(ROOT, full).replace(/\\/g, '/')
    const st = statSync(full)
    if (st.isDirectory()) {
      walk(full)
      continue
    }
    const ext = extname(name).toLowerCase()
    if (FORBIDDEN_EXTENSIONS.has(ext) || name.startsWith('.env')) {
      findings.push({ scope: 'file', path: rel, rule: 'forbidden-artifact', detail: ext || name })
      continue
    }
    // Skip self pattern definitions file for regex literal false positives.
    if (rel === 'scripts/privacy-audit.mjs') {
      continue
    }
    const text = readFileSync(full, 'utf8')
    for (const rule of SECRET_AND_PRIVACY_PATTERNS) {
      rule.regex.lastIndex = 0
      const match = rule.regex.exec(text)
      if (match) {
        findings.push({ scope: 'file', path: rel, rule: rule.name, detail: match[0] })
      }
    }
  }
}

walk(ROOT)

// Scan Git commit history if commits exist.
try {
  const hasHead = execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'ignore']
  })
    .toString('utf8')
    .trim()
  if (hasHead) {
    const history = execFileSync(
      'git',
      ['log', '-p', '--format=', '--all', '--', '.', ':!scripts/privacy-audit.mjs'],
      {
        cwd: ROOT,
        maxBuffer: 32 * 1024 * 1024
      }
    ).toString('utf8')
    for (const rule of SECRET_AND_PRIVACY_PATTERNS) {
      rule.regex.lastIndex = 0
      const match = rule.regex.exec(history)
      if (match) {
        findings.push({ scope: 'git-history', path: 'HEAD', rule: rule.name, detail: match[0] })
      }
    }
  }
} catch {
  // No commits yet.
}

const report = {
  ok: findings.length === 0,
  findingCount: findings.length,
  findings
}

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
if (!report.ok) {
  process.exitCode = 1
}
