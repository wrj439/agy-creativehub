# agy-creativehub · 综合艺术创作工作室（Antigravity 可移植整合插件）

> 将 **DeepSeek Harness (DSH)** 生态中优秀的创意类插件与多个开源视觉/动效/像素创作项目统一迁移并整合为单个 **Google Antigravity** 可移植插件（内部插件标识 `agy-art-studio`，版本 `1.4.0-portable`）。
> 提供 **53 个自研 `art_*` MCP 工具**、**独立可视化 Sidecar 工作室面板**（95 条后端路由）、**24 项创作工作流技能**与开箱即用的离线引擎依赖。

本仓库版本已完成全面脱敏与可移植改造：已移除所有个人本地路径、账号登录态、浏览器配置、私人密钥引用及个人定制工作流，所有运行时数据与生成产物默认落在用户主目录下的标准便携路径，可通过环境变量自由重定向。

---

## 一、核心亮点

- **一站式多引擎协同**：统一调度矢量绘图/分镜（DrawAI）、CPU 矢量化（VTracer）、手写像素与 Aseprite 工程、零闪烁透明 GIF 工厂、341 套代码动画风格库、多源聚合搜图、OpenMotion 时间轴视频/HTML/游戏，以及 Gemini Web、Google Flow、ComfyUI、Stitch、Genie。
- **双 MCP 服务与优雅降级**：
  - `agy-art-studio`（`servers/art-studio-mcp.mjs`）：完整暴露 `53` 个带 `art_` 前缀的创作工具，避免与其他插件工具重名冲突。
  - `agy-art-studio-openmotion`（`servers/openmotion-mcp-launcher.mjs`）：检测到外部 OpenMotion 时自动透传其完整 MCP 工具；未安装时自动切换为 `openmotion_setup_status` 占位服务，不报启动错误。
- **可视化 Sidecar 工作台**：安装并启用后，可在 Antigravity 侧边栏一键打开 `[综合艺术创作工作室](sidecar://agy-art-studio/studio/ui.html)`，集中查看引擎状态、画布预览、像素画板、GIF 导出、341 风格库检索、Flow 队列与设置项。
- **内置常用引擎，免手工拼接**：`vendor/` 目录直接内置 `dsh-drawai`、`dsh-paint`、`dsh-aseprite`、`gif-factory` 核心脚本与风格库、`dsh-image-hunt` + 聚合搜图工具，以及 `341` 套代码动画风格提示词与缩略图。

---

## 二、从 DeepSeek Harness (DSH) 生态迁移的功能明细

本插件重点将 DeepSeek Harness (DSH) 社区多个分散的艺术与多媒体插件适配到了 Antigravity 的 **MCP + Sidecar + Skill** 体系，并打通了跨引擎串联工作流：

