# Contributing

Thank you for your interest in improving `orca-dot-bot`.

## Security & Privacy Rules

- **No secrets or personal data**: Never commit API keys, tokens, cookies, screenshots, private chat logs, personal conversation titles, or user-specific absolute paths.
- **No bundled binaries**: Keep `src/win-uia/ChatGptDotBridge.cs` as plain readable source. Do not commit `.exe` or `.dll` files.
- **No model impersonation**: This bridge must only interact with the local signed-in ChatGPT Desktop UI via documented Windows UI Automation APIs. Do not route turns through external model APIs or other agent CLIs.

## Local Checks

Run all checks before opening a pull request:

```powershell
node --test tests/*.test.mjs
node scripts/verify-roundtrip.mjs --mock
node scripts/privacy-audit.mjs
```
