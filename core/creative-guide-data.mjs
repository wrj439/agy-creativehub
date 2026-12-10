/**
 * End-to-end creative workflows & AI design guide chapters ported from dsh-creative-hub v0.3.0.
 */

export const CREATIVE_WORKFLOWS = [
  {
    id: 'code-animation',
    title: '俯仰代码动画 (fy-code-animation v1.0.0) + 341 种风格提示词',
    subtitle: '以 fy-code-animation 10 步导演流理解文案与分镜，原位审计 341 风格库并自动搭配 DrawAI / OpenMotion / ComfyUI',
    module: 'drawai',
    tags: ['俯仰代码动画', '提示词库', '插件路由'],
    deliverable: '任务卡 + 原提示词(SHA校验) + 可编辑视频工程 + 样片与成片',
    minutes: '样片 5 分钟起',
    steps: [
      { title: '先读全文并选配方类型', detail: '遵循 fy-code-animation 技能（SKILL.md）：先理解全文与语义重音，再调用 art_code_anim_styles(action="audit") 读取完整原文与依赖缺项，不把风格词当现成模板。', tool: 'art_code_anim_styles' },
      { title: '优先 DrawAI', detail: 'A–G / L / V / X 走 DrawAI：art_drawai_templates 选镜头、drawai_styles 定整片、art_drawai_motion 写 Remotion 场景。', tool: 'art_drawai_templates / art_drawai_motion' },
      { title: '按任务补插件', detail: '发布叙事走 OpenMotion；人物、插画、材质用 ComfyUI 出定妆帧；M18 公式推导走 Manim。', tool: 'openmotion / art_comfyui_queue / Manim' },
      { title: '先任务卡/样片再成片', detail: '按 card → still → audition → final 分阶段交付，并用 validate_task 校验任务卡时间轴与契约。', tool: 'art_code_anim_styles / art_drawai_motion' },
    ],
    prompt: '使用 fy-code-animation 技能从 341 代码动画库里选 ____（编号或名称），主题是 ____。先调 art_code_anim_styles(action="audit") 拿 SHA 校验后的完整原提示词和引擎路由，再按 10 步导演流交任务卡并出 4 秒样片，保留原提示词来源。',
  },
  {
    id: 'diagram',
    title: '一句话变成架构图',
    subtitle: '把「系统怎么跑」说成节点和箭头，落成能继续改的 .drawai / .drawio',
    module: 'drawai',
    tags: ['架构图', '流程图', '评审'],
    deliverable: '可编辑画布 + SVG / PNG 导出',
    minutes: '5–10 分钟',
    steps: [
      { title: '先给节点和边，别给形容词', detail: '说清谁是谁、谁调用谁、数据往哪走。「画得专业点」对模型没有信息量，「入口 API 调两个服务，服务再各自读一个库」才有。', tool: '对话' },
      { title: '让 AI 先列清单再落笔', detail: '超过 15 个节点的图一次画完必乱。先要它列 8–12 个节点和连线，你删掉不重要的，再让它画。', tool: '对话 / art_drawai_apply' },
      { title: '落到画布上', detail: '.drawai / .drawio 本身就是文本画布。模型用 art_drawai_apply 写入后，Sidecar 右栏立刻能看到，也能手动微调。', tool: 'art_drawai_apply' },
      { title: '看渲染图，不看 XML', detail: '压线、重叠、文字撑破框，这些只有看图才知道。用 art_drawai_export 导出一张 PNG/SVG 再看。', tool: 'art_drawai_read / art_drawai_export' },
      { title: '改一处，别整张重画', detail: '说「把 B 换成绿色、加一条 A→C」，模型用 setStyle / addEdge 定点改；整张重画会丢布局。', tool: 'art_drawai_apply' },
    ],
    prompt: '帮我画一张 ____ 的架构图。节点有：____；连线关系：____；保存为 ____.drawai。先把节点和边列成清单给我确认，确认后用 art_drawai_apply 落盘，再导出 PNG 预览给我看。',
  },
  {
    id: 'trace',
    title: '参考图变成可编辑矢量',
    subtitle: '截图、手绘、旧图上画布，节点和文字都能再改',
    module: 'drawai',
    tags: ['复刻', '描摹', '信息图'],
    deliverable: '可编辑 SVG / 画布节点',
    minutes: '3–8 分钟',
    steps: [
      { title: '先判断你要的是「像」还是「能改」', detail: '要像素级像，直接 VTracer 矢量化描摹；要结构能改，就让模型读图重建节点。两条路的产物完全不同。', tool: '选择' },
      { title: '贴图 + 说清保留什么', detail: '告诉它哪些元素必须留（标题、三个主块、配色），哪些可以丢（阴影、水印、装饰线）。', tool: '对话' },
      { title: '矢量化或重建', detail: '纯图形用 art_vectorize_draw / art_drawai_trace；有文字层和结构关系的，让模型按节点重建更值。', tool: 'art_vectorize_draw / art_drawai_apply' },
      { title: '对比原图检查一遍', detail: '字有没有错、箭头方向对不对、有没有被压扁。矢量图的错通常错在文字和方向。', tool: 'art_drawai_export' },
    ],
    prompt: '把 ____（图片路径）做成可编辑的矢量图：保留 ____，去掉 ____，文字要能改。先告诉我你打算按「描摹」还是「重建节点」，再动手。',
  },
  {
    id: 'storyboard',
    title: '主题变分镜再变短片',
    subtitle: '从一句需求到分镜表、镜头卡、样片、成片',
    module: 'drawai',
    tags: ['短片', '分镜', '动效'],
    deliverable: 'MP4 + 可继续改的工程',
    minutes: '30 分钟起',
    steps: [
      { title: '先定规格', detail: '时长、画幅、帧率、有没有旁白。10 秒和 60 秒是两种片子，先定死再写分镜。', tool: 'art_drawai_motion(validate_plan)' },
      { title: '写一张真正的分镜表', detail: '一镜一行：这一镜要做什么、画面上出现什么、配什么字。不是一镜建一个节点。', tool: 'art_drawai_motion' },
      { title: '挑镜头卡和整片风格', detail: '124 条 Shotcraft 找动效配方，15 套 MG 风格定整片视觉语言。一张片子只用一种整片风格。', tool: 'art_drawai_templates' },
      { title: '先出样片', detail: '3–6 秒样片确认节奏和质感，比整片渲完再返工便宜得多。', tool: 'art_drawai_motion(preview)' },
      { title: '成片 + 体检', detail: '整片渲染后跑 QA 看黑场、静止、空白帧与音画对齐，再导出。', tool: 'art_drawai_motion(render) / art_drawai_audio' },
    ],
    prompt: '给我做一支 ____ 秒的 ____ 风格短片，主题是 ____，画幅 16:9，帧率 30。先写分镜表（一镜一行）并调用 art_drawai_motion(action="validate_plan") 校验，再挑整片风格出 4 秒样片，确认后再渲成片。',
  },
  {
    id: 'brand',
    title: '产品图变品牌视觉',
    subtitle: '用风格库定调，再让 ComfyUI / Gemini 批量出图',
    module: 'comfyui',
    tags: ['品牌', '配图', '批量'],
    deliverable: '一组风格一致的位图',
    minutes: '10–20 分钟',
    steps: [
      { title: '先定一套视觉语言', detail: '色板、字体、材质三件事定下来，后面所有图都从这里派生，否则十张图十种味道。', tool: 'art_drawai_templates + 对话' },
      { title: '写一个可复用的提示词骨架', detail: '主体 + 材质 + 光 + 构图 + 负面词，主体换成变量，其余固定。', tool: 'art_comfyui_workflows' },
      { title: '先出一张验风格', detail: '一张定妆，确认色和光，再批量。批量前改成本最低，批量后改一张要重跑全部。', tool: 'art_comfyui_queue / art_gemini_image' },
      { title: '归档入库', detail: 'ComfyUI 成品默认进 ~/Pictures/art-studio/comfyui，Gemini 进 ~/Pictures/art-studio/gemini。', tool: 'studio gallery' },
    ],
    prompt: '品牌视觉：产品是 ____，调性 ____，主色 ____。先给我一套色板和三条提示词骨架，然后出 1 张 1024×1024 的定妆图，我确认后再批量 6 张。',
  },
  {
    id: 'sprite',
    title: '角色变像素精灵',
    subtitle: '限定调色板和尺寸，逐像素画，改到能数清楚',
    module: 'pixel',
    tags: ['像素', '精灵', '游戏素材'],
    deliverable: 'PNG 精灵图 / .aseprite 工程',
    minutes: '15–40 分钟',
    steps: [
      { title: '先把尺寸和调色板钉死', detail: '32×32、8–16 色（DB16 / PICO-8）。宽度不钉死，AI 会画出 200×200 的「像素风插画」，那不是精灵图。', tool: 'handwritten-pixel-art / JS 像素画布' },
      { title: '先画剪影', detail: '纯黑剪影能看出辨识度；剪影不行，加细节也救不回来。', tool: 'JS 像素画布 / 脚本' },
      { title: '再上色和受光', detail: '固定光源方向，一面亮一面暗，不要每块各自打光，必要时用洋葱皮动画对齐多帧。', tool: 'JS 像素画布 / art_pixel_quantize' },
      { title: '量化检查与蓝图后处理', detail: '用 6 指标客观自检查颜色与边缘杂色，或用 JS 蓝图一键自动裁剪透明边 + 1px 描边，导出 .aseprite。', tool: 'art_pixel_critique / 像素蓝图' },
    ],
    prompt: '画一个 ____ 的像素精灵，32×32，限定 DB16 调色板，光源从左上。先给剪影版，我确认轮廓后再上色并导出 .aseprite。',
  },
  {
    id: 'vector',
    title: '位图变干净 SVG',
    subtitle: '图标、logo、插画放大不糊，还能改颜色',
    module: 'paint',
    tags: ['SVG', '图标', '放大'],
    deliverable: 'SVG + 超采样 PNG 预览',
    minutes: '2–5 分钟',
    steps: [
      { title: '先看源图适合不适合描', detail: '平涂、硬边、色块分明的图效果最好；照片和渐变多的图，描出来是一堆碎片。', tool: '判断' },
      { title: '定输出尺寸', detail: 'size 决定描摹分辨率，不是最终显示大小。图标给 2048 足够。', tool: 'art_vectorize_draw' },
      { title: '检查颜色数和碎片', detail: '颜色数暴涨说明噪声被当成色块了，回去降噪或减色再描。', tool: 'art_vectorize_draw' },
    ],
    prompt: '把 ____ 转成 SVG：size 2048，保留原始比例，颜色压到 ____ 色以内。描完告诉我实际颜色数和文件大小。',
  },
];

