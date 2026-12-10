---
name: supergravity-setup
description: >-
  Install, diagnose, and troubleshoot Supergravity (isolated Chrome CDP sign-in, helper tools,
  selector overrides, and multi-agent setup across Antigravity, Claude Code, Gemini CLI, and Codex).
  Use when any Supergravity tool returns auth_required, not_installed, or selector_not_found, or when
  the user wants to configure Supergravity.
---

# Supergravity Setup & Troubleshooting

Use this skill to verify Supergravity readiness, guide one-time browser login, or recover from DOM selector drift.

## 1. Run Diagnostics First

Call `supergravity_status()` via MCP, or run:

```bash
supergravity doctor
# Optional live web readiness probe (read-only, spends zero credits):
supergravity doctor --live
```

Check these fields:
- `chrome_found`: Chrome/Chromium binary detected (override via `SUPERGRAVITY_CHROME_PATH`).
- `cdp.profile_initialized`: Whether `~/.supergravity/profiles/<name>` has signed-in cookies.
- `colab_mcp_installed` / `nlm_installed`: Optional upstream CLIs (`colab-mcp` and `notebooklm-mcp-cli`).
- `agents`: Registration status across Antigravity, Claude Code, Gemini CLI, and OpenAI Codex.

## 2. One-Time Interactive Sign-In

Never attempt to automate Google login forms, 2FA, or CAPTCHAs. When any tool returns `auth_required`, `onboarding_required`, or `captcha_blocked`, ask the user to run:

```bash
supergravity login
```

This launches a visible, isolated Chrome window (`~/.supergravity/profiles/default`) with tabs for Flow, Flow Music, Whisk, Colab, NotebookLM, and Gemini. Once the user signs in and presses Enter, NotebookLM cookies are synced automatically and the visible window closes cleanly so background headless runs can proceed.

## 3. Recovering from Web UI Changes (`selector_not_found`)

1. Call `supergravity_inspect_ui(target="flow" | "flowmusic" | "whisk" | "gemini_research")` to dump live visible buttons, textboxes, and file inputs.
2. Override only the changed selector key(s) in `~/.supergravity/selectors.yaml` — no Python code edits required.

## 4. Environment Variables & Multi-Profile Support

- `SUPERGRAVITY_HOME`: Base data directory (default `~/.supergravity`).
- `SUPERGRAVITY_PROFILE`: Named profile under `<home>/profiles/<name>` (default `default`).
- `SUPERGRAVITY_PROFILE_DIR`: Explicit Chrome profile path (useful for reusing an existing profile).
- `SUPERGRAVITY_CDP_PORT`: Isolated Chrome CDP port (default `9335`).
- `SUPERGRAVITY_OUTPUT_DIR`: Default download folder for generated media and Markdown reports.