| 迁移来源（DSH 插件） | 原项目 / 作者链接 | 迁移并整合进本插件的功能与工具 |
|---|---|---|
| **`dsh-drawai`** (`v0.4.9`) | [fourzkw/dsh-drawai](https://github.com/fourzkw/dsh-drawai) · [npm](https://www.npmjs.com/package/dsh-drawai) | AI 辅助矢量画布读写与乐观锁编辑（`art_drawai_read` / `art_drawai_apply`）、SVG/PNG/HTML/draw.io MXFile 导出（`art_drawai_export`）、位图与视频逆向矢量化复刻（`art_drawai_trace`）、124 条 Shotcraft 镜头卡与 15 套 MG 整片风格（`art_drawai_templates`）、Workbuddy (`wb.mjs`) + FFmpeg 动效与音画对齐（`art_drawai_motion` / `art_drawai_audio`）。 |
| **`dsh-paint`** (`v0.1.1`) | [npm: dsh-paint](https://www.npmjs.com/package/dsh-paint)（作者 `kongbaiwin`，底层 [visioncortex/vtracer](https://github.com/visioncortex/vtracer)） | 纯本地 CPU 位图转可无限放大 SVG + 超采样 PNG（`art_vectorize_draw`）、实时进度监控与暂停/继续/停止控制（`art_vectorize_status` / `art_vectorize_control`）、矢量化成品画廊管理（`art_paint_gallery`）。 |
| **`dsh-pixel-art`** (`v0.1.1`) | [Alkaid4521/dsh-pixel-art](https://github.com/Alkaid4521/dsh-pixel-art) | `handwritten-pixel-art` 无模型逐像素绘制工作流与核心工具库（`pixel_kit.py` / `png_node.mjs`）、图像像素网格量化（`art_pixel_quantize`）、6 维客观像素质量自检（`art_pixel_critique`）及像素蓝图接口（`art_pixel_kit_info` / `art_pixel_blueprint`）。 |
| **`dsh-aseprite`** (`v0.3.0`) | [npm: dsh-aseprite](https://www.npmjs.com/package/dsh-aseprite)（遵循 [Aseprite 文件格式规范](https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md)） | 纯 JS 无依赖 `.aseprite`/`.ase` 二进制编解码（`ase-codec.js`）、声明式安全蓝图执行器（`blueprints.js`）与多图层像素画布模型（`editor.js`），并结合本地 Aseprite CLI 导出桥接（`art_aseprite_*`）及 GIF ⇄ 精灵表互转（`art_pixel_gif_to_sheet` / `art_pixel_sheet_to_gif`）。 |
| **`dsh-image-hunt`** (`v1.4.1`) + 搜图整合 | [fomalhaut1998/dsh-image-hunt](https://github.com/fomalhaut1998/dsh-image-hunt) · [npm](https://www.npmjs.com/package/dsh-image-hunt) | 整合多源摄影/开源免版权素材/矢量图标检索、二次元插画 Tag 规范反查、内容指纹去重与以图搜源（`art_image_search` / `art_image_hunt` / `art_anime_search` / `art_photo_search` / `art_image_merge_sources`）。 |
| **`dsh-gemini-web`** (`v0.3.6`) | [npm: dsh-gemini-web](https://www.npmjs.com/package/dsh-gemini-web) · 内核 [zexadev/gemini-web2api-go](https://github.com/zexadev/gemini-web2api-go) | 迁移本地 Gemini Web 反代内核状态探针、进程启停、保活管理（`art_gemini_probe` / `art_gemini_web_control`）与多模态生图/改图、异步视频、Lyria 音乐、Canvas、TTS 统一调用（`art_gemini_image` / `video` / `music` / `canvas` / `tts`）。 |
| **`dsh-comfyui`** (`v0.5.5` 桥接适配) | [fandc520/dsh-comfyui](https://github.com/fandc520/dsh-comfyui)（对接 [ComfyUI](https://github.com/comfyanonymous/ComfyUI)） | 迁移本地/远端 ComfyUI 工作流扫描、参考配方读取与 API 队列提交/结果归档（`art_comfyui_workflows` / `art_comfyui_reference` / `art_comfyui_queue`）；已剥离私人底模与固定硬件绑定，保留通用标准接口。 |

---

## 三、整合的社区开源引擎与技能工作流

除上述 DSH 插件外，本工作室还整合了以下开源创作工具与工作流规范，实现从文字/参考图到静帧、精灵、GIF、矢量图与完整成片的闭环：

| 模块 | 上游项目链接 | 整合能力说明 |
|---|---|---|
| **俯仰代码动画 (`fy-code-animation` v1.0.0) + 341 风格库** | [Akillll-DuoHe/fy-code-animation (GitHub)](https://github.com/Akillll-DuoHe/fy-code-animation) · [Gitee](https://gitee.com/Akillll-DuoHe/fy-code-animation) | 内置 341 套代码动画风格提示词、预览图与挑选页（`vendor/code-anim-styles`），集成 10 步中文文案导演流、环境体检 `doctor.py`、原位 SHA 依赖校验、任务卡契约验证（`art_code_anim_styles`），并按 10 大系列自动推荐下游引擎。 |
| **GIF 工厂 (`gif-factory`)** | [WoYun520/gif-factory](https://github.com/WoYun520/gif-factory) | 集成核心导出脚本、12 套内置风格模板、16 种轻动效曲线与 15 种像素情绪徽章，采用全局锁定 250 色调色板消除透明 GIF 闪烁，并自动执行逐帧与首尾接缝审计（`art_gif_factory_*`）。 |
| **OpenMotion 视频 / 设计 / 游戏引擎桥接** | [nexu-io/openmotion](https://github.com/nexu-io/openmotion) | 集成 OpenMotion 9 套完整创作技能（导演、制作、HTML 设计、游戏、素材生成、模板互转、参考片复刻）与服务端探针/自动拉起桥接（`art_openmotion_status` / `art_openmotion_ensure`）。 |
| **Supergravity 技能与 Google Flow / Stitch / Genie 桥接** | [IMLIULIAN/supergravity](https://github.com/IMLIULIAN/supergravity) | 提供 Google Flow 模型分层路由（`veo-lite` / `veo-fast` / `veo-quality` / `flow-music`）、分镜任务队列与配额账本（`art_flow_*`），以及 Stitch（`art_stitch_call`）、Genie（`art_genie_*`）与 Supergravity 配套技能文档。 |
| **游戏美术 AI 工业化管线 (`game-art-ai-pipeline` & `frameronin-antigravity`)** | [theamusing/perfectPixel](https://github.com/theamusing/perfectPixel) · [FramePacker](https://www.framepacker.cn) · [FrameRonin](https://frameronin.com) · [godot-fun/gai](https://github.com/godot-fun/gai) · [patch-gg/pixelfx](https://github.com/patch-gg/pixelfx) | 沉淀单锚点角色立绘、8/16 帧动作网格、FFT+Sobel 真像素规整脚本（`perfect_pixel_refine.py`）、离线 4 合 1 精灵切帧箱（`sprite-sheet-toolbox.html`）、半透明特效抠图与资产清单契约规范，以及可配置的便携多级生图路由脚本（`custom_image_router.py`）。 |

---

## 四、目录结构与便携路径约定

```text
agy-art-studio/
├── plugin.json                # Antigravity 插件清单（默认 disabled: false）
├── mcp_config.json            # 双 MCP 启动配置（基于 ${PLUGIN_ROOT} / ${PLUGIN_DATA}）
├── hooks.json & hooks/        # 媒体自动归档钩子（默认落盘 ~/Pictures/art-studio/gemini）
├── rules/AGENTS.md            # 插件启用时的引擎分工与输出规范
├── core/                      # 20+ 核心引擎桥接与配置管理模块
├── servers/                   # art-studio-mcp.mjs (53 工具) + openmotion-mcp-launcher.mjs
├── sidecars/studio/           # 可视化工作台后端 (95 路由) 与前端单页界面
├── skills/                    # 24 个内置创作技能（含 fy-code-animation、pixel、drawai 等）
├── vendor/                    # 内置引擎核心：dsh-drawai / dsh-paint / dsh-aseprite / gif-factory / image-tools / code-anim-styles
└── scripts/                   # 跨平台一键依赖初始化脚本（install-deps.ps1 / .sh）
```

### 环境变量覆盖（全部可选）
- `AGY_ART_STUDIO_DATA`：运行配置、Flow 队列、配额账本、日志、密钥与内核数据目录（默认 `~/.art-studio`）。
- `AGY_ART_STUDIO_OUTPUT_DIR`：各类媒体与画布默认输出根目录（默认 `~/Pictures/art-studio`，自动分目录到 `drawai/`、`pixel/`、`gemini/`、`comfyui/`、`vector/`）。
- `OPENMOTION_ROOT`：外部已安装的 OpenMotion 仓库目录（可选，未配置时自动降级）。
- `FFMPEG_PATH` / `ASEPRITE_EXE`：自定义 FFmpeg 或 Aseprite 可执行文件路径（默认自动从 `PATH` 查找）。
- 可选 API 凭据：支持通过环境变量（`STITCH_API_KEY`、`CUSTOM_IMAGE_API_BASE`、`CUSTOM_IMAGE_API_KEY`、`HTTPS_PROXY` 等）或本地 `~/.art-studio/secrets.json`、`~/.art-studio/secrets/booru.json`、`~/.art-studio/frameronin.json` 注入。

---

## 五、快速安装

### 方式 A：通过 Git 克隆安装（推荐）

将仓库克隆到 Antigravity 插件目录并命名为 `agy-art-studio`（保持与 `sidecar://agy-art-studio/studio/ui.html` 面板路由一致）：

```powershell
# Windows (PowerShell)
git clone https://github.com/wrj439/agy-creativehub.git "$env:USERPROFILE\.gemini\config\plugins\agy-art-studio"
pwsh -File "$env:USERPROFILE\.gemini\config\plugins\agy-art-studio\scripts\install-deps.ps1"
```

```bash
# macOS / Linux
git clone https://github.com/wrj439/agy-creativehub.git ~/.gemini/config/plugins/agy-art-studio
bash ~/.gemini/config/plugins/agy-art-studio/scripts/install-deps.sh
```

> `install-deps` 脚本会自动检查 Node.js（>= 20），为根目录和 `vendor/dsh-drawai` 安装生产依赖，并按需创建 `~/.art-studio/venv` 安装 Python 依赖（`pillow`、`numpy` 以及可选的 `vtracer`）。

### 方式 B：使用 Release 完整离线包
1. 从本仓库 Releases 下载 `agy-art-studio-portable-v1.4.0.zip`（已预装 Node `node_modules`）。
2. 将压缩包内的 `agy-art-studio/` 目录解压至 `%USERPROFILE%\.gemini\config\plugins\agy-art-studio`（Windows）或 `~/.gemini/config/plugins/agy-art-studio`（macOS/Linux）。
3. 重启 Antigravity 或重载 MCP 服务，在对话或侧边栏打开 `[综合艺术创作工作室](sidecar://agy-art-studio/studio/ui.html)` 即可使用。

---

## 六、开源致谢与许可声明

本整合项目站在众多优秀社区开发者与开源项目的基础上完成，特此向以下原项目与作者致谢（所有第三方源码与提示词集合均保留其原始许可声明）：

- **DeepSeek Harness (DSH) 生态插件**：
  - [fourzkw/dsh-drawai](https://github.com/fourzkw/dsh-drawai)（MIT License）
  - [fomalhaut1998/dsh-image-hunt](https://github.com/fomalhaut1998/dsh-image-hunt)（MIT License）
  - [Alkaid4521/dsh-pixel-art](https://github.com/Alkaid4521/dsh-pixel-art)
  - [fandc520/dsh-comfyui](https://github.com/fandc520/dsh-comfyui)
  - `dsh-paint`（作者 `kongbaiwin`，基于 [visioncortex/vtracer](https://github.com/visioncortex/vtracer)）
  - `dsh-aseprite`（遵循 [aseprite/aseprite](https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md) 格式规范）
  - `dsh-gemini-web` 与 [zexadev/gemini-web2api-go](https://github.com/zexadev/gemini-web2api-go)
- **开源创作引擎与技能生态**：
  - 《俯仰观照》· [Akillll-DuoHe/fy-code-animation](https://github.com/Akillll-DuoHe/fy-code-animation)（[Gitee](https://gitee.com/Akillll-DuoHe/fy-code-animation)）与 341 代码动画风格库 —— **请遵守原作者约定：免费使用、免费分享，禁止包装成付费课程、付费 skills 或其他收费资料出售**（详见 `skills/fy-code-animation/LICENSE.md` 与 `vendor/code-anim-styles/许可与来源.md`）。
  - [WoYun520/gif-factory](https://github.com/WoYun520/gif-factory)（含其致谢的 [adrianpunk/Punk-Posters](https://github.com/adrianpunk/Punk-Posters) 与 [lemomo-ai/lemo-opuscar](https://github.com/lemomo-ai/lemo-opuscar)）
  - [nexu-io/openmotion](https://github.com/nexu-io/openmotion)
  - [IMLIULIAN/supergravity](https://github.com/IMLIULIAN/supergravity)
  - [theamusing/perfectPixel](https://github.com/theamusing/perfectPixel)、[godot-fun/gai](https://github.com/godot-fun/gai)、[patch-gg/pixelfx](https://github.com/patch-gg/pixelfx)、[FramePacker](https://www.framepacker.cn)、[FrameRonin](https://frameronin.com)
- 本仓库整合胶水代码、MCP 桥接与 Sidecar 面板部分采用 MIT License；各内置 `vendor/` 及 `skills/` 子目录内原有第三方内容继续受其各自原始许可约束。
