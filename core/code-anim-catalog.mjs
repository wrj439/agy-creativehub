import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandTilde, loadSettings, PLUGIN_ROOT } from './settings-store.mjs';

export const DEFAULT_CODE_ANIM_DIR = path.join(PLUGIN_ROOT, 'vendor', 'code-anim-styles');

export const DEFAULT_FY_SKILL_DIR = path.join(PLUGIN_ROOT, 'skills', 'fy-code-animation');

// 10 大系列与现有插件/创作引擎的最佳搭配矩阵
export const SERIES_PLUGIN_MATCH = {
  AG: {
    series: 'AG',
    label: 'A–G 代码样片',
    primaryPlugin: 'agy-art-studio (OpenMotion)',
    primaryEngine: 'openmotion',
    secondaryEngines: ['drawai', 'googleFlow'],
    reason: '自带原生 Canvas 2D `S.xx(c,w,h,t,s)` 参考实现与 `_公共函数.js`，与 OpenMotion HTML/Canvas 可 seek 时间轴 100% 同构，适合做片头/转场/氛围镜头，再配 Flow Music / Lyria 加声效。',
  },
  M: {
    series: 'M',
    label: 'M 动态风格',
    primaryPlugin: 'agy-art-studio (OpenMotion + DrawAI)',
    primaryEngine: 'openmotion',
    secondaryEngines: ['drawai', 'geminiWeb', 'googleFlow'],
    reason: '面向整片叙事/讲解/情绪弧线/一镜到底/卡点节奏；OpenMotion 负责 HTML+GSAP 时间轴成片，DrawAI 负责分镜表与 `wb.mjs` 节拍/旁白对齐，Gemini TTS / Flow Music 补足人声与配乐。',
  },
  V: {
    series: 'V',
    label: 'V mg-styles-15',
    primaryPlugin: 'dsh-drawai + OpenMotion',
    primaryEngine: 'drawai',
    secondaryEngines: ['openmotion', 'googleFlow'],
    reason: '与 DrawAI 内置 15 套 MG 整片风格（`mgstyle-core.js` / `art_drawai_motion`）直接同源，可直接对接 DrawAI Remotion + FFmpeg 节拍管线或 OpenMotion GSAP 导出 -14 LUFS 成片。',
  },
  X: {
    series: 'X',
    label: 'X code-video',
    primaryPlugin: 'agy-art-studio (OpenMotion)',
    primaryEngine: 'openmotion',
    secondaryEngines: ['drawai', 'googleFlow'],
    reason: '纯代码视频视觉语言（粒子、CRT、翻牌、霓虹、街机、数据可视化），直接用 OpenMotion Director 编写确定性 `draw(t)` 渲染并导出 MP4。',
  },
  L: {
    series: 'L',
    label: 'L Lemo-Opuscar',
    primaryPlugin: 'agy-art-studio (OpenMotion)',
    primaryEngine: 'openmotion',
    secondaryEngines: ['drawai', 'googleFlow'],
    reason: '59 种带完整实现思路的开源代码动画风格，最适合在 OpenMotion Director 中作为单镜或整片风格骨架，搭配 Flow Music 配乐。',
  },
  H: {
    series: 'H',
    label: 'H 现成版式',
    primaryPlugin: 'dsh-drawai + OpenMotion Design',
    primaryEngine: 'drawai',
    secondaryEngines: ['openmotion'],
    reason: '整套配色 + 字体排版规范，既可作为 DrawAI 画布/演示图表的视觉皮肤，也可直接注入 OpenMotion Design Studio 16:9 提案页与视频字幕版式。',
  },
  K: {
    series: 'K',
    label: 'K 卡通画风',
    primaryPlugin: 'agy-media-creative (ComfyUI/Gemini) + DrawAI + OpenMotion',
    primaryEngine: 'geminiWeb',
    secondaryEngines: ['comfyui', 'drawai', 'openmotion', 'paint'],
    reason: '角色与画面画风描述词；用 ComfyUI / Gemini Image 生成统一角色与场景关键帧，经 DrawAI `trace` 或 dsh-paint 矢量化后，进 OpenMotion 做 2D 动效。',
  },
  Z: {
    series: 'Z',
    label: 'Z 中国风',
    primaryPlugin: 'agy-art-studio (OpenMotion + Gemini/ComfyUI)',
    primaryEngine: 'openmotion',
    secondaryEngines: ['geminiWeb', 'comfyui', 'googleFlow'],
    reason: '水墨、工笔、剪纸、皮影、敦煌等国风视觉；既可用 Canvas/Shader 在 OpenMotion 写意生成，也适合先用 Gemini Image / ComfyUI 出国风底图再用 Flow Veo 动态化。',
  },
  R: {
    series: 'R',
    label: 'R 照参考学来的',
    primaryPlugin: 'agy-art-studio (OpenMotion)',
    primaryEngine: 'openmotion',
    secondaryEngines: ['drawai', 'googleFlow'],
    reason: '高密度赛博朋克代码视觉，直接走 OpenMotion Canvas/WebGL2 管线，配合电子合成器配乐（Flow Music / Lyria）。',
  },
  O: {
    series: 'O',
    label: 'O 奥斯卡 98 部',
    primaryPlugin: 'agy-google-flow (Veo) + OpenMotion + ComfyUI/Gemini',
    primaryEngine: 'googleFlow',
    secondaryEngines: ['openmotion', 'geminiWeb', 'comfyui'],
    reason: '98 部经典电影级调色/构图/氛围画风；既可用于 OpenMotion 代码动画定调，也非常适合直接转译为 Gemini Image / ComfyUI 关键帧 + Google Flow Veo 电影镜头提示词。',
  },
};

