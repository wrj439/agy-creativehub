# 默认八方向角色动作包

用户可以直接说「做一个红袍魔法师，给我八方向走、跑、待机和攻击」。有描述或参考图就沿用。只给了动作目标时，自行补一个适合的角色描述。用户只要部分动作时按其范围执行。用户明确选了其他角色编号、线路、四方向、转身选帧或八向分别生成时沿用其选择；后三种方向方案使用 [自定义角色流程](starter-remote.md)。

## 先定任务范围和费用

1. 使用 [远程角色与动作](starter-remote.md) 的配置和 `starter` 命令。确认能看图并能执行 Python/Pillow。整个默认包使用一次新手模式 1、一次完美八方向任务（服务按角色大小可能执行一次或两次底层生图）、每个动作五次自由序列。全套是 20 次自由序列，另有角色和方向费用，镜像与导出为本地处理。
2. 先生成计划。默认 Optus 付费，`--quote` 只读取自由序列当前 offer。走、跑、待机默认 36 帧，攻击 24 帧。按已核实的报价版本读取 `regularActionUses`；新手和方向没有可用的接口报价或服务端金额上限，另按远程角色参考处理。先把总范围、已核实费用、未知项和可能的一次 Key 验证积分讲清楚。已有授权且覆盖当前范围即可继续；有缺口时一次确认缺失的费用授权。免费活动当前可用时仍逐次检查资格，用户只接受免费时每次用 `--max-uses 0`。

```sh
python scripts/frameronin.py action-pack-plan --quote --out outputs/action-plan
```

只做部分动作时追加 `--action walk`、`--action run`、`--action idle` 或 `--action attack`。指定其他线路时传 `--line`，需要覆盖付费模式时传 `--paid-mode` 或 `--no-paid-mode`。如需自定义动作提示，可在提交任何动作前编辑相应请求文件的 `prompt`，保留所选参考朝向、画布和背景规则。

## 选角、方向和去背

1. 调用一次 `starter`。检查编号预览，默认用 **3 号**（用实际编号）。没有 3 号时在有效候选中取编号最接近 3 的一项，同距取较小编号，并说明实际选择。已有明确选角就直接沿用。展示所用角色和方向检查结果，已有费用授权时继续。
2. 提交一次 `directions --count 8` 并用 `status` 等待原任务完成。使用脚本保留服务器透明结果，纯色背景图在本地去掉与画布边缘相连的白底。五张输入分别为正面 `front`、背面 `back`、左 `left`、左下 `frontLeft`、左上 `backLeft`。核对朝向、角色一致、轮廓和抠图是否完整，异常时保留原图和当前成果，避免用错误参考继续消耗。

```sh
python scripts/frameronin.py select --run outputs/characters-001 --number 3
python scripts/frameronin.py directions --character-run outputs/characters-001 --count 8 --out outputs/directions-001 --confirm-charge
python scripts/frameronin.py status --run outputs/directions-001
python scripts/frameronin.py action-pack-directions --run outputs/directions-001 --out outputs/clean-directions
```

## 逐方向提交和交付

1. 遍历 `action-pack-plan` 返回的 `jobs`。每项用对应的 `direction`、`request` 和 `out`。请求和输出路径相对计划目录。示例为默认 Optus 的走路正面，使用当前已授权的单任务上限：

```sh
python scripts/frameronin.py sequence --character-run outputs/characters-001 --directions-run outputs/clean-directions --direction front --request outputs/action-plan/walk.json --out outputs/action-plan/jobs/walk/front --max-uses 6 --allow-verification-credit
python scripts/frameronin.py status --run outputs/action-plan/jobs/walk/front
```

2. 一次只运行一个生成任务。提交前按 [自由序列](generation.md#自由序列) 核对参考留边，每次从整组剩余额度扣算该任务上限，脚本会再次检查当前 offer。只有费用授权包含可能的一次验证积分时才使用示例中的验证开关。原任务完成并取回成果后继续下一项。断线或超时先查现有目录和任务，已有提交记录就恢复原任务；保留失败记录和已下载素材。
3. 完成五向后按帧水平翻转左→右、左下→右下、左上→右上，正面和背面直接使用。镜像会翻转左右手和单侧配件；用户明确要求各方向保持同一物理持手或非对称细节时，使用自定义八向逐方向生成。

```sh
python scripts/frameronin.py action-pack-export --plan outputs/action-plan --directions-run outputs/clean-directions --out outputs/character-actions
```

导出每个动作的八向透明 PNG 序列图、逐帧 PNG、GIF 和 `animation.json`，以及全局 `manifest.json`。脚本保留同向源和镜像的画布、帧序和播放时长；攻击 GIF 播放一次，其余循环。原始任务文件留在计划目录。按 [成品验收与导出](generation.md#成品验收与导出) 检查每个动作的轮廓和播放接点，确认跑和走有区别、待机稳定、攻击过程完整、镜像后朝向正确。需要修剪时保留原导出，保持对应镜像方向的帧范围和时序一致，同步更新 `animation.json` 和 `manifest.json`。交付实际可访问的文件，说明哪些方向使用了镜像。
