# orca-dot-bot (`chatgpt-dot-acp`)

Connect a locally signed-in **Windows ChatGPT Desktop (Dot)** conversation to **Orca** as a native **Agent Client Protocol (ACP)** agent/bot — sending and receiving directly in the same conversation **without spawning intermediate Codex, Claude, or external model API turns**.

## Release Track & Compatibility Status

> **Important: Experimental Developer Preview (Upstream Orca Dependency)**
>
> - **Orca `1.4.291` (current official release)** reserves `contributes.agentHarnesses` as an empty array in `orca-plugin.json` v2 and restricts Orca's native **Bots** list to compiled built-in agents (`BOT_AGENTS`). A pure Orca marketplace plugin **cannot** register a new native Bot backend on `1.4.291`.
> - Therefore, **this package is NOT an official/community marketplace-installable Orca plugin for `1.4.291`**. It is an **open-source ACP stdio adapter** designed to pair with upstream Orca support for **Custom ACP Agents** in native Bots (see [`stablyai/orca#58166`](https://github.com/stablyai/orca/pull/58166), [`stablyai/orca#45227`](https://github.com/stablyai/orca/issues/45227), and [`stablyai/orca#49643`](https://github.com/stablyai/orca/pull/49643)).
> - Never hijack or impersonate another built-in agent (such as Codex or Claude) to pose as ChatGPT Desktop.

| Component | Track | Works on Orca `1.4.291` Official? | Works on Patched / Experimental Dev Build? |
| --- | --- | --- | --- |
| `chatgpt-dot-acp` (this repo) | Experimental standalone ACP bridge | Standalone CLI/ACP only | Yes — native Orca Bot via Custom ACP Agent |
| Orca Community Plugin Catalog | Marketplace plugin | **Not applicable** (`agentHarnesses` reserved) | Pending upstream Orca plugin harness API |

## Architecture & Guarantees

1. **Zero intermediate model turns**: Pure local Node.js + open-source C# Windows UI Automation (`System.Windows.Automation`). Zero LLM SDKs, zero external API calls, zero proxy CLI subprocesses.
2. **No bundled binaries**: `src/win-uia/ChatGptDotBridge.cs` is shipped as readable C# source and compiled on demand into your local cache directory using the built-in Windows `.NET Framework` compiler (`csc.exe`).
3. **Strict session ownership verification**: Binds each ACP `sessionId` to a target ChatGPT Desktop conversation title (`--conversation` or first-turn lock) and verifies both process identity (`ChatGPT` / `ChatGPT Classic`) and active conversation title before sending and while reading replies.
4. **Strict author verification**: Separates `user` and `assistant` UI Automation nodes, records the pre-send assistant message baseline, and only emits genuinely new `assistant` replies (never user echoes).
5. **Duplicate-send protection**: Combines explicit idempotency keys (`clientMessageId`, `operationId`, `promptId`), single-flight session/key locks, and desktop tail comparison to prevent double-sends on retries or reconnects.
6. **Verifiable audit evidence**: Every completed ACP turn attaches structured `_meta.dotEvidence` and optionally appends metadata-only JSONL records (`--audit-log`, never writing private message bodies).

## Requirements

- **OS**: Windows 10 / 11 (x64) with built-in `.NET Framework 4.x` (`csc.exe` present by default)
- **Runtime**: Node.js `>= 20.0.0` (Node 24 recommended, matching Orca)
- **Desktop App**: Official Microsoft Store / Desktop **ChatGPT** app installed, running, and signed in on your normal interactive Windows desktop (`Default`)
- **Orca**: An isolated Orca development build with Custom ACP Bot support (do **not** overwrite your production Orca installation)

## Installation

Clone this repository locally (no `npm install` required; zero runtime dependencies):

```powershell
git clone https://github.com/godriccao/orca-dot-bot.git
cd orca-dot-bot
node bin/chatgpt-dot-acp.mjs --version
```

Optional global link (so `chatgpt-dot-acp` is on `PATH`):

```powershell
npm link
chatgpt-dot-acp --version
```

## Quick Verification

### 1. Offline contract & unit tests (runs on any machine, no desktop UI touched)

```powershell
node --test tests/*.test.mjs
node scripts/verify-roundtrip.mjs --mock
node scripts/privacy-audit.mjs
```

### 2. Local ChatGPT Desktop check (run in your normal Windows desktop session)

Open ChatGPT Desktop, sign in, and open the target conversation (for example, `Project Assistant`), then run:

```powershell
node bin/chatgpt-dot-acp.mjs --check
node bin/chatgpt-dot-acp.mjs --list-conversations
```

### 3. Single live desktop round-trip verification (with evidence JSON)

```powershell
node scripts/verify-roundtrip.mjs --desktop --conversation "Project Assistant"
```

Inspect the JSON output to verify:
- `ok: true`
- `evidence.author.actualRole === "assistant"` and `evidence.author.verified === true`
- `evidence.sessionOwnership.verified === true`
- `evidence.duplicateProtection.dedupeKey` recorded
- `evidence.noIntermediateModel.spawnedModelSubprocesses === 0` and `externalModelApiCalls === 0`

In end-to-end verification against an isolated Orca dev build (`dev/orca-dot-e2e` combining PR `#58166` and `#49643`) driving a signed-in Windows ChatGPT Desktop target on an interactive `Default` desktop, live Bot turns completed without spawning Codex/Claude model turns (`spawnedModelSubprocesses: 0`, `externalModelApiCalls: 0`), kept foreground focus on Orca, and worked across virtualized desktop message scrolling.

## Connecting to an Experimental Orca Dev Build (Custom ACP Bot)

Configure a Custom ACP Agent entry pointing to:

- **Command**: `node`
- **Arguments**:
  - `<path-to-repo>/bin/chatgpt-dot-acp.mjs`
  - `--conversation`
  - `<Your Conversation Title>`
  - `--prompt-mode`
  - `clean`
- **Optional flags**:
  - `--conversation-match contains` if your conversation title varies slightly
  - `--auto-select-conversation` to allow clicking the matching sidebar item when inactive
  - `--audit-log <path-to-audit.jsonl>` to record per-turn verification metadata

Then create or select a Bot in Orca's native **Bots** list using that Custom ACP Agent. Messages sent in the Bot's Orca chat will route directly to your bound ChatGPT Desktop conversation and stream replies back into the same Orca Bot thread.

## Known Limitations

- **Windows only**: Uses Windows UI Automation (`System.Windows.Automation`); macOS and Linux are not supported.
- **Interactive desktop required**: Must run in the same interactive Windows desktop session (`Default`) as ChatGPT Desktop. Sandboxed/headless desktops (such as isolated session desktops) cannot inspect user desktop windows and will fail closed with `desktop_isolated`.
- **UI structure sensitivity**: Relies on ChatGPT Desktop's accessibility structure (composer-bearing `ControlType.Document`, `message-row` / `self` turns or standard accessibility labels, `ValuePattern` / background render-widget text input, and localized Send/Stop buttons). Major ChatGPT Desktop UI redesigns may require updating selectors in `src/win-uia/ChatGptDotBridge.cs`.
- **Non-disruptive background input**: Prefers `ValuePattern` and background `Chrome_RenderWidgetHostHWND` input so replies do not pull ChatGPT Desktop to the foreground during normal use; if a controlled input requires foreground activation fallback, previous window focus and cursor position are restored immediately after sending.
- **Single active turn per bound conversation**: Concurrent prompts to the same session are rejected by the single-flight guard to prevent interleaved messages.
- **Text-only prompts**: `promptCapabilities.image` is `false`; attachments and tool calls are not bridged into ChatGPT Desktop.

## Uninstallation

1. Remove the Custom ACP Agent and/or Bot entry from your experimental Orca dev profile.
2. If you ran `npm link`, unlink the binary:
   ```powershell
   npm unlink -g orca-dot-bot
   ```
3. Delete the cloned repository folder and local state/cache folder (`%USERPROFILE%\.orca-dot-bot`, or your custom `--state-dir`).

## License

[MIT](./LICENSE)
