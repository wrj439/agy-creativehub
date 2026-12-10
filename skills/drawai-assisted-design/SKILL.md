---
name: drawai-assisted-design
description: >-
  AI-assisted vector diagramming, architecture/flowchart drafting, image/video trace reconstruction, and MG motion + audio rendering with DrawAI (7th engine of agy-art-studio). Use when creating or editing .drawai canvases, applying style-kernel/Shotcraft recipes, tracing screenshots into editable graphs, or exporting SVG/PNG/MP4/MXFile.
---

# DrawAI AI 辅助绘图与跨引擎协作指南

DrawAI 是 `agy-art-studio` 的核心矢量引擎（内置库位于插件 `vendor/dsh-drawai`，默认工作区与产出落盘 `~/Pictures/art-studio/drawai`）。

## 1. 标准工作流（Read → Plan → Apply → Export）

1. **检查环境与工作区文档**：
   - 调用 `art_drawai_status()` 确认 `dsh-drawai` 核心库、`@resvg/resvg-js`、`wb.mjs` 与 `ffmpeg.exe` 可用。
   - 在侧边栏 `[综合艺术创作工作室](sidecar://agy-art-studio/studio/ui.html)` 的 **DrawAI 工作台** 中可实时查看工作区 `.drawai` 文档、SVG 预览、Shotcraft 卡片与 MG 动效。
2. **先读后改 + 乐观锁（禁止盲写）**：
   - 调用 `art_drawai_read({ doc, page })` 获取当前文档的 `revision`（SHA-256 摘要）、`viewBox`、`pages`、`nodes`、`edges`。
   - 调用 `art_drawai_apply({ doc, expectRevision, ops })` 提交结构化操作，支持：
     - 节点：`addNode` / `updateNode` / `deleteNode` / `move` / `duplicate` / `order`
     - 连线：`addEdge` / `updateEdge` / `setEdge` / `deleteEdge`
     - 页面与整图：`setPage` / `setMeta` / `replaceAll`
   - 若服务端返回 `409 Conflict`，先重新 `art_drawai_read` 对齐最新版本再应用修改。
3. **风格核与模板参考（124 Shotcraft + 15 MG Styles）**：
   - 调用 `art_drawai_templates({ kind: "all", q })` 检索 124 条 Shotcraft 分镜模板与 15 套动态图形样式（`editorial-poster`、`apple-keynote`、`blueprint-tech` 等），将匹配的分镜节奏或配色迁移到节点/边样式与运动节拍中。
4. **多格式导出**：
   - 调用 `art_drawai_export({ doc, format, page, theme, scale })` 导出 `svg`、`png`、`html` 或 `mxfile`（兼容 draw.io），所有输出严格限制在配置的 DrawAI 工作区内（默认 `~/Pictures/art-studio/drawai`）。

## 2. 逆向复刻（Trace：位图/白板/视频 → 可编辑矢量图）

- **静态图复刻**：`art_drawai_trace({ image, mode: "diagram" | "icon" | "illustration", outDoc })`
  - 将截图、白板草图、流程图照片或结构图自动解析为可编辑的 `.drawai` 节点图与 SVG；非 PNG 位图会自动通过专用 Python 3.12 Pillow 转换为 PNG 后进管线。
- **视频抽帧复刻**：在 Sidecar 面板或 `/api/drawai/trace` 传入 `kind: "video"`，后台异步生成重建工程并通过 `/api/drawai/job?id=...` 轮询进度。

## 3. MG 动效与音画合成（`wb.mjs` + FFmpeg）

- **动效渲染**：`art_drawai_motion({ action: "inspect" | "preview" | "render", doc, style, out })`
  - 基于工作区文档或 MG 工程渲染 MP4 / 预览帧。
- **音画对齐**：`art_drawai_audio({ action: "tts" | "bgm" | "mix" | "beats", doc, audio, text, out })`
  - 结合节拍分析与字幕/配音轨合成，支持接入 `art_gemini_tts` 或 `art_flow_music` 产出的音频文件。

## 4. 跨引擎组合推荐（P1–P6）

| 管线 | 组合路径 | 适用场景 |
|---|---|---|
| **P1 架构→矢量精修** | `art_drawai_apply` → `art_drawai_export(svg/png)` → `art_vectorize_draw` | 论文插图、技术架构海报、超清出版物 |
| **P2 截屏→复刻→再设计** | `art_drawai_trace` → `art_drawai_apply(expectRevision)` → `art_drawai_export` | 参考图拆解重绘、白板转规范流程图 |
| **P3 分镜→视频大模型** | `art_drawai_templates` + DrawAI 分镜 → `art_flow_route(veo-lite/veo-fast)` → `openmotion_create_project` | 商业短片分镜预演与多镜头剪辑 |
| **P4 MG 音画成片** | DrawAI MG 画布 + `art_flow_music`/`art_gemini_tts` → `art_drawai_motion` + `art_drawai_audio` | 数据动画、科普卡片视频、产品发布会片头 |
| **P5 AIGC→排版标注** | `art_comfyui_*` / `art_gemini_image` → DrawAI SVG 标注框与连线 | 角色设定集、拆解图鉴、信息图 |
| **P6 矢量 HUD→像素化** | DrawAI 简洁几何 UI → `art_drawai_export(png)` → `art_pixel_quantize` | 独立游戏像素风 UI/HUD 与图标集 |
