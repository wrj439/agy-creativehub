---
name: image-search
description: 聚合搜图（文字搜图 + 以图搜图 + 角色 tag 查询）。找参考图、查画师出处、按角色名（中文/罗马字）找图并统计外形 tag 时使用。默认保存到 ~/Pictures/art-studio/char_ref/<角色>/。
---

# image-search：聚合搜图与特征检索

脚本约定：`stdout` 仅输出 JSON，`stderr` 输出进度日志。
可选代理与 Booru 凭据位于 `~/.art-studio/secrets/booru.json`（或通过环境变量 `BOORU_SECRETS` / `HTTPS_PROXY` 指定）。

## 一、常用命令行用法

```bash
cd vendor/image-tools/image-search/scripts

# 二次元 / 插画搜图
node imgsearch.mjs text "hatsune_miku" --engine anime --n 6
node imgsearch.mjs text "witch glasses" --engine acg --n 6
node imgsearch.mjs text "御坂美琴" --engine auto --n 6

# 普通摄影 / 设计搜图
node imgsearch.mjs text "tokyo tower night photography" --engine general --n 6

# 以图搜图（查出处）
node imgsearch.mjs reverse "./sample.jpg" --engines e621,saucenao
node imgsearch.mjs reverse "https://example.com/image.jpg" --engines s

# 仅查本地 CSV 角色 tag
node imgsearch.mjs tags "甘雨"

# 列出可用源与就绪状态
node imgsearch.mjs sources
node imgsearch.mjs sources --probe
```

### `text` 参数说明

| 参数 | 默认值 | 作用 |
|---|---|---|
| `--n <1..40>` | `6` | 下载目标张数 |
| `--engine <名>` | `auto` | 预设或单源（`auto`/`booru`/`web`/`anime`/`general`/`all` 等） |
| `--sources a,b` | — | 显式指定源列表（覆盖 `--engine`） |
| `--out <目录>` | `~/Pictures/art-studio/char_ref/<slug>` | 输出目录 |
| `--min-pixels <n>` | `0` | 长边最小像素阈值 |
| `--q-web "<文本>"` | 同关键词 | 仅网页源使用的检索文本 |
| `--tags "tag1 tag2"` | — | 跳过反查，直接查询指定 booru tag |
| `--no-web` | 关 | 仅保留 booru 源 |
| `--rating s\|q\|e\|any` | `s` | 分级过滤 |
| `--noai` | — | 仅支持过滤 AI 图的参数转发给 dsh-image-hunt 源 |

## 二、角色 tag 反查链路

1. `tags/zh-alias.json`：中文角色名、作品系列、通用英文术语与噪音过滤词映射。
2. `tags/danbooru_character.csv` & `tags/e621_character.csv`：本地规范角色标签表。
