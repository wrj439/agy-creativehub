---
name: google-flow
description: >-
  Generate AI videos, images, and music tracks using the user's paid Google AI Ultra web quotas on
  Google Flow (flow.google.com) and Google Flow Music (www.flowmusic.app) via Supergravity MCP tools
  (`flow_generate_video`, `flow_generate_image`, `flowmusic_generate`, `flow_download_latest`) or
  `supergravity flow` CLI. Use when creating media with web subscription credits instead of per-call API billing.
---

# Google Flow & Flow Music Workflow

Generate cinematic video, images, and music tracks against Google AI Ultra web quotas via isolated headless Chrome CDP.

## 1. Check Readiness & Inspect Live Controls

- `supergravity_status()` — verify Chrome CDP and profile readiness.
- `supergravity_inspect_ui(target="flow")` or `supergravity_inspect_ui(target="flowmusic")` — inspect current controls and remaining credit text.

## 2. Dry-Run First, Then Submit

All generation tools default to **`submit=False`** (fills prompts, aspect ratio, and reference frames without spending credits). Always dry-run first when testing selectors or crafting a prompt; pass **`submit=True`** only when ready to spend quota:

- Video: `flow_generate_video(prompt=..., first_frame=..., last_frame=..., aspect_ratio="16:9", submit=False)`
- Image: `flow_generate_image(prompt=..., aspect_ratio="16:9", submit=False)`
- Music: `flowmusic_generate(prompt=..., lyrics=..., submit=False)`
- Fetch latest outputs: `flow_download_latest(target="flow" | "flowmusic", limit=1)`

CLI equivalents:

```bash
supergravity flow status
supergravity flow video --prompt "Slow push-in over misty mountains at sunrise" --aspect 16:9
supergravity flow music --prompt "Warm piano and restrained cello, 96 BPM, instrumental" --submit
```

## 3. Safety Boundaries

- Jobs are serialized with an exclusive lock to prevent duplicate credit charges.
- On `auth_required`, `onboarding_required`, or `captcha_blocked`, stop immediately and ask the user to run `supergravity login`.
