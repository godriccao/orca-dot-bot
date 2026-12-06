import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { BRIDGE_ERROR_CODES, BridgeError } from './bridge-contract.mjs'

const execFileAsync = promisify(execFile)
const MODULE_DIR = dirname(fileURLToPath(import.meta.url))
const BRIDGE_SOURCE_PATH = join(MODULE_DIR, 'win-uia', 'ChatGptDotBridge.cs')

const CSC_CANDIDATES = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe'
]

const WPF_REF_DIR = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\WPF'

/**
 * Resolves the built-in Windows .NET Framework C# compiler (`csc.exe`).
 * Zero third-party binaries or NuGet packages required.
 */
export function resolveWindowsCscPath() {
  for (const candidate of CSC_CANDIDATES) {
    if (existsSync(candidate)) {
      return candidate
    }
  }
  return null
}

/**
 * Compiles `src/win-uia/ChatGptDotBridge.cs` into a content-addressed cache binary
 * inside `stateDir/bin` so no compiled executables are stored in the repository.
 *
 * @param {string} stateDir
 * @returns {Promise<string>}
 */
export async function ensureCompiledBridgeBinary(stateDir) {
  if (process.platform !== 'win32') {
    throw new BridgeError(
      BRIDGE_ERROR_CODES.UNSUPPORTED_PLATFORM,
      'ChatGPT Desktop (Dot) UI Automation bridge currently supports Windows only.'
    )
  }

  const cscPath = resolveWindowsCscPath()
  if (!cscPath) {
    throw new BridgeError(
      BRIDGE_ERROR_CODES.COMPILER_UNAVAILABLE,
      'Windows .NET Framework C# compiler (csc.exe) was not found.'
    )
  }

  const source = readFileSync(BRIDGE_SOURCE_PATH, 'utf8')
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 16)
  const binDir = join(stateDir, 'bin')
  const exePath = join(binDir, `ChatGptDotBridge-${hash}.exe`)
  if (existsSync(exePath)) {
    return exePath
  }

  mkdirSync(binDir, { recursive: true })
  const wpfRefs = [
    join(WPF_REF_DIR, 'UIAutomationClient.dll'),
    join(WPF_REF_DIR, 'UIAutomationTypes.dll'),
    join(WPF_REF_DIR, 'WindowsBase.dll')
  ]
  const refArgs = [
    ...wpfRefs.map((refPath) => `/r:${refPath}`),
    '/r:System.Web.Extensions.dll'
  ]

  try {
    await execFileAsync(
      cscPath,
      ['/nologo', '/target:exe', '/optimize+', `/out:${exePath}`, ...refArgs, BRIDGE_SOURCE_PATH],
      { windowsHide: true, timeout: 30_000 }
    )
  } catch (err) {
    const detail = [err?.stdout, err?.stderr, err?.message].filter(Boolean).join('\n').trim()
    throw new BridgeError(
      BRIDGE_ERROR_CODES.COMPILER_UNAVAILABLE,
      `Failed to compile ChatGptDotBridge.cs: ${detail}`
    )
  }

  return exePath
}

/**
 * Windows UI Automation desktop driver for local signed-in ChatGPT Desktop (Dot).
 */
export class WinUiaDesktopDriver {
  /**
   * @param {{ stateDir: string, windowTitleHint?: string }} options
   */
  constructor(options) {
    this.stateDir = options.stateDir
    this.windowTitleHint = options.windowTitleHint || 'ChatGPT'
    this.transport = 'windows-ui-automation'
    /** @type {Promise<string> | null} */
    this.exePromise = null
  }

  async ensureBinary() {
    this.exePromise ??= ensureCompiledBridgeBinary(this.stateDir)
    return this.exePromise
  }

  /**
   * @param {string[]} args
   * @param {AbortSignal} [signal]
   */
  async invokeBridge(args, signal) {
    const exePath = await this.ensureBinary()
    try {
      const { stdout } = await execFileAsync(exePath, args, {
        windowsHide: true,
        timeout: 25_000,
        maxBuffer: 16 * 1024 * 1024,
        signal
      })
      return parseBridgeJson(stdout)
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        throw new BridgeError(BRIDGE_ERROR_CODES.CANCELLED, 'Desktop UI operation was cancelled.')
      }
      if (typeof err?.stdout === 'string' && err.stdout.trim().startsWith('{')) {
        const parsed = parseBridgeJson(err.stdout)
        if (parsed && parsed.ok === false) {
          throw new BridgeError(
            parsed.code || BRIDGE_ERROR_CODES.UIA_ERROR,
            parsed.message || 'Desktop UI bridge error',
            parsed
          )
        }
      }
      throw new BridgeError(
        BRIDGE_ERROR_CODES.UIA_ERROR,
        `Desktop UI bridge execution failed: ${err?.message || String(err)}`
      )
    }
  }

  async selfTest() {
    return this.invokeBridge(['self-test'])
  }

  async inspect(signal) {
    return this.invokeBridge(['inspect', '--window-title', this.windowTitleHint], signal)
  }

  async selectConversation(title, matchMode = 'exact', signal) {
    return this.invokeBridge(
      [
        'select-conversation',
        '--window-title',
        this.windowTitleHint,
        '--title',
        title,
        '--match',
        matchMode
      ],
      signal
    )
  }

  async sendMessage(text, signal) {
    const b64 = Buffer.from(text, 'utf8').toString('base64')
    return this.invokeBridge(
      ['send', '--window-title', this.windowTitleHint, '--text-base64', b64],
      signal
    )
  }

  async stopGeneration() {
    return this.invokeBridge(['stop', '--window-title', this.windowTitleHint])
  }
}

function parseBridgeJson(raw) {
  const trimmed = String(raw || '').trim()
  const lines = trimmed.split(/\r?\n/).filter((line) => line.trim().length > 0)
  const lastLine = lines[lines.length - 1] || '{}'
  const parsed = JSON.parse(lastLine)
  if (parsed && parsed.ok === false) {
    throw new BridgeError(
      parsed.code || BRIDGE_ERROR_CODES.UIA_ERROR,
      parsed.message || 'Desktop UI bridge error',
      parsed
    )
  }
  return parsed
}
