# 完整蓝图节点目录

当前共 36 种节点（含专用输入、隐藏兼容节点），与引擎类型及默认参数逐项校验。参数未指定时采用下列默认值，不代表适合所有素材。先读 [流程操作](workflow-automation.md) 和 [JSON 与连线](workflow-json.md)。

## 输入图像（workflowInputImage）

界面名称：输入图（批量序号）。

显式选择批量列表的某张图；不是加载文件路径的节点。

imageIndex 为从 1 开始的上传序号。必须先核对文件数量和顺序，越界可能被夹到最后一张。

默认 params：
```json
{"imageIndex":1}
```

## API 生图（apiImageGenerate）

界面名称：API 生图。

代充生图节点，模型选项与自由生图代充模式一致。可文生图，也可勾选图生图后选择用户上传或连线输入。连线模式将上游实际处理结果作为参考图，可串联多个生图节点。API Key 和用户上传的参考图仅保留于当前页面，不写入流程 JSON。

params 为空；节点顶层 apiImage 保存 model、imageSize、aspectRatio、prompt、onePromptPerLine、imageToImage、referenceMode。默认 model=nano-banana-2，imageSize=1K，aspectRatio=auto，prompt 为空，onePromptPerLine=false，imageToImage=false，referenceMode=upload。可选模型为 nano-banana-2、gpt-image-2-vip、gpt-image-2、gpt-image-2.5、gpt-image-2.5-flare、gpt-image-2.5-sunburst；image2/image2.5 固定 1K，其余可选 1K/2K/4K，比例跟随模型选项。imageToImage=true 时 referenceMode=upload 需用户上传参考图，connection 需恰好一条输入连线。文生图和上传模式不接收连线。逐行模式跳过空行，每张参考图按各条提示词分别生成；串联时共享上游结果。分支汇合按输出顺序配对，单张可复用，多张数量须相同。不要在 JSON 中放 API Key 或参考图。

默认 params：
```json
{}
```

## 完美抠图（perfectMatte）

界面名称：完美抠图。

专用隐藏节点，画布按住 M 再左键添加。用户需要该功能时可配置；不是普通面板节点。此节点含一图后处理与尺寸归一，不能视作仅去背。

布尔开关：resize256、preCutOnly、edgeProtectionEnabled、restoreOldImage、yituProPostprocess、restoreOldImage2、additionalEdgeCleanup、normalizeFrames64、autoTone。additionalEdgeCleanup 和 normalizeFrames64 依赖 yituProPostprocess。connectivity=4/8；tolerance=4–72；adaptation=0–100；edgeStrength=0–3；edgeDepth=1–3；edgeColorDistance=0–160；edgeProtection=0–3；interiorSize=0–100；speckSize=0–12；cleanup=0–3。使用界面对应开关并检查是否改变尺寸。

默认 params：
```json
{"resize256":1,"preCutOnly":1,"edgeProtectionEnabled":1,"restoreOldImage":1,"yituProPostprocess":1,"restoreOldImage2":1,"additionalEdgeCleanup":1,"normalizeFrames64":1,"connectivity":8,"autoTone":1,"tolerance":23,"adaptation":32,"edgeStrength":3,"edgeDepth":1,"edgeColorDistance":128,"edgeProtection":1,"interiorSize":6,"speckSize":4,"cleanup":0}
```

## Gemini 去水印（兼容）（geminiWatermarkRemove）

界面名称：去除 Gemini 水印（已停用）。

已停用的兼容节点，当前原样透传，不会去水印。不得报告去除成功。

无参数。

默认 params：
```json
{}
```

## 缩放（resize）

界面名称：缩放。

输出固定宽高画布。保持比例会居中缩放并留透明边，不是只限制包围盒。

w/h 是正整数输出宽高；keepAspect=1 等比居中留白，0 拉伸；pixelated=1 最近邻像素缩放，0 平滑。例如 160×80 → 128×128，主体 128×64。

默认 params：
```json
{"w":256,"h":256,"keepAspect":1,"pixelated":1}
```

## PNG 转 JPG（pngToJpg）

界面名称：PNG 转 JPG。