export const CREATIVE_GUIDE_CHAPTERS = [
  {
    id: 'prompt-routing',
    title: '一、提示词与插件路由',
    lead: '主选 DrawAI。341 条是配方库，不是 341 个已经能渲染的模板；先读原文，再按类型组合引擎。',
    points: [
      ['DrawAI · 代码动效', 'A–G、L、V、X 是主战场。Shotcraft 提供单镜配方，MG 风格定整片视觉语言，motion-planner + agent-tools 校验分镜与音频时间轴。'],
      ['OpenMotion · 叙事发布', 'M24 发布片、M6 发布会、M32 竖屏 POV 等强调镜头叙事或混合媒介时使用。参考视频先按参考重建，不当作现成工程。'],
      ['ComfyUI / Gemini · 视觉素材', 'K 卡通、O 电影画风和真实材质空镜先出定妆帧；Gemini Web 支持中文语义改图，ComfyUI 支持本地或远端工作流与 LoRA。'],
      ['Manim · 数学推导', 'M18 独立走 Manim，公式、坐标和几何动画更可靠；输出片段再回流视频工程。'],
    ],
    example: '正例：「读取 B3 粒子聚形的完整提示词，用 DrawAI 做 6 秒产品标志聚形样片，保留种子随机与形变时序。」 反例：「把 B3 扔给文生图随缘抽一张。」',
  },
  {
    id: 'brief',
    title: '二、怎么跟 AI 说一张图',
    lead: '模型不缺画图能力，缺的是你的约束。四件事说清，产出质量高一个档次。',
    points: [
      ['对象', '图里有哪些东西。用名词不用空形容词：「三个服务、一个队列、两个库」，忌讳只说「画得高级点」。'],
      ['关系', '谁指向谁、谁包含谁、数据往哪流。关系比节点重要，关系错了整张图就错了。'],
      ['约束', '尺寸、层级、配色、必须保留的文字、不能出现的东西。约束是返工上限。'],
      ['交付形态', '要可编辑画布、静态位图还是动态视频？同一句需求对应三条完全不同的管线。'],
    ],
    example: '正例：「订单链路：客户端→网关→订单服务→(库存、支付)；横向三层，网关独立一列，无装饰图标。」 反例：「帮我画一个很现代很科技的系统图。」',
  },
  {
    id: 'choose',
    title: '三、三种交付形态怎么选',
    lead: '先决定产物，再决定工具。选错工具，后面每一步都在救火。',
    points: [
      ['要能继续改 → 画布 / SVG', '结构图、流程、分镜、图标。DrawAI 的 .drawai 和 VTracer SVG 是文本格式，你和模型都能接着改。'],
      ['要一张好看的图 → 位图', '角色立绘、封面、海报。Gemini 适合中文自然语言改图，ComfyUI 适合本地 LoRA / ControlNet 精细控制。'],
      ['要时间与声音 → 视频 / 像素帧', '有节奏、有转场、有旁白。先写分镜校验再出 4 秒样片，精灵图先定像素画布再导出 GIF/Aseprite。'],
    ],
    example: '同一个「产品发布」：给研发看架构 → DrawAI 画布；做海报封面 → Gemini/ComfyUI 位图；做开场片 → DrawAI/OpenMotion + Flow 音画。',
  },
  {
    id: 'iterate',
    title: '四、看 → 指 → 改一处',
    lead: 'AI 改图最常见的翻车不是画错，是「整张重画」把原本对的部分全破坏了。',
    points: [
      ['先看渲染，不看 XML/JSON', '压线、重叠、文字撑框只有看渲染图才知道；DrawAI 改动后先看实时预览再继续。'],
      ['指着改，别描述模糊位置', '「把登录框描边改为 2px」比「把左上角那个改一下」有效十倍。'],
      ['一次只改一类事', '这一轮只调布局，下一轮只调配色。混改一旦出错很难定位。'],
      ['保留快照与版本', 'DrawAI 用 revision 乐观锁防覆盖，JS 像素画布内置 50 步 History 撤销栈，大改前先存一版。'],
    ],
    example: '正例：「保留现有布局，只把三个服务节点改为圆角填充 #eff6ff，其余不动。」 反例：「感觉哪里怪怪的，重新画一张。」',
  },
  {
    id: 'tools',
    title: '五、工作室 8 大工具速查',
    lead: '每个工具箱的入口定位与组合习惯。',
    points: [
      ['art_drawai_* + dsh-drawai v0.4.10', '可编辑流程图/架构图，支持 motion-planner 分镜/音频时间轴校验。'],
      ['JS 像素画布 + 像素工坊', '纯 JS 实时像素编辑、洋葱皮动画、.aseprite 二进制读写与裁剪/描边节点蓝图 + 6 项量化体检。'],
      ['统一搜图（dsh-image-merge）', 'art_anime_search 中文角色/Booru 链查原画参考；art_photo_search 查 14 图源素材与 Iconify 图标。'],
      ['Gemini Web + Flow + ComfyUI', '支持接入本机 Gemini Web、Google Flow veo-lite/fast 路由与 ComfyUI 工作流队列。'],
    ],
    example: '先用 art_anime_search 找参考图 → Gemini/ComfyUI 扩绘 → JS 像素画布/GIF 工厂制成透明动图或 VTracer 矢量化。',
  },
  {
    id: 'split',
    title: '六、模型分层：规划 + 执行',
    lead: '设计活儿天生分两段：想清楚要什么（贵模型定调），和把确定结构做出来（快模型批量执行）。',
    points: [
      ['规划段：贵模型做决定', '读需求、定规格、列分镜表、挑 MG 风格与设计系统，产出结构化方案与校验条件。'],
      ['执行段：快模型/本地工具跑量', '批改节点坐标、生成 SVG/PNG、跑 Remotion 渲染或量化质检。'],
      ['Antigravity 原生协作', '前端/视觉设计审美可经 Swarm 指定 Claude Opus 5.5；脚本批处理/检索用 DeepSeek Flash 省额度。'],
    ],
    example: '做一支短片：规划模型定分镜表 + 选 MG 风格 + 过 validate_plan → 执行模型填场景脚本与跑 Preview 样片。',
  },
];

export function getCreativeGuidePayload() {
  return {
    ok: true,
    workflows: CREATIVE_WORKFLOWS,
    guide: CREATIVE_GUIDE_CHAPTERS,
    count: CREATIVE_WORKFLOWS.length + CREATIVE_GUIDE_CHAPTERS.length,
  };
}