const MIME_MAP = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.md': 'text/markdown; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
};

let cachedCatalog = null;

export function resolveCodeAnimDir(customSettings = null) {
  const s = customSettings || loadSettings();
  const raw = s?.artStudio?.codeAnimDir || process.env.AGY_CODE_ANIM_DIR || DEFAULT_CODE_ANIM_DIR;
  return path.resolve(expandTilde(raw));
}

export function resolveFySkillDir(customSettings = null) {
  const s = customSettings || loadSettings();
  const raw = s?.artStudio?.fyCodeAnimSkillDir || process.env.FY_CODE_ANIM_SKILL_DIR || DEFAULT_FY_SKILL_DIR;
  return path.resolve(expandTilde(raw));
}

export function getFySkillStatus(customSettings = null) {
  const skillDir = resolveFySkillDir(customSettings);
  const skillMdPath = path.join(skillDir, 'SKILL.md');
  const doctorPath = path.join(skillDir, 'scripts', 'doctor.py');
  const styleScriptPath = path.join(skillDir, 'scripts', 'style_library.py');
  const validateScriptPath = path.join(skillDir, 'scripts', 'validate_task.py');
  const configPath = path.join(skillDir, 'adapters', 'style-library.config.json');
  const indexPath = path.join(skillDir, 'adapters', 'style-index.json');

  let configuredRoot = '';
  try {
    if (fs.existsSync(configPath)) {
      const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
      configuredRoot = String(cfg?.root || '');
    }
  } catch {}

  let indexPromptCount = null;
  let libraryVersion = '';
  try {
    if (fs.existsSync(indexPath)) {
      const idx = JSON.parse(fs.readFileSync(indexPath, 'utf8').replace(/^\uFEFF/, ''));
      indexPromptCount = typeof idx?.prompt_count === 'number' ? idx.prompt_count : null;
      libraryVersion = String(idx?.library_version || '');
    }
  } catch {}

  const installed = fs.existsSync(skillMdPath);
  return {
    installed,
    version: '1.0.0',
    skillDir,
    skillMdPath: installed ? skillMdPath : '',
    hasDoctor: fs.existsSync(doctorPath),
    hasStyleScript: fs.existsSync(styleScriptPath),
    hasValidateScript: fs.existsSync(validateScriptPath),
    configuredRoot,
    indexPromptCount,
    libraryVersion,
  };
}

