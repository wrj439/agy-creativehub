# 多向转身 → Antigravity 视觉选帧 → 分方向走路

用户选好角色及大小后，可用这条方式代替完美八方向。方向数量沿用用户已选择的 4 或 8；用户明确说“找八个朝向分别走路”即为八方向，不重复询问。不要再调用完美八方向服务。配置、线路和费用仍遵循 [远程角色与动作](starter-remote.md)。

## 1. 用自由序列多向预设生成转身

将请求保存为 `turn.json`，默认使用「自转多向」（界面也可能显示「自转多向（八方向）」）。用户指定「迈步转身（八方向）」时使用对应预设。

```json
{
  "preset": "##自转多项8",
  "prompt": "原地完整转身一圈，保持镜头、角色中心和尺寸稳定，完整展示各个朝向，不出画",
  "line": "optus",
  "paidMode": true,
  "backgroundColor": "white"
}
```

```sh
python scripts/frameronin.py turnaround --character-run outputs/characters-001 --count 8 --request turn.json --out outputs/turn-001 --max-uses 9 --allow-verification-credit
python scripts/frameronin.py status --run outputs/turn-001
```

`--count` 来自用户选择。默认转身和后续走路均使用 **Optus 付费模式**，提交前必须提醒客户会消耗额度。`--max-uses` 是示例，必须替换成用户已授权的当前报价范围；默认线路不代表已获得扣费授权，也不套用免费活动。费用计划包括 1 个转身任务及后续 4/8 个走路任务。客户已指定其他线路时沿用其选择。转身完成之前只查询同一任务，不重复提交。

这个命令是允许从原角色开始的前置流程，只接受两个八方向转身预设，无尾帧，使用 1:1 画布。普通动作 `sequence` 仍必须有完整方向素材，不能借此跳过方向准备。

## 2. Antigravity 自己查看实际帧并识别朝向

```sh
python scripts/frameronin.py turnaround-preview --run outputs/turn-001 --out outputs/turn-preview-001
```

本地命令按下载结果的实际 `layout` 切出全部帧，保存原尺寸 `frame-NNN.png`，每页最多 24 帧生成带一基帧号的 `preview-NN.png`。这些预览只用于观察，后续选帧使用未经缩放的原帧。PNG 序列优先，不用 GIF 二次压缩后的图替换它。可能存在重复停顿帧或不均匀转速，不能按总帧数等分八段，更不能假定第 1 帧就是正面。

**Antigravity 必须用当前可用的图片查看能力实际查看全部预览页**，对候选不明确时打开对应原尺寸帧继续检查；不能仅靠代码读取尺寸、颜色或帧号宣称已识别方向。由 Antigravity 选择，不让用户填八个帧号。

按屏幕方向识别：

| 方向键 | 视觉依据 |
|---|---|
| `front` | 身体整体朝向观察者，前胸与正脸可辨 |
| `back` | 身体背向观察者，后脑及背部可辨 |
| `left` / `right` | 身体、面部及脚尖整体朝屏幕左 / 右侧 |
| `frontLeft` / `frontRight` | 前侧斜向，身体同时露出前部和相应侧面 |
| `backLeft` / `backRight` | 后侧斜向，身体同时露出背部和相应侧面 |

四方向只选前四项，八方向全部选齐。优先挑完整、清晰、不贴边、肢体无明显变形且尺寸一致的帧；不能只看头的朝向。相邻候选角度相似时选择更接近目标的那张。缺少某个方向、角色严重变形或当前环境不能查看图片时，说明具体缺口并保留成果，不伪造标签、不复制/镜像凑齐、不擅自补做收费任务。

## 3. 保存有视觉依据的帧号映射

Antigravity 创建 `picks.json`，顶层键必须恰好对应全部所选方向。每项格式为 `{"frame": 实际观察到的一基帧号, "reason": "简短描述实际可见的朝向依据"}`。不要照抄示例序号或使用模板理由冒充观察。

```sh
python scripts/frameronin.py turnaround-select --preview-run outputs/turn-preview-001 --selection picks.json --out outputs/directions-001
```

这个本地命令不生成也不收费：校验数量、索引范围、帧号不重复、像素不完全相同、源文件未变化，然后原尺寸导出各方向 PNG 和带标签的 `directions.png` 预览。`run.json` 记录来源任务、每个方向帧号和观察理由。脚本只检查选帧数据的完整性，视觉朝向是否正确由 Antigravity 看图判断；通过脚本校验不等于通过视觉检查。

展示最终方向预览并核对。用户已授权后续走路时继续，不让用户再替 Antigravity 挑帧或重复确认同一项授权。

## 4. 各方向分别生成走路

以对应方向 PNG 为首帧，使用「双足行走」及“保持参考图朝向、原地循环走路、不转身”的动作描述；用户指定其他步态时沿用。按 [逐方向动作命令](starter-remote.md) 依次提交全部 4/8 个方向，每个任务独立输出目录、保留 1:1 画布，等待当前任务结束后提交下一个。不要再使用转身预设生成走路。

成功后按方向展示序列图、GIF 和文件链接；未完成全部方向时明确列出已完成与失败项，不把转身动画本身作为八方向走路交付。
