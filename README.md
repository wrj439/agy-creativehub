# agy-creativehub (Portable Edition of `agy-art-studio` v1.4.0)

Standalone, self-contained creative suite plugin for Google Antigravity (`~/.gemini/config/plugins/agy-art-studio`), bundling DrawAI, CPU Vectorization (`vtracer`), Handwritten Pixel Art + Aseprite bridge, GIF Factory, Image Search/Merge tools, 341 Code-Animation Styles + `fy-code-animation`, plus bridges for OpenMotion, Gemini Web, Google Flow, ComfyUI, Stitch, and Genie.

All personal paths, credentials, cookies, browser profiles, and user-specific workflows have been stripped. Runtime data and outputs default to portable directories under `~/` and can be overridden via environment variables.

## Included Engines & Skills
- **DrawAI (`vendor/dsh-drawai`)**: Vector diagramming, screenshot/video trace, 124 Shotcraft cards, 15 MG styles, `wb.mjs` + FFmpeg rendering.
- **GIF Factory (`vendor/gif-factory`)**: Global 250-color palette-locked transparent GIF exporter, 16 motion curves, 15 pixel badges, and frame-by-frame audit.
- **CPU Vectorization (`vendor/dsh-paint`)**: Local VTracer raster-to-SVG + supersampled PNG pipeline.
- **Pixel Art + Aseprite (`vendor/dsh-aseprite`, `skills/handwritten-pixel-art`, `skills/game-art-ai-pipeline`, `skills/frameronin-antigravity`)**: Programmatic pixel art, FFT+Sobel mixel cleanup, sprite-sheet toolbox, and Aseprite exporter.
- **Code Animation (`vendor/code-anim-styles`, `skills/fy-code-animation`)**: 341 bundled style prompts & preview thumbnails with 10-step director workflow and contract tests.
- **Image Tools (`vendor/image-tools`)**: Multi-source anime/photo/reverse image lookup and collage composition.
- **Bridges & Sidecar UI (`core/`, `servers/`, `sidecars/studio/`)**: Studio sidecar dashboard (`sidecar://agy-art-studio/studio/ui.html`), dual MCP servers (`art-studio`, `openmotion-bridge`), Gemini Web manager, Google Flow queue & ledger, ComfyUI workflow launcher, Stitch & Genie connectors.

## Portable Paths & Environment Overrides
- `AGY_ART_STUDIO_DATA` (default `~/.art-studio`): Settings, Flow queue, quota ledger, logs, paint gallery, Gemini kernel data.
- `AGY_ART_STUDIO_OUTPUT_DIR` (default `~/Pictures/art-studio`): Default output root (`drawai/`, `pixel/`, `gemini/`, `comfyui/`).
- `OPENMOTION_ROOT` (optional): External OpenMotion installation directory if using OpenMotion Studio (`http://127.0.0.1:4173`).
- `ASEPRITE_EXE` / `FFMPEG_PATH` (optional): Override executable paths if not on `PATH`.
- `~/.art-studio/secrets.json` (or `STITCH_API_KEY` / `OPENAI_IMAGE_API_KEY` / `CUSTOM_IMAGE_API_KEY` env vars): Optional API credentials.

## Quick Install

Clone into the Antigravity plugins directory as `agy-art-studio` (or download the portable release ZIP):

```bash
# Windows (PowerShell)
git clone https://github.com/<USER>/agy-creativehub.git "$env:USERPROFILE\.gemini\config\plugins\agy-art-studio"
pwsh -File "$env:USERPROFILE\.gemini\config\plugins\agy-art-studio\scripts\install-deps.ps1"

# macOS / Linux
git clone https://github.com/<USER>/agy-creativehub.git ~/.gemini/config/plugins/agy-art-studio
bash ~/.gemini/config/plugins/agy-art-studio/scripts/install-deps.sh
```

Then ensure `"disabled": false` in `plugin.json` (already enabled by default), restart Antigravity / reload MCP servers, and open `[综合艺术创作工作室](sidecar://agy-art-studio/studio/ui.html)`.