function runPythonJson(scriptPath, args = [], cwd = undefined) {
  let stdout = '';
  let stderr = '';
  let exitCode = 0;
  try {
    stdout = execFileSync('python', [scriptPath, ...args], {
      cwd,
      encoding: 'utf8',
      timeout: 15000,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
    });
  } catch (err) {
    exitCode = typeof err?.status === 'number' ? err.status : 1;
    stdout = String(err?.stdout || '');
    stderr = String(err?.stderr || err?.message || '');
  }
  let parsed = null;
  const trimmed = String(stdout || '').trim();
  if (trimmed) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = null;
    }
  }
  return { exitCode, stdout: trimmed, stderr: String(stderr || '').trim(), parsed };
}

export function runFySkillDoctor(customSettings = null) {
  const status = getFySkillStatus(customSettings);
  if (!status.installed || !status.hasDoctor) {
    return {
      ok: false,
      ready: false,
      verdict: 'missing_skill',
      exitCode: 2,
      skillDir: status.skillDir,
      error: `未找到 fy-code-animation 技能或 doctor.py: ${status.skillDir}`,
      report: null,
      rawStderr: '',
    };
  }
  const doctorPath = path.join(status.skillDir, 'scripts', 'doctor.py');
  const rootDir = resolveCodeAnimDir(customSettings);
  const res = runPythonJson(doctorPath, ['--root', rootDir], status.skillDir);
  return {
    ok: Boolean(res.parsed),
    ready: Boolean(res.parsed?.ready),
    verdict: res.parsed?.verdict || 'error',
    exitCode: res.exitCode,
    skillDir: status.skillDir,
    report: res.parsed,
    rawStderr: res.stderr,
  };
}

export function runFyStyleAudit(id, customSettings = null) {
  const status = getFySkillStatus(customSettings);
  const query = String(id || '').trim();
  if (!query) return { ok: false, error: '请提供风格编号或名称（如 L36、B3）' };
  if (!status.installed || !status.hasStyleScript) {
    return {
      ok: false,
      id: query,
      skillDir: status.skillDir,
      error: `未找到 fy-code-animation style_library.py: ${status.skillDir}`,
    };
  }
  const scriptPath = path.join(status.skillDir, 'scripts', 'style_library.py');
  const rootDir = resolveCodeAnimDir(customSettings);
  let res = runPythonJson(
    scriptPath,
    ['get', '--root', rootDir, '--query', query, '--kind', 'prompt', '--audit-dependencies'],
    status.skillDir,
  );
  if (res.exitCode !== 0 && !res.parsed && res.stderr.includes('STYLE_NOT_FOUND')) {
    res = runPythonJson(
      scriptPath,
      ['get', '--root', rootDir, '--query', query, '--audit-dependencies'],
      status.skillDir,
    );
  }
  const item = Array.isArray(res.parsed) ? res.parsed[0] || null : res.parsed;
  return {
    ok: res.exitCode === 0 && Boolean(item),
    id: query,
    skillDir: status.skillDir,
    exitCode: res.exitCode,
    result: item,
    error: res.exitCode === 0 ? '' : res.stderr || res.stdout || '风格原位检索校验失败',
  };
}

export function runFyValidateTask(taskFile, customSettings = null) {
  const status = getFySkillStatus(customSettings);
  const rawPath = String(taskFile || '').trim();
  if (!rawPath) return { ok: false, valid: false, error: '请提供 taskFile 路径（如 task.json）' };
  const resolved = path.resolve(expandTilde(rawPath));
  if (!fs.existsSync(resolved)) {
    return { ok: false, valid: false, taskFile: resolved, error: `任务卡文件不存在: ${resolved}` };
  }
  if (!status.installed || !status.hasValidateScript) {
    return {
      ok: false,
      valid: false,
      taskFile: resolved,
      skillDir: status.skillDir,
      error: `未找到 fy-code-animation validate_task.py: ${status.skillDir}`,
    };
  }
  const scriptPath = path.join(status.skillDir, 'scripts', 'validate_task.py');
  const res = runPythonJson(scriptPath, [resolved], status.skillDir);
  return {
    ok: Boolean(res.parsed),
    valid: Boolean(res.parsed?.passed),
    taskFile: resolved,
    exitCode: res.exitCode,
    result: res.parsed,
    error: res.parsed ? '' : res.stderr || res.stdout || '任务卡校验失败',
  };
}

