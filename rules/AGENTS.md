# 综合艺术创作工作室规范（agy-art-studio）

当 `agy-art-studio` 插件处于启用状态时，遵循以下分工、落盘与面板准则：

## 1. 核心引擎定位与默认输出目录
- **DrawAI（`art_drawai_*`）**：AI 辅助矢量绘图、系统架构/流程图、分镜布局、静态图与视频复刻重绘（`trace`）、MG 动效与音画合成（内置 `vendor/dsh-drawai`、`wb.mjs` + FFmpeg、124 条 Shotcraft 分镜与 15 套 MG 风格），默认工作区与输出目录 `~/Pictures/art-studio/drawai`。改图前先调用 `art_drawai_read` 获取当前 `revision` 并在 `art_drawai_apply` 传入 `expectRevision`。
- **OpenMotion（`openmotion_*` + `art_openmotion_*`）**：可编辑时间轴动态视频 / Design Studio HTML / Game Studio 游戏，支持自动探测或通过 `OPENMOTION_ROOT` / 设置项配置外部 OpenMotion 仓库目录，Studio 默认地址 `http://127.0.0.1:4173/`。
- **矢量重绘（`art_vectorize_draw`）**：纯本地 CPU VTracer 算法，将已有位图重绘为可无限放大的 SVG + 超采样 PNG，默认保存到 `~/.art-studio/paint/output`（推荐使用包含 `vtracer` 与 `pillow` 的 Python 3.12 虚拟环境）。
- **手写像素工坊（`handwritten-pixel-art` + `art_pixel_*` + 真 Aseprite `art_aseprite_*`）**：程序逐像素绘制、6 指标客观自检与 `aseprite` 多图层/帧标签工程导出，默认保存到 `~/Pictures/art-studio/pixel`。
- **GIF 工厂（`gif-factory` + `art_gif_factory_*`）**：内置核心引擎于 `vendor/gif-factory`，提供 16 种轻动效曲线、15 种像素徽章、全局锁定 250 色零闪烁透明 GIF 导出与首尾接缝审计。
- **Gemini Web（`art_gemini_*`）**：中文语义理解生图/多模态改图（`gemini-image`）、异步视频（`gemini-video`）、Lyria 音乐、Canvas 与 TTS，默认保存到 `~/Pictures/art-studio/gemini`。
- **Google Flow（`art_flow_*`）**：配额与模型路由——试错用 `veo-lite`、日常片段用 `veo-fast`、终稿用 `veo-quality`、配乐用 `flow-music`，默认保存到 `~/Pictures/art-studio/gemini`。
- **ComfyUI（`art_comfyui_*`）**：对接本机或远端 ComfyUI API（默认 `http://127.0.0.1:8188`），精准控制角色、画风、LoRA、ControlNet 与 Detailer 工作流，默认保存到 `~/Pictures/art-studio/comfyui`。
- **代码动画 341 风格库 + 俯仰代码动画（`fy-code-animation v1.0.0` + `art_code_anim_styles` + 工作室「代码动画库」标签页）**：直连内置 `vendor/code-anim-styles` 341 种代码动画风格提示词与缩略图，并集成 `skills/fy-code-animation`，支持 10 步导演流、SHA 原位校验、任务卡契约验证（`art_code_anim_styles(action="doctor"|"audit"|"validate_task")`）及按 10 大系列自动匹配下游引擎。
- **游戏美术 AI 全链路（`game-art-ai-pipeline`）**：立绘/精灵/特效六阶段管线指南，包含 `perfect_pixel_refine.py`（FFT+Sobel 真像素规整）、`sprite-sheet-toolbox.html`（4 合 1 精灵切帧箱）与透明特效抠图思路。

## 2. 管理面板
- 仅当本插件已启用时，可在回复中附带侧边栏胶囊链接：[综合艺术创作工作室](sidecar://agy-art-studio/studio/ui.html)。
- 本插件所有自研 MCP 工具均带 `art_` 前缀，支持通过环境变量 `AGY_ART_STUDIO_DATA` / `AGY_ART_STUDIO_OUTPUT_DIR` 覆盖默认数据与导出目录。
