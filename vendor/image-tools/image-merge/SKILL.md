---
name: image-merge
description: 搜图整合，两个入口——二次元/插画用 anime_search（中文角色名自动反查 booru 规范 tag），普通图/素材/图标用 photo_search。支持命令行 node scripts/merge.mjs anime|photo|sources。
---

# 搜图（整合版）

两个实现合成两个入口，按题材选择：

| 需求 | 入口 | 底层链 |
|---|---|---|
| 二次元角色 / 插画 / 立绘 | `anime_search` | imgsearch 的 booru 链（tag 反查 + 单人排序）+ pixiv/wallhaven/safebooru |
| 照片 / 背景 / 素材 / 图标 / 设计灵感 | `photo_search` | dsh-image-hunt 的网页与图库源 |

---

## anime_search —— 二次元 / 插画

关键词 → booru tag 反查 → booru / 插画站点合并扫盘、按内容指纹去重。

- 中文关键词会经 `zh-alias.json` 与内置角色 CSV（`e621_character.csv` / `danbooru_character.csv`）映射为英文规范 tag；未收录角色可直接传英文或罗马字（如 `hatsune_miku` / `misaka_mikoto` / `ganyu_(genshin_impact)`），或用 `tags` 参数直接指定 tag。

参数：
- `count` 1–40，默认 8。
- `engine`：`anime`(默认，booru 四站 + 三图库) / `moe`(含 safebooru) / `booru`(仅 booru 站) / `furry`(e621 + 三图库)。
- `sources`：精确列源，覆盖 engine。可选 `e621 konachan yande danbooru pixiv wallhaven safebooru`。
- `rating`：`s`(默认 safe) / `q` / `e`(explicit) / `any`。
- `noAI`：尽量过滤 AI 图（仅支持该参数的源生效）。
- `minPixels`：长边像素下限。
- `out`：默认保存至 `~/Pictures/art-studio/char_ref/<关键词>/`。临时试搜建议显式指定 `--out`。

落盘：`<out>/` 下按源分子目录，同目录 `tags.json` 记录 tag 频率，`meta.json` 记录来源与去重信息。

## photo_search —— 照片 / 素材 / 图标

- `engine` 预设：
  - `auto`(默认) = 百度 + 360 + Bing
  - `intl` = DuckDuckGo + Yandex + Bing 国际
  - `cc` = Openverse + Wikimedia（可商用开源素材）
  - `both` = 百度 + Bing
  - `icons` = Iconify（矢量图标，支持 `collection` 与 `color`）
- `minPixels` 默认 `640`（`icons` SVG 不受此限）。

## 代理与配置

- 如需代理，通过环境变量 `IMAGE_MERGE_PROXY` / `IMAGE_HUNT_PROXY` / `HTTPS_PROXY` 或 `~/.art-studio/secrets/booru.json` 配置；传入 `--no-proxy` 可强制直连。

## 命令行

```bash
node vendor/image-tools/image-merge/scripts/merge.mjs anime "hatsune_miku" --n 6 --rating s
node vendor/image-tools/image-merge/scripts/merge.mjs anime "甘雨" --n 4 --out ./tmp/g --min-pixels 1200
node vendor/image-tools/image-merge/scripts/merge.mjs photo "赛博朋克 城市 夜景 高清" --n 8 --engine auto
node vendor/image-tools/image-merge/scripts/merge.mjs photo "github logo" --engine icons --collection simple-icons --color '#181717'
node vendor/image-tools/image-merge/scripts/merge.mjs sources
```

stdout 只输出 JSON，进度日志输出到 stderr。退出码：`0` 有图 / `2` 无图但含诊断原因 / `1` 参数错误。
