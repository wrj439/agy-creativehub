# 游戏美术 AI 管线六大来源技术拆解（Blueprints & Sources）

本参考汇总了提炼 `game-art-ai-pipeline` 时拆解的 6 个视频、开源项目与本地工具的技术细节，便于按需深入查阅。

---

## 1. FramePacker（B 站 `BV15JyWzXEpJ` · `Dreamland工坊`）

- **定位**：免安装浏览器端一站式 2D 动画与游戏资产后处理平台（官网 `https://www.framepacker.cn`，视频时长 380s）。
- **核心能力**：
  1. **多格式吞吐**：支持视频（AI 生成 MP4 等）、WebM、GIF、精灵图集、APNG、SVG 导入与任意分辨率导出；
  2. **独家半透明特效与烟雾抠图**：针对技能光效、火焰、烟雾边缘做去背景色与消色溢（Color Spill Removal）并完整保留 Alpha 半透明渐变，解决传统纯色抠图放到深色场景发白/发灰锯齿的问题；
  3. **多图层动画合成**：同一工程内支持多动画图层叠加组合（例如角色底层 + 独立技能/武器特效层）与工程文件保存；
  4. **帧质检自动化**：一键排查**跳变帧、循环接缝帧、重复冗余帧**，快速精简游戏贴图包体；并支持帧编辑“改一帧同步到全序列”。

---

## 2. 3 分钟 Gemini 游戏素材工作流（B 站 `BV1dRdzB5E87` · `浅墨千羽`）

- **核心思路**：利用 Gemini 强多模态一致性与图像编辑能力 3 分钟快速生成游戏角色/道具原图，再配合独立离线工具做**去水印、纯色去底、像素格还原（Pixelization）**与 RPG/引擎规范重排（如 3×3 / 4×4）。
- **本工作室落地强化**：将流程工程化为 `frameronin-antigravity/scripts/custom_image_router.py`（优先本机 Gemini Web `:8083`，不可用时按配置回退到用户自定义的 OpenAI / Gemini 兼容图像接口），并与 `perfect_pixel_refine.py` 及 `sprite-sheet-toolbox.html` 衔接成自动化处理链。

---

## 3. `theamusing/perfectPixel`（AI 伪像素清晰化算法）

- **开源地址**：`https://github.com/theamusing/perfectPixel`
- **解决痛点**：AI 生成的像素画在缩放或扩散过程中常出现非整数倍像素块、边缘模糊梯度、色彩杂波（color bleed / mixels）及网格轻微扭曲。
- **三步核心算法**（已在本技能 `scripts/perfect_pixel_refine.py` 轻量落地，纯 NumPy+PIL 零额外重依赖）：
  1. **FFT 频域网格周期识别**：将图像转灰度后做 2D 快速傅里叶变换（`fft2` + `fftshift`），在水平/垂直幅度谱中提取主周期峰值，自动推断底层像素格单元宽高 `(cell_w, cell_h)`；
  2. **Sobel 边缘梯度投影吸附**：沿 X/Y 轴统计 Sobel 梯度投影能量曲线，在 `[0, cell)` 相位空间内搜索使网格线落于像素真实边界总能量最大的偏移 `(ox, oy)`，彻底修正 AI 网格漂移；
  3. **格内聚类采样与最近邻还原**：对每个对齐网格单元按 `majority`（直方图/聚类主色，剥离边缘过渡杂色）、`center`（中心取点）或 `median`（中值）采样，先输出 1× 真像素小图再最近邻（`NEAREST`）按需求整数倍放大。

---

## 4. 本地精灵图处理工具箱（`assets/sprite-sheet-toolbox.html`）

已内置为单文件零依赖 HTML5 Canvas 工具 `assets/sprite-sheet-toolbox.html`，包含 4 大交互面板：
1. **Tab 1 — 边界微调**：按自定义行列透视原图网格（蓝虚线）与实际裁剪框（红/绿实线），支持鼠标拖拽或方向键/`WASD`（`Shift` 10px 步长）逐帧精调偏移，提供「贴近底边（推荐角色）」与「向中心（推荐特效）」两种自动对齐模式并导出裁剪后整图。
2. **Tab 2 — 全能编辑 & 合并**：支持常规单图按行列切割，或把 **11 帧长序列 + 5 帧补全序列** 直接合并成 16 帧（`4×4`）；交互支持任意帧水平翻转、A 覆盖 B、交换 AB 与目标行列重排下载。
3. **Tab 3 — `3×3` 转 `9×6` 战斗图缩放**：读取 3 张 `3×3` 姿态图按固定 9×6 动作状态矩阵（待机/施法/进攻/受击/胜利等）做 `imageSmoothingEnabled = false` 最近邻重排，直出单帧自定义宽高的 `9×6` 大图。
4. **Tab 4 — 自由抓帧时间轴**：加载辅助网格后按点击顺序自由抓取帧进下方可拖拽排序时间轴，任意删除重排并导出自定义行列精灵表。

---

## 5. `pixelfx-godot`（244 款像素特效 + 20× GPU 粒子系统）

- **参考项目**：开源 `pixelfx-godot`（支持自行拉取集成，不随本插件强制分发源码）。
- **核心设计哲学**：
  - **代码即泥土（Code-Drawn VFX）**：不依赖外部贴图，每个特效为单文件，写入 `color`（不透明/抖动/半透明）与 `light`（Additive 发光）双缓冲，支持 `palette_preset` 一键换色、`flip`、固定随机种子 `seed` 与像素级帧校验（`./pfx parity`）。
  - **演技与打击停顿（Acting & Hit-Stop）**：角色向 `PixelFxAct2D` / `PixelFxParticlesAct2D` 提供 `windup`、`hits[i].t`、`hits[i].freeze` 与 `recovery`，实现“前摇 → 挥出 → 命中顿帧震屏 → 收招”的完整打击感。
  - **两套 Godot 渲染方案参考**：
    - `godot/`（`PixelFx2D`）：支持 CPU 实时或 `BAKED` 预烘焙导出透明图集 + Aseprite JSON + Godot `SpriteFrames` `.res`；
    - `godot-particle/`（`PixelFxParticles2D`）：用 Godot 原生 `GPUParticles2D` + 色彩量化/发光 Shader + `AnimationPlayer` 重建全部效果，兼顾性能与实时变色/镜像编辑。

---

## 6. `godot-fun/gai`（Godot 原生 AI Agent 与资产工作流架构）

- **开源地址**：`https://github.com/godot-fun/gai`
- **对本工作流的启发借鉴**：
  1. **引擎内工具闭环（Model Loop）**：把“读写文件 / 执行 CLI / 搜索检索 / 资产核验”放进同一个循环，生成后立即渲染并在引擎内校验；
  2. **工作区安全快照（Workspace Checkpointing）**：每次由 AI 执行大范围文件修改、脚本覆盖或贴图批处理前自动留存还原点，出偏差一键回退，避免污染可用工程；
  3. **类型化可视化节点流（Typed Multi-Media Pipelines, `.workflow.json`）**：以严格区分音频/图像/视频/文本/文件夹的端口串联批处理节点（例：`Input Folder → Batch → Convert/Matte/Quantize → Normalize/Pack`），直接对应本工作室里「参考生图 → `perfect_pixel_refine.py` → 连通域切帧 → `Aseprite` 打包 → `manifest.json` 注册」的自动化资产流水线。
