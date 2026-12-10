# Antigravity 快速换皮

将用户自己的 PNG 网格序列或 GIF 换成新的角色外观，沿用网页快速换皮的鉴权、生成、去背和还原服务。Antigravity 执行脚本，用户只需提供素材、描述外观，按需提供正面、背面、侧面参考图。不要要求新手输入命令或编写 JSON。API 配置沿用 [配置窗口](starter-remote.md)，不用重新填写已经保存的 Key。

此流程使用独立换皮服务，没有 Sol / Terra 等线路参数。自由序列的默认 Optus 规则不适用。固定预设模板、多张序列合并、自动识别不规则帧和镜像去重读 [网页换皮](reskin-web.md)；不要用错误行列强行切图。两种方式都执行下面的 64×64 硬限制。

## 准备素材与预览（无网络、无扣费）

先明确原动作文件与目标外观。已有对话中的角色或动作结果可直接引用；例如用户说“把刚才的魔法师换成红袍”，沿用已选角色和实际输出序列。PNG 要知道准确行列；可读取原任务的 `run.json.layout`，不能用请求帧数代替实际帧数。GIF 自动读取实际帧数与逐帧时长。换皮提示词描述发型、服装、颜色、装备等外观，不擅自改变动作。

由 Antigravity 创建请求 JSON，文件路径相对该 JSON 所在目录解析，也支持绝对路径：

```json
{
  "sequence": "source.png",
  "prompt": "像素魔法师，红色长袍、金色镶边，保留帽子和法杖，保持原动作和朝向",
  "columns": 6,
  "rows": 10,
  "frames": 57,
  "fps": 24,
  "front": "new-character.png",
  "drawCount": 1,
  "maxPages": 1,
  "backgroundColor": "white",
  "removeBackground": true,
  "noHeldItems": false
}
```

- PNG 的 `columns`、`rows` 必填，`frames` 默认全部格子，最多 192 帧。少于格子数时，尾部格子必须全透明，不丢弃可见动作。按从左到右、从上到下顺序播放。
- GIF 不填写 `rows` 和 `frames`，可选 `columns`（默认最多 8 列），保留输入 GIF 时长。PNG 默认 12 FPS，可指定 1～60。
- `front`、`back`、`side` 均可选，也可仅用提示词；参考图本地压缩为不超过 300 KB 的 PNG。
- `effect` 可选，作为最终叠加特效图，必须与准备后的序列尺寸相同。
- `noHeldItems: true` 明确要求不生成手持物；默认 false，以免无意去掉法杖或武器。
- `backgroundColor` 支持 white、green、blue、purple、red、yellow、cyan、magenta。`removeBackground` 默认 true，用户要求纯色背景时设为 false。
- 默认生成 1 份，`drawCount` 最多 20；`maxPages` 默认 1、最多 8，是每份结果允许使用的图集页数。装不下时服务端会报错，不能自动增页、重试扣费。
- **单帧完整画布的宽和高都须 ≤64 像素。** PNG 与 GIF 均按原像素尺寸检查。超限时停止准备与提交，报告实际尺寸，等待符合限制的原尺寸素材。旧版本已准备的任务在提交前重新解码真实图片检查。此限制适用于动作帧的完整网格单元。

```text
python scripts/frameronin.py reskin-prepare --request reskin.json --out reskin-001
```

读取返回摘要，向用户说明 `warnings` 中的尺寸提醒（如有），展示 `reskin-001/preview.png`，检查每格角色的头、脚、武器与动作顺序。原样序列保存在 `source.png`，提交内容保存在不含 Key 的 `request.json`。修改参数后用新目录重新准备，不手改准备好的请求绕过校验。已有明确输入无需反复确认；只有行列或素材不清楚才询问用户。

## 费用与提交

当前网页估算为每张图集每份 1200 积分，所以脚本显示 `1200 × maxPages × drawCount` 的预估额度。这不是接口报价、实际账单，也不是服务端强制的金额上限；接口没有公开报价或 expected-cost 条件。验证还可能消耗 1 积分。告知用户具体份数、图集页数及此限制，沿用其已明确授权；若用户要求严格金额封顶而当前价格无法核实，停在已完成的预览，不承诺硬性预算保障。不能把换皮算成自由序列活动免费。

获得相应费用授权后才执行：

```text
python scripts/frameronin.py reskin --run reskin-001 --confirm-charge --allow-verification-credit
python scripts/frameronin.py status --run reskin-001
```

提交走 `POST /api/simple-one-click`，查询走 `POST /api/simple-one-click/result`。每次提交前持久化不确定状态，取回任务 ID 后立即保存。相同目录禁止二次提交；网络中断且没有 ID 时不可盲目重试。查询间隔至少 10 秒，继续查询原 ID，不自动新增生成。服务端结果目前在创建任务约 1 小时后过期，应及时查询保存；404/410 时保留本地结果，不自动花钱重做。

## 取回与继续处理

支持多份结果逐份保存；部分失败时仍交付已经成功的份数。`status` 按任务类型自动选择接口。

每份结果在 `draw-01` 等目录中包含：

- `sequence.png`：服务端返回并还原到输入布局的序列图。
- `animation.gif`：按输入帧序和时长生成的循环预览。
- `frame-001.png` 等：逐帧 PNG，保留全部原始帧位。
- `animation.json`：布局和每帧时长，便于继续处理或导入游戏。

结果尺寸必须与输入一致；不一致时保留服务端图片并报告，不能拉伸后冒充正确结果。GIF 受格式限制，时长以 10 ms 为单位，相同帧可能合并，精确帧数以 PNG 和 JSON 为准。保存成功的结果可在服务端过期后本地继续读取。

展示序列图和 GIF，多份时标注编号，让用户选中后再继续；不要替用户挑选或自动扩展抽取次数。用户要求抠图、放大、减色时，复用 `process` 并输出新目录；若需精确保留时长与帧位，保留本次 PNG 帧和 `animation.json`，不要用合并帧的 GIF 反推原布局。说明实际保存路径；接口没有账单时只报告预估，不能声称扣费数已核实。