function enrichEntry(e) {
  const match = SERIES_PLUGIN_MATCH[e.s] || SERIES_PLUGIN_MATCH.M;
  return {
    id: e.id,
    series: e.s,
    cat: e.cat || '',
    name: e.name || e.id,
    en: e.en || '',
    year: e.year || '',
    desc: e.desc || '',
    fit: e.fit || '',
    tags: Array.isArray(e.tags) ? e.tags : [],
    img: e.img || '',
    file: e.file || '',
    hasStill: Boolean(e.img),
    hasInlinePrompt: Boolean(e.prompt),
    primaryEngine: match.primaryEngine,
    secondaryEngines: match.secondaryEngines,
    primaryPlugin: match.primaryPlugin,
  };
}

export function loadCodeAnimCatalog(customSettings = null, { force = false } = {}) {
  const rootDir = resolveCodeAnimDir(customSettings);
  const pickerHtml = path.join(rootDir, '风格挑选.html');
  if (!fs.existsSync(rootDir) || !fs.existsSync(pickerHtml)) {
    return {
      ok: false,
      installed: false,
      rootDir,
      error: `未找到代码动画提示词目录或 风格挑选.html: ${rootDir}`,
      meta: [],
      entries: [],
      stats: { total: 0, withStill: 0, bySeries: {} },
    };
  }

  const stat = fs.statSync(pickerHtml);
  if (!force && cachedCatalog && cachedCatalog.rootDir === rootDir && cachedCatalog.mtimeMs === stat.mtimeMs) {
    return cachedCatalog.data;
  }

  const html = fs.readFileSync(pickerHtml, 'utf8');
  const m = html.match(/<script\s+id="data"\s+type="application\/json">([\s\S]*?)<\/script>/i);
  if (!m) {
    return {
      ok: false,
      installed: false,
      rootDir,
      error: '风格挑选.html 中未找到内嵌 JSON 数据段 (#data)',
      meta: [],
      entries: [],
      stats: { total: 0, withStill: 0, bySeries: {} },
    };
  }

  const parsed = JSON.parse(m[1]);
  const rawEntries = Array.isArray(parsed.entries) ? parsed.entries : [];
  const entries = rawEntries.map(enrichEntry);
  const bySeries = {};
  let withStill = 0;
  for (const item of entries) {
    bySeries[item.series] = (bySeries[item.series] || 0) + 1;
    if (item.hasStill) withStill += 1;
  }

  const meta = (Array.isArray(parsed.meta) ? parsed.meta : []).map((x) => {
    const match = SERIES_PLUGIN_MATCH[x.id] || {};
    return {
      ...x,
      count: bySeries[x.id] || 0,
      primaryEngine: match.primaryEngine || 'openmotion',
      secondaryEngines: match.secondaryEngines || [],
      primaryPlugin: match.primaryPlugin || 'agy-art-studio',
      matchReason: match.reason || '',
    };
  });

  const data = {
    ok: true,
    installed: true,
    rootDir,
    fySkill: getFySkillStatus(customSettings),
    stats: { total: entries.length, withStill, bySeries },
    meta,
    pluginMatch: SERIES_PLUGIN_MATCH,
    entries,
    rawById: new Map(rawEntries.map((r) => [String(r.id).toUpperCase(), r])),
  };
  cachedCatalog = { rootDir, mtimeMs: stat.mtimeMs, data };
  return data;
}