转为不透明 JPEG；后接其他处理节点可能重新输出 PNG，想最终 JPG 应放末尾。

jpgQuality 为 JPEG 质量百分比。透明素材不要在需要保留 Alpha 的中途转换。

默认 params：
```json
{"jpgQuality":80}
```

## 颜色量化（colorQuantize）

界面名称：颜色量化。

独立压缩颜色数量，不进行网格重建或尺寸变化。

qColors 目标颜色数 2–4096；qDelta 颜色合并阈值，非负。

默认 params：
```json
{"qColors":16,"qDelta":2}
```

## 硬边缩放／像素重建（resizeHard）

界面名称：网格缩放。

像素引擎的网格检测、重建、区域合并和量化，不等于指定宽高缩放。

px_gMode=0 自动/1 手动网格；px_gSize 手动格大小；px_gMax 自动最大格；px_recon 重建开关；px_regEn 区域合并开关；px_regTh 区域阈值乘 100（130→1.3）；px_qEn 量化开关；px_qCol 颜色数 2–4096；px_qDel 合并阈值。

默认 params：
```json
{"px_gMode":0,"px_gSize":4,"px_gMax":16,"px_recon":1,"px_regEn":1,"px_regTh":130,"px_qEn":1,"px_qCol":64,"px_qDel":2}
```

## 裁剪（crop）

界面名称：裁边。

从四边裁掉像素。裁下方 2 像素必须 bottom=2、top=0；不是平移画面。

left/top/right/bottom 均非负整数；left+right 小于当前宽，top+bottom 小于当前高。输出宽高各减去对应两边。

默认 params：
```json
{"left":0,"top":0,"right":0,"bottom":0}
```

## 去背（连通域）（matteContiguous）

界面名称：去背（连通域）。

采样左上角背景色并去除连通背景，适合纯色外围。

tolerance 色差容差；feather 羽化。先确认左上角不是角色，像素硬边可从 feather=0 开始。

默认 params：
```json
{"tolerance":80,"feather":5}
```

## 去背（全局）（matteGlobal）

界面名称：去背（全图色度键）。

按左上角颜色全局删除相似背景，可能同时删除角色内部同色区域。

tolerance 色差容差；feather 羽化。检查内孔与主体颜色是否误删。

默认 params：
```json
{"tolerance":80,"feather":5}
```

## 双背景抠图（matteDoubleBackground）

界面名称：双背景抠图。

同一主体的黑底、白底两张图求透明度；两张图尺寸和主体位置必须完全一致。

tolerance 容差、edgeContrast 边缘对比。必须恰好两条输入，黑底接 inA，白底接 inB。

默认 params：
```json
{"tolerance":70,"edgeContrast":53}
```

## 抠图后修复（mattePostRepair）

界面名称：去背景抠图后修复。

透明／双背景抠图结果的后处理，与去背页后处理一致。

无参数；接在抠图输出后，检查细线是否保留。

默认 params：
```json
{}
```

## 贴边 Alpha 硬削（alphaFrontierErode）

界面名称：边缘侵蚀（贴边硬削）。

削去透明边缘的残留，不改变画布尺寸。

erosion 强度 0–100；0 不侵蚀。细小角色从低值试验。

默认 params：
```json
{"erosion":0}
```

## 条件超级橡皮（conditionalSuperEraser）

界面名称：超级橡皮（按点色差）。

先判断种子颜色是否接近目标 RGB，再从命中的种子按种子颜色执行四邻域连通删除。

seedX/seedY 为首种子像素坐标；targetR/targetG/targetB 为 0–255；tolerance 为 RGB 距离容差 0–442。节点顶层 seedPoints 可包含最多 32 个 {x,y}，第一个覆盖 seedX/seedY。

默认 params：
```json
{"seedX":0,"seedY":0,"targetR":255,"targetG":255,"targetB":255,"tolerance":30}
```

## 扩边（padExpand）

界面名称：透明扩边。

四周增加透明画布，主体尺寸不变。

padTop/padRight/padBottom/padLeft 非负像素数。输出宽增加左右之和，高增加上下之和。

默认 params：
```json
{"padTop":0,"padRight":0,"padBottom":0,"padLeft":0}
```

