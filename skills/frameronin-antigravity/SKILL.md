---
name: frameronin-antigravity
description: 在 Google Antigravity 中使用 FrameRonin 创作像素游戏素材。适用于批量一图 Max、自由序列、八方向角色动作、特效、快速换皮与图片处理蓝图。
---

# FrameRonin for Google Antigravity

按任务检查 [Antigravity 运行环境](references/antigravity-runtime.md)，沿用用户指定的素材、模块和输出目标。

## 选择工作流程

先看 [核心模块选路](references/core-workflows.md)，只加载当前任务需要的参考。

- **一图 Max**：批量生成 PNG 用 [一图 Max 批量生成](references/one-image-max-batch.md)。单张交互、精细处理和 Godot 导出用 [一图 Max 网页流程](references/one-image-max.md)。
- **静态图**：按 [静态图选型](references/free-image-automation.md#静态图选型) 选择模型。
- **特效**：按 [特效](references/effects.md) 查找可直接下载的素材，或沿用模板参数生成并检查透明边缘。
- **已有参考图、自定义动作或循环**：读 [自由序列](references/generation.md#自由序列)。只用补边留出动作空间，导出时检查轮廓、帧序和循环接缝。
- **角色候选与四向或八向自定义动作**：读 [远程角色与动作](references/starter-remote.md)。需要从转身选方向时，再读 [转身与选帧](references/turnaround.md)，先确认当前会话能查看实际图片。
- **直接生成八方向走、跑、待机和攻击**：读 [默认八方向动作包](references/action-pack.md)，核对总用量、镜像方向和各格式导出。
- **保留已有动作并替换外观**：规则 PNG 网格和 GIF 用 [远程换皮](references/reskin-remote.md)。网页预设、不规则切帧和合并序列用 [网页换皮](references/reskin-web.md)。
- **图片节点、多图分支和批量处理**：读 [完整蓝图](references/workflow-automation.md)。包含 API 生图节点时，再读 [蓝图 API 生图](references/workflow-api-image.md)。其他入口见 [模块索引](references/modules.md)。

## 原尺寸、费用与凭证

- 输入序列按原像素尺寸处理，可去背、切帧或移动排布。放不下就分页或报错。AA 只用于生成结果。换皮须检查每帧的完整画布，宽和高都须 ≤64 像素。超限时报告尺寸，等待符合条件的原尺寸素材。
- 普通自由序列沿用用户指定的线路。未指定时按 Optus 付费模式核算，并在提交前说明。按 [生成与任务](references/generation.md) 核对项数、当前消耗和总费用，在已授权预算内提交。超时或下载失败时，用已有任务 ID 查询或恢复。提交状态未知且没有任务 ID 时保留运行记录，说明不确定状态，停止自动重提。
- 官网默认 `https://frameronin.com`，远程 API 默认 `https://api.geminironin.com`。沿用用户明确指定的部署。由用户通过 FrameRonin 专用本地配置或网页设置填写代充 API Key。按 [安全与异常](references/safety.md) 处理凭证、文件和工具权限。

使用 Antigravity 当前支持的媒体或文件预览交付结果。核对实际文件、尺寸、透明度和帧数，说明成果路径与已完成的检查。

## 自有生图路由（优先本机 Gemini Web → 自定义兼容端点）

未调用官方 `FRAMERONIN_API_KEY` 时，统一通过 `scripts/custom_image_router.py` 按以下优先级调用用户自备生图模型：

1. **优先（本机 Gemini 网页端）**：`http://127.0.0.1:8083`（`gemini-image` / `art_gemini_image`，密钥从环境变量 `GEMINI_WEB_API_KEY`、`KERNEL_API_KEY` 或 `~/.art-studio/gemini-web/kernel.env` 读取）。
2. **回退（用户自定义兼容端点）**：
   - `custom-gemini`：POST `<CUSTOM_IMAGE_API_BASE>/v1beta/models/<gemini_model>:generateContent`（`response_modalities: ["IMAGE", "TEXT"]`，支持多图 `inline_data` 参考）。
   - `openai-images`：POST `<CUSTOM_IMAGE_API_BASE>/v1/images/generations`（适合支持透明背景 PNG 的生图接口）。
   - `custom-chat`：POST `<CUSTOM_CHAT_API_BASE>/v1/chat/completions`（OpenAI Chat Completions 兼容端点）。
   - 凭证读取 `~/.art-studio/frameronin.json` 或环境变量 `CUSTOM_IMAGE_API_KEY` / `CUSTOM_IMAGE_API_BASE` / `CUSTOM_CHAT_API_BASE` / `CUSTOM_CHAT_API_KEY`，严禁硬编码密钥或私人域名进脚本或文档。

常用命令：

```sh
python scripts/custom_image_router.py --check
python scripts/custom_image_router.py --mode auto --prompt "..." --ref anchor.jpg --out out.png
python scripts/custom_image_router.py --mode openai-images --transparent --prompt "..." --out prop.png
```
