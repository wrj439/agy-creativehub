---
name: art-studio-media-flow-comfy
description: >-
  Use within agy-art-studio when generating images/music/videos/Canvas/TTS via Gemini Web or Google Flow (Veo Lite/Fast/Quality + Flow Music), managing Flow storyboard queues and credit ledgers, or running local ComfyUI workflows (SDXL, Flux, Anime/Illustration).
---

# Gemini Web · Google Flow · ComfyUI 联合调度

- **Gemini Web（`art_gemini_*`）**：先调 `art_gemini_probe` 检查 `:8083` 内核与认证状态；`art_gemini_image` 支持 `referenceImages` 多模态改图与 2K `upscale`；`art_gemini_video` 走异步 `/v1/videos`（支持 `firstFrame` 与 `extendFromVideoId` +7s 续写）或官方 API；`art_gemini_music` / `art_gemini_canvas` / `art_gemini_tts` 统一落盘 `~/Pictures/art-studio/gemini`。
- **Google Flow（`art_flow_*`）**：`art_flow_probe` 查渠道与余额；`art_flow_route` 按 `video_draft`（`veo-lite`）、`video_clip`（`veo-fast`）、`video_hero`（`veo-quality`）、`music`（`flow-music`）分配；无反代时 `art_flow_video` / `art_flow_music` 返回结构化计划交给 `browser` 子代理，或用 `art_flow_queue` 与 `art_flow_launch_browser` 管理队列与独立浏览器窗口。
- **ComfyUI（`art_comfyui_*`）**：先用 `art_comfyui_reference` 查本地底模与技能配方，再用 `art_comfyui_workflows` + `art_comfyui_queue` 跑图落盘 `~/Pictures/art-studio/comfyui`。

## 黄金串联：搜图提特征 → Gemini 底稿 → ComfyUI 改画风（含角色蒙版保护）

针对特定角色或带复杂互动、道具、文字场景的插画，按以下 4 步执行：

1. **搜图/反查提特征**：需要角色参考或以图搜源时，优先调用 `art_image_search`（支持 `mode="anime"` / `mode="photo"` / `mode="reverse"`；保留 `art_image_hunt`、`art_anime_search`、`art_photo_search` 兼容）获取参考图，逐条提取配色、服饰配件、造型与特征约束。
2. **Gemini 出语义构图底稿**：用 `art_gemini_image`（或 `frameronin-antigravity/scripts/custom_image_router.py`）携带参考图，利用多模态语义理解一次完成复杂动作、互动、文字、道具与完整场景构图（落盘 `~/Pictures/art-studio/gemini`）。
3. **ComfyUI 改画风**：把 Gemini 底稿送入 ComfyUI 跑**全图低重绘 `img2img`**（`denoise 0.32–0.45`，必要时配 Tile / Depth ControlNet 锁结构，配合自选 SDXL / Flux / 二次元动漫 Checkpoint 与 LoRA；落盘 `~/Pictures/art-studio/comfyui`）。
4. **周边受损自动切「角色主体蒙版」**：目视对比全图重绘结果，**若背景文字、手持道具或角色周边物体被重绘弄坏/糊掉**，立即停止覆盖整图，改为**只框选角色主体的蒙版局部重绘（`SetLatentNoiseMask` / Inpaint ControlNet + 轮廓柔和羽化）**——仅转化角色本体画风，保留底稿的场景与周边细节。
