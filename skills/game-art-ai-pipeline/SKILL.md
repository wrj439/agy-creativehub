---
name: game-art-ai-pipeline
description: 游戏美术 AI 工业化设计全链路技能（融合 Gemini/Sunburst 多模态锚点生图、FramePacker 半透明特效抠图与视频转序列帧、perfectPixel FFT+Sobel 真像素规整、精灵图交互切帧工具箱、pixelfx-godot 244 款 20× GPU 粒子像素特效与 godot-fun/gai 节点化工程闭环）。适用于从零规划独立游戏美术风格、制作角色立绘/逐帧精灵动画/半透明技能特效、清洗 AI 伪像素图并对接 Godot/桌宠引擎。
---

# 游戏美术 AI 工业化全链路指南（Game Art AI Pipeline）

沉淀自 B 站一线独立游戏工作流（`BV15JyWzXEpJ` FramePacker、`BV1dRdzB5E87` Gemini 素材管线）、`theamusing/perfectPixel`、`FrameRonin`、本地 `精灵图处理工具.html`、`pixelfx-godot`（244 款双缓冲特效与 20× GPU 粒子）与 `godot-fun/gai`（Godot AI 工作区闭环）。

---

## 一、六条核心铁律（先对齐标准再动手）

1. **单锚点锁身份（Single-Anchor Identity Lock）**：绝不用纯文字反复抽卡。先锁定 1 张经过审阅的角色标准图（立绘看 `neutral`、像素看全身标准站姿），后续换表情、换装、动作表必须把这张锚点图作为第一参考输入。
2. **角色与特效严格分层（Decouple Body & VFX）**：禁止让 AI 把火焰/光效直接画在角色脸上；角色本体保持干净，红光斩波/粒子火花用独立图层或 `pixelfx-godot` 程序特效叠加，避免遮脸与串帧。
3. **真像素规整消除 Mixels（Perfect-Pixel Quantization）**：扩散模型/Gemini 直出图存在抗锯齿糊边、亚像素抖动与大小不一的「伪像素（mixels）」。交付进引擎前，用 `scripts/perfect_pixel_refine.py` 做 **FFT 网格周期探测 + Sobel 边缘吸附 + 众数采样** 还原真像素。
4. **不透明主体与半透明特效分道抠图**：
   - 角色/道具/UI 等**不透明主体**：用四隅连通域去白底（`feather=0`），保护内部白背心/白泡沫/眼睛/咖啡杯不被全局色差误删；
   - 烟雾/火焰/魔法光效等**半透明特效**：走黑白双底差值抠图（FrameRonin `double-background.json`）或 FramePacker（`https://www.framepacker.cn`）去色溢保留 Alpha 渐变。
5. **慢节奏与 Keyframe Hold 适配**：挂机养成/RPG 游戏原帧率通常较慢（如待机约 `5 FPS`、循环动作 `10 FPS`）。`8 帧`（`4×2`）全身图清晰度最高，搭配 **`4.0~6.0 FPS` + 关键帧停顿（`hold_frames`）** 远比强行跑高频更自然。
6. **目视闭环验收（`Draft → Render → Look → Refine`）**：所有生成图、切帧与 GIF 必须用视觉检查（`read_file` 看拼图展板 + 逐帧唯一性校验），绝不盲信脚本「成功退出」。

---

## 二、六阶段工业化生产流水线

### Stage 1：视觉定调与单锚点立绘差分
- **立绘两段式黄金配方**（最稳零拼接线）：
  1. **Gemini 多模态先调大动作/表情差分**：锚定 `neutral` 整张重绘（禁用局部剪贴蒙版），保证头肩比例、服装褶皱与纯平底色一致；
  2. **本地 SDXL/Illustrious 低/高重绘锁画风**：当部分表情眼型或笔触跑偏时，用本地主模 + 风格 LoRA 定点拉齐画风与发色/服饰色阶。
- **透明静态道具/立绘/图标**：可调用 `frameronin-antigravity/scripts/custom_image_router.py --mode openai-images --transparent`（支持原生直出 RGBA 透明图的兼容接口）。
- **多级生图路由**：遵循 `1. 本机 Gemini Web (8083)` → `2. 自定义 OpenAI / Gemini 兼容接口`（通过环境变量 `CUSTOM_IMAGE_API_BASE` / `CUSTOM_IMAGE_API_KEY` 或 `~/.art-studio/frameronin.json` 配置）。

### Stage 2：角色动作生产双轨策略
| 轨道 | 适用场景 | 网格与生成规范 |
|---|---|---|
| **轨 A：Gemini 多模态网格直出** | 待机、看书、泡澡、睡觉、卧推、拍照、挥砍等 8~16 帧动作 | 全身动作优先 **`4×2`（8 帧）** 防切脚，半身/头肩可用 **`4×4`（16 帧）**；纯 `#FFFFFF` 底 + 四边充足留白 + 禁止网格线/编号；禁用简单拷贝两套图做假补间。 |
| **轨 B：AI 视频 + FramePacker 抽帧** | 复杂大幅度运镜、流体烟雾、写实转二次元 | 用参考图生成短动作视频 → 导入 `FramePacker`（`framepacker.cn`）提取序列帧 → 一键剔除**跳变帧 / 重复帧**、找**首尾循环帧**并结合多图层微调导出。 |

### Stage 3：AI 伪像素清洗与精准抠图
1. **伪像素清洗（`theamusing/perfectPixel` 算法）**：
   ```bash
   python scripts/perfect_pixel_refine.py --input raw_sprite.png --sample majority --remove-bg --tolerance 24 --colors 48 --scale 1 --out clean_pixel.png
   ```
   - 流程：灰度 2D FFT 频域探测实际像素格宽高 → Sobel 水平/垂直梯度投影把网格吸附到像素锐边 → 格内众数/中值聚类采样消除渐变与噪点 → 最近邻输出。