export function searchCodeAnimStyles(queryOptions = {}, customSettings = null) {
  const cat = loadCodeAnimCatalog(customSettings);
  if (!cat.ok) return cat;

  const q = String(queryOptions.query || queryOptions.q || '').trim().toLowerCase();
  const series = String(queryOptions.series || '').trim().toUpperCase();
  const engine = String(queryOptions.engine || '').trim();
  const stillOnly = queryOptions.stillOnly === true || queryOptions.stillOnly === 'true' || queryOptions.stillOnly === '1';
  const limit = Math.max(1, Math.min(400, Number(queryOptions.limit) || 60));
  const offset = Math.max(0, Number(queryOptions.offset) || 0);

  let list = cat.entries;
  if (series && series !== 'ALL') {
    list = list.filter((e) => e.series.toUpperCase() === series);
  }
  if (engine && engine !== 'all') {
    list = list.filter((e) => e.primaryEngine === engine || e.secondaryEngines.includes(engine));
  }
  if (stillOnly) {
    list = list.filter((e) => e.hasStill);
  }
  if (q) {
    const tokens = q.split(/\s+/).filter(Boolean);
    list = list.filter((e) => {
      const hay = `${e.id} ${e.name} ${e.en} ${e.cat} ${e.desc} ${e.fit} ${e.tags.join(' ')} ${e.primaryPlugin}`.toLowerCase();
      return tokens.every((tk) => hay.includes(tk));
    });
  }

  return {
    ok: true,
    installed: true,
    rootDir: cat.rootDir,
    fySkill: getFySkillStatus(customSettings),
    stats: cat.stats,
    meta: cat.meta,
    totalMatched: list.length,
    offset,
    limit,
    entries: list.slice(offset, offset + limit),
  };
}

function extractVariables(text) {
  const vars = [];
  const seen = new Set();
  const re = /\{\{([^}]+)\}\}|\[([^\]\n]{1,40})\]/g;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) {
    const raw = (m[1] || m[2] || '').trim();
    if (!raw || /^https?:\/\//i.test(raw) || raw.startsWith('demos/')) continue;
    if (!seen.has(raw)) {
      seen.add(raw);
      vars.push(raw);
    }
    if (vars.length >= 12) break;
  }
  return vars;
}

