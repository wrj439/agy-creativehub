---
name: google-whisk
description: >-
  Remix images with Subject, Scene, and Style visual references and animate images into short video clips
  using Google Whisk and Whisk Animate (labs.google/fx/tools/whisk) via Supergravity's `whisk_generate_image`
  and `whisk_animate` MCP tools or `supergravity whisk` CLI. Use for concept art, character consistency,
  style transfer, and quick image-to-video loops on Google AI Ultra web quota.
---

# Google Whisk & Whisk Animate Workflow

Use Google Whisk when you want visual remixing driven by reference images (Subject + Scene + Style) or fast image-to-video animation via Whisk Animate.

## 1. Inspect Readiness

```bash
supergravity whisk status
supergravity whisk inspect
```

Or call `supergravity_inspect_ui(target="whisk")` over MCP.

## 2. Generate Remixed Images (Dry-Run Default)

Call `whisk_generate_image(..., submit=False)` to validate reference uploads and selectors first, then re-run with `submit=True` to generate and download PNG output:

```bash
# Dry-run preparation (spends zero credits)
supergravity whisk image --prompt "Cozy rain-slicked Tokyo alley at dusk" --style-image ./style_ref.png

# Live generation & download
supergravity whisk image --prompt "Cozy rain-slicked Tokyo alley at dusk" --subject-image ./hero.png --style-image ./style_ref.png --submit
```

## 3. Whisk Animate (Image-to-Video)

Call `whisk_animate(prompt="Gentle camera push-in, rain particles drifting", image_path="./keyframe.png", submit=False)` to verify the Animate control, then pass `submit=True` to render and download the `.mp4` clip.

## 4. Safety & DOM Drift

- Never bypass `auth_required` or `captcha_blocked`; instruct the user to run `supergravity login`.
- If Google updates Whisk's DOM, run `supergravity whisk inspect` and override selectors in `~/.supergravity/selectors.yaml`.