2. **内部白色像素保护**：对含白泡沫（浴缸）、白纸（翻书）、白背心、咖啡杯的角色帧，**严禁直接全局删白色**；必须从图像外边缘做 Flood-Fill（四隅种子）+ `1px` 封闭边界保护。
3. **半透明特效**：走黑白双底差值抠图（`matteDoubleBackground`）或 FramePacker 半透明通道提取，彻底杜绝黑/白杂边。

### Stage 4：精灵图切帧、锚点对齐与打包
- **浏览器端交互精修**：打开本地四合一工具 `assets/sprite-sheet-toolbox.html`（原 `精灵图处理工具.html`）：
  - **Tab 1 边界微调**：固定网格拆帧，支持鼠标拖拽与 `WASD`/方向键（`Shift` 大步）微调每帧脚底基线（角色选「贴近底边」，特效选「向中心」）；
  - **Tab 2 全能编辑 & 合并**：单图切割或 **`11帧 + 5帧` 拼接 16 帧**、单帧水平翻转、A 覆盖 B、交换 AB；
  - **Tab 3 `3×3` 战斗图转 `9×6` 布局**：将 3 张 `3×3` 图一键按 RPG Maker / 横版动作状态模板重排并最近邻缩放到目标单帧尺寸；
  - **Tab 4 自由抓帧时间轴**：点击原图按任意顺序抓取帧、拖拽时间轴排序并重新导出。
- **工程批量打包**：用脚本做 2D 连通域聚类防拳头/尾尖串帧 → 统一对齐画布（如 `128×128`）→ 调用真 `Aseprite`（`art_aseprite_build/export`）生成多图层 `.aseprite` 与零闪烁透明 `.gif`（`gif-factory` 250 色全局锁定）。

### Stage 5：程序化像素特效与 GPU 粒子（`pixelfx-godot` 参考方案）
若外部已安装 `pixelfx-godot` 等程序化特效库（双渲染实现：硬边/半透明 `color` 缓冲 + `light` Additive 发光缓冲，支持 `palette_preset` 实时换色与镜像）：
- **性能分级选型**：
  - **`PixelFxParticles2D`（`godot-particle/`, GPU 粒子+Canvas Shader）**：约 `0.4 ms/帧` 级别，远快于 CPU 实时绘制，且保留实时换色、镜像与动态响应；
  - **`BAKED` 模式 / `./pfx sheets --spriteframes`**：预烘焙为透明图集 + Aseprite 元数据 JSON（含 `fps`/`loop`/`pivot`/`act`）或 Godot `SpriteFrames`，适合固定表现的轻量 2D/桌宠复用；
  - **`LIVE` CPU 模式**：适合研发调试与逐帧比对参考。
- **打击感时序协议（`PixelFxAct2D.timing`）**：每个攻击特效自带 `windup`（前摇）、`hits: [{t, freeze}]`（命中顿帧时长）、`recovery`（后摇），角色动作严格按 `windup` 秒提前起手、命中时同步触发 `freeze` 顿帧。

### Stage 6：引擎接入与 AI 工作流闭环（借鉴 `godot-fun/gai`）
1. **资产清单契约化**：每个美术包随附结构化清单 JSON（如 `action_manifest.json` 明确 `frames`, `unique_frames`, `fps`, `frame_ms`, `hold_frames`, `engine_state`），使桌宠/Godot 前端实现热插拔切换而非写死帧号。
2. **Checkpoint 先于修改**：批量替换游戏资源、Shader 或打包 `.pck` 前必须保留回滚点/独立启动包（`--main-pack`）。
3. **可复用节点流与版本同步**：参考 `godot-fun/gai` 的类型化端口流水线（`输入目录 → 去背/像素规整 → 网格切分 → 清单生成 → 引擎验收`）以及 `pixelfx-godot` 的 `Draft → Render → Visual Check → Refine` 迭代闭环。

---

## 三、工具与通道速查表

| 资产类型 | 首选生成 | 清洗 / 编辑工具 | 目标交付格式 |
|---|---|---|---|
| **多表情角色立绘** | Gemini 多模态调表情 + 本地 SDXL 锁画风 | `PIL` 底色齐平 + `read_file` 逐格核验 | 统一构图 PNG + 情绪字典 JSON |
| **8/16 帧角色循环动作** | Gemini `4×2` / `4×4`（`custom_image_router.py`） | 连通域聚类切帧 + `perfect_pixel_refine.py` + `sprite-sheet-toolbox.html` | `.aseprite` + 慢速 `.gif` + 对齐透明 PNG |
| **复杂视频转 2D 动作** | AI 视频生成 | `FramePacker`（剔除跳变/重复帧 + 多图层） | 透明 PNG 序列 / SpriteSheet |
| **透明静态道具 / UI** | `openai-images`（支持 `--transparent` 的兼容端点） | `perfect_pixel_refine.py` + 9-slice / 减色 | 透明 RGBA PNG |
| **刀光 / 魔法 / 天气特效** | `pixelfx-godot`（244 现成或代码定制） / 黑白双底 | `./pfx sheets --spriteframes` 或 `GPUParticles2D` | `PixelFxParticles2D.tscn` / `.res` / 双底 PNG |

> 更多底层原理、参数与脚本拆解见 [references/pipeline-blueprints.md](references/pipeline-blueprints.md)。
