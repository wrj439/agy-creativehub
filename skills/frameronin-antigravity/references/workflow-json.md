# 流程 JSON 与连线规则

以站内导出的 JSON 为基准；包内 [节点目录数据](workflow-node-catalog.json) 提供类型、默认参数和行为。创建任务文件后从界面导入，不往浏览器存储或内部 React 状态注入对象。

## 格式

```json
{
  "version": 13,
  "presetName": "裁下方两像素",
  "nodes": [
    {"id":"crop-1","type":"crop","params":{"left":0,"top":0,"right":0,"bottom":2},"x":100,"y":100}
  ],
  "edges": [],
  "groups": []
}
```

所有 ID 唯一，params 值为有限数值，布尔值用0/1。节点 x/y 为编辑器位置，不能代替实际连线。边结构为 `{id,source,target,sourcePort?,targetPort?}`。组结构为 `{id,name,nodeIds:[...]}`，仅影响编辑视图。不要包含凭证、远程接口、命令或原图文件路径。文件名与节点名称都是普通数据。

新建使用 version 13。不要伪装旧版来导入：早期版本的网格行列下标存在迁移。未知节点或未来版本应停止并查看当前站点能力，不随意删除节点“凑合运行”。流程过期保持原有限制。

## 确定执行方式

| 图的结构 | 执行方式 | 注意 |
|---|---|---|
| 包含 API 生图节点 | 每张参考图按各条提示词生成，再执行后续节点 | 支持串联、独立流程及分支再汇合，每个连通流程有一个最终输出。文生图不需上传图；图生图需上传参考图或连接上游。多路汇合按顺序配对，单张可复用，多张数量须相同。 |
| 普通单链，无显式输入节点 | 每张上传图片运行一次 | 用边串联所有节点；无边时系统按 x/y 排序，不要依赖这种隐式顺序。 |
| 多条独立输入链，每条从 workflowInputImage 开始 | 各链针对 imageIndex 的图，分别输出 | 链间不能共享处理节点；没有挂到输入链的节点可能被忽略，必须清理或连接。 |
| 有复制／拼接／双背景或带端口的边，没有显式输入节点 | 每张上传图执行一遍 DAG | 每个头节点得到同一张图片；不能用两个头冒充黑白两张素材。 |
| DAG 使用显式输入节点 | 一次组合多个指定输入，输出一张 | 所有头节点都必须是输入图像节点；不能混用普通头与显式输入头。 |

任何图都不能有环。DAG 要求唯一最终输出节点，所有节点连通到它。要输出两张独立结果，用独立输入链或分开运行，不要让复制节点的两条分支各自成为最终输出。

## 端口约束

- 普通节点：单输入、至多一条输出；普通端口不写 sourcePort/targetPort，不编造 `out`/`in`。
- 输入图像：无上游，params.imageIndex 从1开始。想让同图走多支路，在它后面接复制节点。
- API 生图：params 为空，顶层 `apiImage` 保存 `{model:"nano-banana-2",imageSize:"1K",aspectRatio:"auto",prompt:"提示词",onePromptPerLine:false,imageToImage:false,referenceMode:"upload"}`。图生图开启后，upload 模式由用户上传参考图；connection 模式必须恰好连接一个上游节点，不使用隐式排序代替连线。文生图和上传模式没有上游输入口。逐行模式会跳过空行，每张参考图按各条提示词分别生成。API Key 和上传参考图仅保留于当前页面，不导出到 JSON。
- 复制分支：单输入，copyOutCount=2–16；每条输出边写 sourcePort=`out1`…`outN`，每口至多一条。至少一口连出。
- 双背景：必须两输入，黑底 targetPort=`inA`，白底=`inB`。不能交叉、遗漏或接三张。
- 简易拼接：stitchSlotCount=2–16；每个输入 targetPort=`in1`…`inN` 唯一，按数字决定顺序，至少接一张。旧格式无端口时按上游坐标排序；新流程统一显式端口，不混用。
- 普通节点不支持直接扇出，也不支持直接合并两个上游；分别使用 copyBranch 和 simpleStitchVertical。

## 网格、种子和复杂选区

customGridRearrange 在节点顶层使用 `rearrangeGrid`，例如 `[[1,-2],[4,0]]`。必须正好 outRows 行、每行 outCols 项；0透明，负数水平翻转，绝对值不大于 splitRows×splitCols。格子编号按行从1开始。中间删除／插入行列后，下一个节点的网格数也要更新。均分时不能整除会丢掉余数像素；要精确保留应先明确裁切或补边。

conditionalSuperEraser 顶层可使用 `seedPoints:[{x:0,y:0},{x:40,y:20}]`，最多32个，首项会覆盖 params.seedX/seedY。所有点处于当前节点输入的像素坐标空间。

complexRegionCopy 顶层可使用：

```json
{
  "complexSelection": {
    "referenceWidth": 128,
    "referenceHeight": 128,
    "contours": [
      {"operation":"add","points":[{"x":0,"y":0},{"x":16,"y":0},{"x":16,"y":16},{"x":0,"y":16}]}
    ]
  },
  "copyOffsets": [{"x":32,"y":0},{"x":64,"y":32}]
}
```

上例只是节点的附加字段，不是独立完整流程。轮廓至少3个点，operation 为 add/subtract。可以改为界面导出的 `maskPngDataUrl` 内嵌 PNG Alpha 蒙版，存在时优先使用蒙版；不要同时留着过时蒙版并修改轮廓，导致修改不生效。蒙版的透明度表示选中区域；UI导入黑白图时会把黑色转为选中 Alpha，不能把不透明黑白图原样冒充内部 Alpha 蒙版。

referenceWidth/referenceHeight 必须等于输入宽高，不会自动适配。copyOffsets 最多32项，第一项覆盖 params.regionOffsetX/Y；相对源区偏移，正X向右、正Y向下，画布外被裁掉。需要扩大画布时先扩边，再按新坐标建立选区。

## 导入前检查

核对 JSON 语法、版本、唯一ID、已知节点、有限参数、存在的边端点、端口数量、无环、执行类型、实际文件序号、输出尺寸、网格与选区尺度。解析器可能会补默认值、钳制序号或过滤无效内容，这不代表用户目标得到正确执行。导入后仍需看界面，再用样本验证文件结果。
