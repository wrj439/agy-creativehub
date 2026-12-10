---
name: art-studio-collaboration
description: >-
  Master collaboration guide for agy-art-studio uniting DrawAI (AI-assisted vector/diagram/MG motion canvas), OpenMotion (video/design/game), dsh-paint (CPU vectorization), handwritten-pixel-art (pixel rendering & quantization critique), Gemini Web, Google Flow, and ComfyUI. Use when planning multi-engine art pipelines, choosing the right tool for a diagram/illustration/video/game/vector request, or opening the studio sidecar panel.
---

# 综合艺术创作工作室协作总览

优先调用 `art_studio_overview` 探明各核心引擎的当前在线与依赖状态（DrawAI + wb.mjs、OpenMotion :4173、Paint Python 3.12、Pixel Kit、Gemini Web :8083、Google Flow、ComfyUI :8188），并可附带面板链接 `[综合艺术创作工作室](sidecar://agy-art-studio/studio/ui.html)`。涉及 DrawAI 画布操作与 AI 辅助绘图细节时，配合加载 `drawai-assisted-design` 技能。

## 七类核心协作方案

### 1. DrawAI 架构/流程图 → 矢量重绘与高精出版
- **步骤**：`art_drawai_read` 读图或 `art_drawai_apply` 生成节点/连线架构图 → `art_drawai_export(format="svg")` 导出矢量原稿 → 需要手绘质感或超清海报时接 `art_vectorize_draw(src, size=4096)` 二次矢量平滑或转 4K PNG。

### 2. 参考图/白板草图 → DrawAI 复刻重绘与 AI 精修
- **步骤**：调用 `art_drawai_trace(image=..., mode="diagram"|"icon"|"illustration")` 将位图逆向解析为可编辑的 `.drawai` 节点图与 SVG → `art_drawai_apply(expectRevision=...)` 调整语义标签、配色与版式 → `art_drawai_export` 导出 SVG / HTML / MXFile。

### 3. 角色与跨模态衍生（搜图 ↔ Gemini 底稿 ↔ ComfyUI 改画风/蒙版 ↔ 矢量/像素）
- **正向（特定角色/复杂场景画风精修）**：`art_image_hunt` / `art_image_search` 搜参考提特征 → `art_gemini_image` 产强语义构图/道具/文字底稿 → ComfyUI（通用 SDXL / Flux / 二次元动漫底模 + ControlNet）转目标画风 → **若周边物品、文字或背景在全图重绘中受损，立即改用角色主体蒙版局部重绘，只转角色画风、原封保住底稿周边**。
- **反向（已有 ComfyUI 锁脸立绘 → 多模态衍生）**：ComfyUI（本地工作流 + LoRA 锁立绘，落盘 `~/Pictures/art-studio/comfyui`）→ `art_gemini_image`（`referenceImages` 中文指令改服装/表情/场景 + `upscale: true`）→ 分支输出：
  - **信息图/分镜版式**：导入 DrawAI 面板或参考流生成带标注的 SVG 解说图；
  - **矢量周边/贴纸**：`art_vectorize_draw(src, size=4096)` 产 SVG + 4K PNG；
  - **像素头像/游戏精灵**：`art_pixel_quantize(src, gridSize=128, colors=44, autoCrop=true)` 出像素初稿，再按 `handwritten-pixel-art` 人工精修细节。

### 4. 动态宣传片与 MG 短片工业化管线（俯仰代码动画 + DrawAI + Flow + OpenMotion）
- **步骤**：中文文案驱动的连贯代码动画优先加载 **`fy-code-animation`**（10 步导演流：读懂全文 → 语义分段 → `art_code_anim_styles(action="audit")` 完整阅读画风与依赖审计 → 四案差异化配乐 → 区分 `card`/`still`/`audition`/`final` 阶段交付），或用 `art_drawai_templates` 检索 124 条 Shotcraft 分镜与 15 套 MG 风格 → DrawAI 生成/导出镜头分镜，或用 Gemini Image / ComfyUI 出关键帧 → `art_flow_route(intent="video_draft")` 用 `veo-lite` 验证运镜 → 定稿切 `veo-fast` 或 `art_gemini_video(firstFrame=...)` 生成视频片段 → `art_flow_music` / `art_gemini_music` 配乐 + `art_gemini_tts` 配音 → 选择一条管线完成合成：
  - **MG 矢量动效成片**：`art_drawai_motion` + `art_drawai_audio`（`wb.mjs` + FFmpeg 音画对齐导出 MP4）；
  - **时间轴可交互视频**：`openmotion_create_project` + `openmotion_import_assets` 导入 OpenMotion Studio 编排可 seek 的 GSAP 字幕、数据卡片与转场并导出 MP4。

### 5. 像素风独立游戏与互动作品（整合 `game-art-ai-pipeline`）
- **规划与立绘**：先加载 **`game-art-ai-pipeline`**（含 `frameronin-antigravity` + `custom_image_router.py`），确立单锚点角色，Gemini 多模态调整表情/动作 + 本地 SDXL 锁画风，透明道具走兼容透明底生成的图像接口。
- **像素清洗、去底与动画组装**：
  - 不透明角色用连通域去底 + `perfect_pixel_refine.py`（FFT 网格探测 + Sobel 边缘吸附）消除伪像素，再用 `sprite-sheet-toolbox.html`（4 合 1 交互微调/合并/`3×3→9×6`）或 `Aseprite`/`gif-factory` 导出慢节奏 `.aseprite`/`.gif`；
  - 视频转序列与半透明烟雾光效用 `FramePacker`（`framepacker.cn`）或黑白双底差值抠图；
  - 手写逐像素精品路线加载 `handwritten-pixel-art` + `art_pixel_critique`。
- **游戏特效与互动原型**：外部像素特效工程或引擎插件可按项目目录接入；浏览器互动游戏用 `openmotion_game_create` / `playtest`；配乐走 `art_gemini_music` / `Flow Music`。

### 6. 参考视频拆解复刻与模板资产化
- **步骤**：DrawAI `art_drawai_trace(kind="video")` 抽帧复刻矢量结构，或 `openmotion-recreate` / `openmotion-video-to-template` 拆解参考片节奏 → ComfyUI / Gemini Image / DrawAI 重绘替换镜头底图 → `art_gemini_video(firstFrame=...)` 或 Flow 补齐动态镜头 → `openmotion_edit_project` 回填并 `openmotion_project_archive` 打包为可复用模板 ZIP。

### 7. 算力与配额分级路由策略
- **0 联网离线档**：DrawAI 本地画布/SVG/trace/wb.mjs + `handwritten-pixel-art` + `art_vectorize_draw` + OpenMotion 原生 HTML/GSAP + 本地 ComfyUI；
- **草稿试错档**：Flow `veo-lite` + `gemini-web`；
- **标准批量档**：Flow `veo-fast` + `flow-music`；
- **终稿旗舰档**：`veo-quality` + ComfyUI Detailer + 4K/8K 矢量超采样 + DrawAI/OpenMotion 精编输出。