## 平分取样（evenSplitStrip）

界面名称：平分裁切（横条）。

将原图均分网格，按行优先顺序拼成单行横条。不能整除时边缘余数像素会丢失。

evenCols/evenRows 为原图列数／行数。帧宽=floor(W/evenCols)，帧高=floor(H/evenRows)。

默认 params：
```json
{"evenCols":4,"evenRows":4}
```

## 逐格扩边／裁边（evenSplitPerCellEdge）

界面名称：平分格·逐格扩裁边。

按原网格对每个格子处理边缘，再拼回相同行列数。裁每帧底边不要误用整图 crop。

evenCols/evenRows 原网格；cellEdgeMode=0 扩边/1 裁边；edgeL/edgeT/edgeR/edgeB 是每格四边像素数。裁边总量必须小于格子宽高。

默认 params：
```json
{"evenCols":4,"evenRows":4,"cellEdgeMode":0,"edgeL":0,"edgeT":0,"edgeR":0,"edgeB":0}
```

## 合并横条（mergeStrip）

界面名称：合并图集。

把横向序列条重新排为多行网格。帧数必须与实际横条一致。

frameCount 横条总帧数，mergeCols 输出列数；输出行数为 ceil(frameCount/mergeCols)。

默认 params：
```json
{"mergeCols":4,"frameCount":16}
```

## 简易拼接（simpleStitchVertical）

界面名称：简易拼接。

多路图像按端口编号拼接，未填满的槽不自动补空图。

stitchMode=0 上下/1 左右/2 居中叠画；stitchSlotCount=2–16；输入接 in1…inN，每口至多一路。上下取最大宽并累加高度，左右累加宽并取最大高；叠画取最大宽高，后输入覆盖前输入。

默认 params：
```json
{"stitchMode":0,"stitchSlotCount":2}
```

## 复制分支（copyBranch）

界面名称：复制节点。

单输入复制给多条分支，各分支可独立处理。普通节点不能直接一出多连。

copyOutCount=2–16。边 sourcePort 使用 out1…outN，每口至多一路，至少连接一口。分支最终须汇合到唯一输出。

默认 params：
```json
{"copyOutCount":2}
```

## 时间节点（timeGate）

界面名称：时间节点。

超过到期时间时阻断流程；尊重原有预设期限，不为绕过限制而删除或清零。

expiresAtMs 为 Unix 毫秒时间戳，0 表示未设置期限。新建用户自己的期限应确认时区；不要把秒误写成毫秒。

默认 params：
```json
{"expiresAtMs":0}
```

## 删除网格行（gridDeleteRow）

界面名称：删行（格子）。

删除指定整行，行数减 1；后续节点须使用新网格尺寸。

gCols/gRows 为当前列／行数；rowIndex 从 1 开始。至少保留一行。

默认 params：
```json
{"gCols":4,"gRows":4,"rowIndex":1}
```

## 删除网格列（gridDeleteCol）

界面名称：删列（格子）。

删除指定整列，列数减 1。

gCols/gRows 为当前网格；colIndex 从 1 开始。至少保留一列。

默认 params：
```json
{"gCols":4,"gRows":4,"colIndex":1}
```

## 插入空白行（gridExpandRow）

界面名称：扩行（插入一行高透明带）。

在指定位置插入透明行，行数加 1。

gCols/gRows 当前网格；atRow 从 1 开始，末尾可用 gRows+1。

默认 params：
```json
{"gCols":4,"gRows":4,"atRow":1}
```

## 插入空白列（gridExpandCol）

界面名称：扩列（插入一列宽透明带）。

在指定位置插入透明列，列数加 1。

gCols/gRows 当前网格；atCol 从 1 开始，末尾可用 gCols+1。

默认 params：
```json
{"gCols":4,"gRows":4,"atCol":1}
```

## 翻转网格行（gridFlipRow）

界面名称：翻转指定行（格内水平镜像）。

将选定行内每个格子分别水平翻转，不倒序整行帧次序。

gCols/gRows 当前网格；rowIndex 从 1 开始。

默认 params：
```json
{"gCols":4,"gRows":4,"rowIndex":1}
```

