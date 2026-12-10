---
name: gif-factory
description: 整合自开源项目 gif-factory（内置核心于插件 vendor/gif-factory）。用于制作透明循环 GIF 表情包、宠物/像素动作动图、高清关键帧表情与 GIF 技术/视觉质检。
---

# GIF 工厂（`gif-factory` 集成技能）

内置核心目录：`vendor/gif-factory`（亦可通过设置覆盖为外部源码目录）

## 1. 创作中心 MCP 工具
- `art_gif_factory_status`：检测本地 `gif-factory` 源码路径、Python/Pillow 环境及 `styles/catalog.json` 就绪状态。
- `art_gif_factory_templates`：列出 12 种内置风格模板（`pixel-light`、`pixel-actions`、`illustrated-actions`、`photo-pets` 等）、16 种参数化轻动效曲线与 15 种像素情绪徽章。
- `art_gif_factory_render`：
  - `mode: "pack"`：基于单张透明/白底角色图或 4×4 图集，套用轻动效曲线（`nod`/`jump`/`sway`/`peek`/`dance` 等）与徽章特效（`spark`/`heart`/`bolt` 等），以全局锁定 250 色调色板导出零闪烁透明 GIF（支持 `pixel` 320×320 与 `hd` 512×512），并自动运行 `review_gif.py` 审计。
  - `mode: "pixel_actions"` / `"keyframes"`：直接运行原生 `export_pixel_actions.py` 或 `export_keyframes.py` 处理标准 `manifest.json`。
  - `mode: "review"`：运行 `review_gif.py extract` 生成 `audit.json`、`frames.png` 逐帧展开图与 `index.html` 浏览器逐帧核验页。

## 2. 核心工程规范（必守）
1. **全局共享调色板锁定**：所有帧先拼合 `palette_sheet` 做一次 `quantize(colors=250)`，再逐帧无抖动量化（`Dither.NONE`）+ `transparency=255, disposal=2, loop=0`，彻底杜绝透明 GIF 闪烁。
2. **禁止逐帧质心居中**：连续动作必须用**全帧联合边界框 (`union bbox`) + 列固定偏移 (`column_offsets`)** 底端对齐，防止角色重心乱跳。
3. **双重审计**：落盘后通过 `review_gif.py extract` 验证 `loop == 0`、`alpha == {0, 255}`、安全边距不触边、相邻帧（含首尾接缝）像素差分非空。