function extractPromptBodyFromMarkdown(md) {
  const text = String(md || '');
  const idx = text.search(/^##\s*风格提示词/m);
  if (idx >= 0) {
    return text.slice(idx).replace(/^##\s*风格提示词\s*\r?\n/, '').trim();
  }
  return text.trim();
}

export function getCodeAnimStyleDetail(id, customSettings = null) {
  const cat = loadCodeAnimCatalog(customSettings);
  if (!cat.ok) return cat;

  const key = String(id || '').trim().toUpperCase();
  const raw = cat.rawById.get(key);
  if (!raw) {
    return { ok: false, error: `未找到编号为 ${id} 的代码动画风格` };
  }
  const entry = enrichEntry(raw);
  const match = SERIES_PLUGIN_MATCH[entry.series] || SERIES_PLUGIN_MATCH.M;

  let markdown = '';
  let fileAbsPath = '';
  if (entry.file) {
    const checked = resolveSafeCodeAnimFile(entry.file, customSettings);
    if (checked.ok) {
      fileAbsPath = checked.filePath;
      markdown = fs.readFileSync(checked.filePath, 'utf8');
    }
  }

  const promptText = raw.prompt || extractPromptBodyFromMarkdown(markdown);
  const variables = extractVariables(promptText);

  let helperJsPath = '';
  if (entry.series === 'AG') {
    const helperCandidate = path.join(cat.rootDir, '风格提示词', 'A-G_代码样片', '_公共函数.js');
    if (fs.existsSync(helperCandidate)) helperJsPath = helperCandidate;
  }

  return {
    ok: true,
    entry,
    match,
    fySkill: getFySkillStatus(customSettings),
    filePath: fileAbsPath,
    helperJsPath,
    prompt: promptText,
    markdown,
    variables,
    workflowHints: buildWorkflowHints(entry, match),
  };
}

function buildWorkflowHints(entry, match) {
  const hints = [
    {
      engine: 'fy-code-animation',
      title: '按俯仰代码动画 (fy-code-animation v1.0.0) 10 步导演流制作',
      command: `加载技能 fy-code-animation/SKILL.md（库根已配置），先调 art_code_anim_styles(action="audit", id="${entry.id}") 获取 SHA 与依赖检查，按「读懂全文 → 语义分镜 → 镜头/转场/动作/字体 → 四案配乐 → 阶段交付(card/still/audition/final)」执行。`,
    },
  ];
  if (match.primaryEngine === 'openmotion' || match.secondaryEngines.includes('openmotion')) {
    hints.push({
      engine: 'openmotion',
      title: '用 OpenMotion Director 生成可编辑代码动画并导出 MP4',
      command: `使用代码动画风格 [${entry.id} ${entry.name}]，调用 openmotion-director 编写确定性 HTML/Canvas/GSAP 时间轴动画，并在 OpenMotion Studio 预览后导出 1080p MP4（记得搭配配乐/音效）。`,
    });
  }
  if (match.primaryEngine === 'drawai' || match.secondaryEngines.includes('drawai')) {
    hints.push({
      engine: 'drawai',
      title: '用 DrawAI (dsh-drawai) 规划分镜或跑 MG/Remotion 管线',
      command: `参考代码动画风格 [${entry.id} ${entry.name}]，先在 DrawAI 用 art_drawai_templates(action="create", template="storyboard") 排分镜，再用 art_drawai_motion / art_drawai_audio 对齐节拍并渲染。`,
    });
  }
  if (match.primaryEngine === 'geminiWeb' || match.secondaryEngines.includes('geminiWeb') || match.primaryEngine === 'googleFlow') {
    hints.push({
      engine: 'googleFlow',
      title: '用 Gemini Image / ComfyUI 定关键帧 + Google Flow Veo / Flow Music 成片',
      command: `采用风格 [${entry.id} ${entry.name}] 的色彩与构图描述：先用 art_gemini_image 或 ComfyUI 出首帧，再用 art_flow_video(veo-lite 试错 → veo-fast 出片)，配 art_flow_music / art_gemini_music 补足音轨。`,
    });
  }
  return hints;
}

export function composeCodeAnimBrief({ ids = [], topic = '', duration = 20, aspect = '16:9', withAudio = true, phase = 'card' } = {}, customSettings = null) {
  const cat = loadCodeAnimCatalog(customSettings);
  if (!cat.ok) return cat;

  const fySkill = getFySkillStatus(customSettings);
  const validPhase = ['card', 'still', 'audition', 'final'].includes(String(phase || '').toLowerCase())
    ? String(phase).toLowerCase()
    : 'card';

  const idList = (Array.isArray(ids) ? ids : String(ids || '').split(/[\s,，]+/))
    .map((x) => String(x || '').trim().toUpperCase())
    .filter(Boolean);

  if (!idList.length) {
    return { ok: false, error: '请至少提供一个风格编号（例如 ["A1", "M3", "V11"]）' };
  }

  const details = [];
  const missing = [];
  for (const id of idList) {
    const d = getCodeAnimStyleDetail(id, customSettings);
    if (d.ok) details.push(d);
    else missing.push(id);
  }

  const engineCounts = {};
  for (const d of details) {
    const eng = d.match.primaryEngine;
    engineCounts[eng] = (engineCounts[eng] || 0) + 1;
  }
  const recommendedEngine =
    Object.entries(engineCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'openmotion';

  const hasLemoSeries = details.some((d) => d.entry.series === 'L');
  const lines = [
    `# 代码动画创作任务单（俯仰代码动画 · fy-code-animation v1.0.0）`,
    `- 主题：${topic || '{{填写你的核心主题/文案}}'}`,
    `- 规格：${aspect}，约 ${duration} 秒，${withAudio ? '需要配乐与关键动作音效（四案不同编配：Flow Music / Lyria / ACE-Step，响度 -14 LUFS）' : '静音版'}`,
    `- 交付阶段（phase）：\`${validPhase}\`${validPhase === 'card' ? '（仅交任务卡与分镜/音乐方案，不渲染视频或生成媒体）' : ''}`,
    `- 技能入口：\`${fySkill.skillMdPath || fySkill.skillDir}\`（库根：\`${cat.rootDir}\`）`,
    `- 推荐主执行引擎：${recommendedEngine}（建议配合 OpenMotion Studio 预览导出 MP4，必要时用 DrawAI 排分镜/节拍）`,
    `- 导演流纪律：严格按 \`SKILL.md\` 10 步顺序执行（理解全文 → 语义分段 → 选画风并完整阅读 → 视听分镜 → 四案差异化音乐 → 确定性渲染与自检），拒绝“逐句贴卡的 PPT”。`,
    `- 已选风格（${details.length} 种）：${details.map((d) => `${d.entry.id} ${d.entry.name}`).join(' → ')}`,
  ];
  if (hasLemoSeries) {
    lines.push(`- L 系列依赖核查提醒：已选风格含 L 系列（如 L36），请先执行 \`art_code_anim_styles(action="audit", id="...")\` 记录 DEMO/脚本缺项，禁止悄悄替换成普通网格。`);
  }
  lines.push('');

  details.forEach((d, i) => {
    lines.push(`## 第 ${i + 1} 段 · ${d.entry.id} ${d.entry.name}（${d.entry.cat || d.entry.series}）`);
    if (d.entry.fit) lines.push(`- 适用：${d.entry.fit}`);
    lines.push(`- 推荐插件：${d.match.primaryPlugin}`);
    lines.push(`- 源文件：${d.filePath}`);
    lines.push('');
    lines.push(d.prompt.slice(0, 2600));
    lines.push('');
  });

  return {
    ok: true,
    phase: validPhase,
    fySkill,
    recommendedEngine,
    selectedCount: details.length,
    missing,
    styles: details.map((d) => ({
      id: d.entry.id,
      name: d.entry.name,
      series: d.entry.series,
      primaryEngine: d.match.primaryEngine,
      primaryPlugin: d.match.primaryPlugin,
      filePath: d.filePath,
    })),
    brief: lines.join('\n'),
  };
}

export function resolveSafeCodeAnimFile(relPath, customSettings = null) {
  const rootDir = resolveCodeAnimDir(customSettings);
  const raw = String(relPath || '').trim();
  if (!raw || raw.includes('\0')) return { ok: false, status: 400, error: 'Missing or invalid path' };
  if (!fs.existsSync(rootDir)) return { ok: false, status: 404, error: 'Code animation root dir not found' };

  const canonicalRoot = fs.realpathSync(rootDir);
  const candidate = path.resolve(canonicalRoot, raw);
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  if (!norm(candidate).startsWith(norm(canonicalRoot) + path.sep)) {
    return { ok: false, status: 403, error: 'Path escapes code animation root directory' };
  }
  if (!fs.existsSync(candidate)) return { ok: false, status: 404, error: 'File not found' };

  const realCandidate = fs.realpathSync(candidate);
  if (!norm(realCandidate).startsWith(norm(canonicalRoot) + path.sep)) {
    return { ok: false, status: 403, error: 'Symlink escapes code animation root directory' };
  }
  const st = fs.statSync(realCandidate);
  if (!st.isFile()) return { ok: false, status: 403, error: 'Not a file' };

  const ext = path.extname(realCandidate).toLowerCase();
  const contentType = MIME_MAP[ext];
  if (!contentType) return { ok: false, status: 403, error: `Unsupported file type: ${ext}` };

  return { ok: true, filePath: realCandidate, contentType, byteLength: st.size };
}