## 翻转网格列（gridFlipCol）

界面名称：翻转指定列（格内垂直镜像）。

将选定列内每个格子分别垂直翻转，不倒序整列帧次序。

gCols/gRows 当前网格；colIndex 从 1 开始。

默认 params：
```json
{"gCols":4,"gRows":4,"colIndex":1}
```

## 复制网格行（gridCopyRow）

界面名称：复制行。

复制一行插入目标位置，保留原行，行数加 1。

gCols/gRows 当前网格；rowIndex 源行，atRow 插入位置（1…gRows+1）。

默认 params：
```json
{"gCols":4,"gRows":4,"rowIndex":1,"atRow":2}
```

## 复制网格列（gridCopyCol）

界面名称：复制列。

复制一列插入目标位置，保留原列，列数加 1。

gCols/gRows 当前网格；colIndex 源列，atCol 插入位置（1…gCols+1）。

默认 params：
```json
{"gCols":4,"gRows":4,"colIndex":1,"atCol":2}
```

## 区域复制（regionCopy）

界面名称：区域复制。

保留源矩形，将副本平移到目标位置。画布不自动扩大，越界会裁掉。

srcX1/srcY1/srcX2/srcY2 为包含两端的零基像素坐标；regionOffsetX/regionOffsetY 为相对偏移；clearTargetFirst=1 先清目标矩形再复制。

默认 params：
```json
{"srcX1":0,"srcY1":0,"srcX2":31,"srcY2":31,"regionOffsetX":32,"regionOffsetY":0,"clearTargetFirst":0}
```

## 复杂选区复制（complexRegionCopy）

界面名称：复杂区域复制。

复制蒙版或轮廓选区，可复制到多个目标。参考尺寸必须与本节点输入像素尺寸一致。

regionOffsetX/regionOffsetY 为首偏移；clearTargetFirst 清目标开关。节点顶层 complexSelection 存尺寸与 maskPngDataUrl 或 add/subtract contours；copyOffsets 最多 32 组 {x,y}，首组覆盖默认偏移。详见 JSON 说明，不能把原图尺寸蒙版接到已缩放图后。

默认 params：
```json
{"regionOffsetX":32,"regionOffsetY":0,"clearTargetFirst":0}
```

## 区域删除（regionDelete）

界面名称：区域删除。

将矩形内像素清为透明，画布尺寸不变。

srcX1/srcY1/srcX2/srcY2 为零基且包含两端的坐标。

默认 params：
```json
{"srcX1":0,"srcY1":0,"srcX2":31,"srcY2":31}
```

## 像素平移（movePixels）

界面名称：移动像素。

剪切矩形并平移，源位置清空；区别于保留源的区域复制。

x1/y1/x2/y2 为零基且包含两端的矩形；moveOffsetX/moveOffsetY 为水平／垂直偏移，正数向右／下；越界被裁掉。

默认 params：
```json
{"x1":0,"y1":0,"x2":31,"y2":31,"moveOffsetX":1,"moveOffsetY":0}
```

## 自定义网格重排（customGridRearrange）

界面名称：自定义均分重组。

均分源图后按编号重排、留空或水平翻转单格。

splitCols/splitRows 源网格；outRows/outCols 输出网格。顶层 rearrangeGrid 是 outRows×outCols 数组：从 1 开始按行编号，0 透明，负数水平翻转；绝对值不得超过源格数。

默认 params：
```json
{"splitCols":2,"splitRows":2,"outRows":2,"outCols":2}
```

## 完美像素（perfectPixel）

界面名称：完美像素。

FFT/Sobel 网格对齐，与像素化页对应。大图会先按引擎上限缩小；结果尺寸需实测。

sampleMode=0 中心/1 中位数/2 多数色；minSize 最小像素格≥2；peakWidth 峰宽≥1；refineX100 精修强度乘 100（0–50）；fixSquare 正方形校正开关；manualGrid 手动网格开关；gridCols/gridRows 手动列／行数≥2。

默认 params：
```json
{"sampleMode":0,"minSize":4,"peakWidth":6,"refineX100":25,"fixSquare":0,"manualGrid":0,"gridCols":32,"gridRows":32}
```
