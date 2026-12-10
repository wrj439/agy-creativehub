---
name: vectorize-repaint
description: >-
  Use when converting an existing raster image (illustration, icon, mascot, screenshot) into infinitely scalable SVG + supersampled PNG locally on CPU using dsh-paint (VTracer), or monitoring/controlling vectorization progress and gallery.
---

# 矢量重绘（dsh-paint / VTracer）

- **定位**：纯粹的**图像矢量化重绘**工具（CPU 本地算法，不联网、不用显卡），适合将 ComfyUI 或 Gemini 生成的插画、Logo、贴纸转成可无限放大的 SVG 与高清 PNG；**必须提供已有输入图片**，不能凭空生成。
- **工具**：
  1. `art_vectorize_draw`：传入 `src`、`size`（推荐 2048 或 4096；8192 耗时约 78s / ~3.5GB 内存，日常 4K 足够）、可选 `trace`（默认等于 `size`，调低会发糊）与 `crop`。
  2. `art_vectorize_status`：查看实时进度与 Python 3.12（`vtracer.cp312-win_amd64.pyd`）运行环境。
  3. `art_vectorize_control`：对长任务发送 `pause` / `resume` / `stop`。
  4. `art_paint_gallery`：列出 `~/.art-studio/paint/output`（可配置）中的矢量与位图产物。
