import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandTilde, getDataRoot, getDefaultPicRoot, loadSettings, PLUGIN_ROOT, resolveExecutableOnPath } from './settings-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let cachedLib = null;

function parseDrawAiSemver(ver) {
  const m = String(ver || '0.0.0').match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
}

function cmpDrawAiSemverDesc(a, b) {
  const va = parseDrawAiSemver(a);
  const vb = parseDrawAiSemver(b);
  for (let i = 0; i < 3; i++) {
    if (vb[i] !== va[i]) return vb[i] - va[i];
  }
  return 0;
}

export function resolveDrawAiRoot(customSettings = null) {
  const s = customSettings || loadSettings();
  const rawCfg = s?.drawai?.root || s?.drawai?.repoRoot || process.env.DSH_DRAWAI_ROOT || '';
  const configured = rawCfg ? path.resolve(expandTilde(rawCfg)) : '';
  if (configured && fs.existsSync(path.join(configured, 'lib', 'canvas-format.js'))) {
    return configured;
  }
  const bundled = path.join(PLUGIN_ROOT, 'vendor', 'dsh-drawai');
  if (fs.existsSync(path.join(bundled, 'lib', 'canvas-format.js'))) {
    return bundled;
  }
  return bundled;
}

export function resolveDrawAiWorkspace(customSettings = null) {
  const s = customSettings || loadSettings();
  const dir = path.resolve(expandTilde(s?.drawai?.workspaceDir || process.env.DRAWAI_WORKSPACE_DIR || path.join(getDefaultPicRoot(), 'drawai')));
  if (!fs.existsSync(dir)) {
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  }
  return dir;
}

export async function loadDrawAiLib(customSettings = null) {
  const root = resolveDrawAiRoot(customSettings);
  if (cachedLib && cachedLib.root === root) return cachedLib;
  const libDir = path.join(root, 'lib');
  if (!fs.existsSync(path.join(libDir, 'canvas-format.js'))) {
    return null;
  }

  let version = '0.4.9';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    if (pkg?.version) version = String(pkg.version);
  } catch {}

  const toUrl = (rel) => `file:///${path.join(libDir, rel).replace(/\\/g, '/')}`;
  const optImport = async (rel) => {
    const fp = path.join(libDir, rel);
    if (!fs.existsSync(fp)) return null;
    try { return await import(toUrl(rel)); } catch { return null; }
  };
  const [
    canvasFormat,
    styleKernel,
    svgExport,
    docCore,
    motionLib,
    shotcardCore,
    mgstyleCore,
    rasterMod,
    traceMod,
    themeMod,
    mxfileMod,
    videoRuntimeMod,
    assetPackMod,
    styleRefMod,
    beatsMod,
    motionCore,
    motionProject,
    motionPlanner,
    motionAgentTools,
  ] = await Promise.all([
    import(toUrl('canvas-format.js')),
    import(toUrl('style-kernel.js')),
    import(toUrl('svg-export.js')),
    import(toUrl('document-core.js')),
    import(toUrl('motion-library.js')),
    import(toUrl('shotcard-core.js')),
    import(toUrl('mgstyle-core.js')),
    import(toUrl('raster.js')),
    import(toUrl('trace-image.js')),
    import(toUrl('motion/theme.js')),
    import(toUrl('mxfile.js')),
    import(toUrl('motion/video-runtime.js')),
    import(toUrl('motion/asset-pack.js')),
    import(toUrl('motion/style-reference-store.js')),
    import(toUrl('motion/beats.js')),
    optImport('motion-core.js'),
    optImport('motion-project.js'),
    optImport('motion-planner.js'),
    optImport('motion-agent-tools.js'),
  ]);

  const wbScript = path.join(root, 'skills', 'workbuddy', 'scripts', 'bin', 'wb.mjs');

  cachedLib = {
    root,
    version,
    libDir,
    canvasFormat,
    styleKernel,
    svgExport,
    docCore,
    motionLib,
    shotcardCore,
    mgstyleCore,
    rasterMod,
    traceMod,
    themeMod,
    mxfileMod,
    contentHash: mxfileMod.contentHash,
    videoRuntimeMod,
    assetPackMod,
    styleRefMod,
    beatsMod,
    motionCore,
    motionProject,
    motionPlanner,
    motionAgentTools,
    wbScript,
  };
  return cachedLib;
}

// In-memory Undo / Redo history stack per file path
const undoStacks = new Map();
const redoStacks = new Map();

export function pushUndoSnapshot(filePath, text) {
  const norm = path.resolve(filePath).toLowerCase();
  if (!undoStacks.has(norm)) undoStacks.set(norm, []);
  const stack = undoStacks.get(norm);
  stack.push({ text, time: Date.now() });
  if (stack.length > 20) stack.shift();
  if (redoStacks.has(norm)) redoStacks.get(norm).length = 0;
}

export function popUndoSnapshot(filePath, currentText) {
  const norm = path.resolve(filePath).toLowerCase();
  const stack = undoStacks.get(norm);
  if (!stack || stack.length === 0) return null;
  const snap = stack.pop();
  if (!redoStacks.has(norm)) redoStacks.set(norm, []);
  redoStacks.get(norm).push({ text: currentText, time: Date.now() });
  return snap.text;
}

export function popRedoSnapshot(filePath, currentText) {
  const norm = path.resolve(filePath).toLowerCase();
  const stack = redoStacks.get(norm);
  if (!stack || stack.length === 0) return null;
  const snap = stack.pop();
  if (!undoStacks.has(norm)) undoStacks.set(norm, []);
  undoStacks.get(norm).push({ text: currentText, time: Date.now() });
  return snap.text;
}

export function resolveSafeDrawAiDocPath(rawDoc, customSettings = null, opts = {}) {
  const ws = resolveDrawAiWorkspace(customSettings);
  const raw = String(rawDoc || '').trim();
  if (!raw || raw.includes('\0')) {
    return { ok: false, status: 400, error: 'Document path is empty or invalid' };
  }
  const candidate = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(ws, raw);
  const canonicalRoot = fs.existsSync(ws) ? fs.realpathSync(ws) : ws;
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

  const checkInsideRoot = (targetPath, rootPath) => {
    const nt = norm(targetPath);
    const nr = norm(rootPath);
    return nt === nr || nt.startsWith(nr + path.sep);
  };

  let inside = checkInsideRoot(candidate, canonicalRoot);
  if (!inside && opts.allowProjectWorkspace) {
    const projectRoot = path.resolve(process.cwd());
    const canonicalPrj = fs.existsSync(projectRoot) ? fs.realpathSync(projectRoot) : projectRoot;
    inside = checkInsideRoot(candidate, canonicalPrj);
  }
  if (!inside) {
    return { ok: false, status: 403, error: `Document path escapes allowed workspace (${ws})` };
  }
  if (!opts.allowAnyExt && !/\.(drawai|drawio)$/i.test(candidate)) {
    return { ok: false, status: 400, error: 'Document path must end with .drawai or .drawio' };
  }

  // Reject broken symlinks and resolve realpathSync on file or nearest existing parent
  try {
    const lst = fs.lstatSync(candidate);
    if (lst.isSymbolicLink() && !fs.existsSync(candidate)) {
      return { ok: false, status: 403, error: 'Broken symlink rejected' };
    }
  } catch {}

  let probe = candidate;
  while (probe && !fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  if (probe && fs.existsSync(probe)) {
    const realProbe = fs.realpathSync(probe);
    let realInside = checkInsideRoot(realProbe, canonicalRoot);
    if (!realInside && opts.allowProjectWorkspace) {
      const projectRoot = path.resolve(process.cwd());
      const canonicalPrj = fs.existsSync(projectRoot) ? fs.realpathSync(projectRoot) : projectRoot;
      realInside = checkInsideRoot(realProbe, canonicalPrj);
    }
    if (!realInside) {
      return { ok: false, status: 403, error: 'Symlink escapes allowed DrawAI workspace' };
    }
  }

  return { ok: true, filePath: candidate, workspace: ws };
}

function buildDrawAiNodeStyle(styleKernel, baseStyle, op = {}) {
  let out = baseStyle ?? styleKernel.DEFAULT_NODE_STYLE;
  if (typeof op.shape === 'string' && Object.hasOwn(styleKernel.NODE_SHAPE_STYLE, op.shape)) {
    out = styleKernel.styleWithNodeShape(out, op.shape);
  }
  if (op.svg !== undefined) {
    if (op.svg === null) out = styleKernel.styleWithoutSvgMarkup(out);
    else if (typeof op.svg === 'string') out = styleKernel.styleWithSvgMarkup(out, op.svg, '0');
  }
  if (typeof op.color === 'string' && op.color.trim()) {
    out = styleKernel.styleWithColorName(out, op.color.trim());
  }
  if (typeof op.style === 'string' && op.style.trim()) {
    const raw = op.style.trim();
    if (raw.includes('=') || raw.includes(';')) {
      const m = /^style=(blue|green|orange|yellow|red|purple|grey|plain)$/i.exec(raw);
      if (m) out = styleKernel.styleWithColorName(out, m[1].toLowerCase());
      else out = styleKernel.formatStyle({ ...styleKernel.parseStyle(out), ...styleKernel.parseStyle(raw) });
    } else {
      out = styleKernel.styleWithColorName(out, raw);
    }
  }
  if (op.fontSize !== undefined) {
    out = styleKernel.stylePatch(out, { fontSize: op.fontSize === null ? null : String(op.fontSize) });
  }
  if (typeof op.fontColor === 'string') {
    const isPal = styleKernel.PALETTE.some((p) => p.name === op.fontColor);
    out = isPal ? styleKernel.styleWithTextColorName(out, op.fontColor) : styleKernel.stylePatch(out, { fontColor: op.fontColor });
  }
  if (op.keys && typeof op.keys === 'object' && !Array.isArray(op.keys)) {
    out = styleKernel.stylePatch(out, op.keys);
  }
  return out;
}

function buildDrawAiEdgeStyle(styleKernel, baseStyle, op = {}) {
  let out = baseStyle ?? styleKernel.DEFAULT_EDGE_STYLE;
  if (typeof op.dash === 'string') out = styleKernel.styleWithDash(out, op.dash);
  if (typeof op.arrow === 'string') out = styleKernel.styleWithArrow(out, op.arrow);
  if (typeof op.line === 'string') out = styleKernel.styleWithLineKind(out, op.line);
  if (typeof op.exit === 'string' || op.exit === null) out = styleKernel.styleWithSide(out, 'source', op.exit);
  if (typeof op.entry === 'string' || op.entry === null) out = styleKernel.styleWithSide(out, 'target', op.entry);
  if (typeof op.avoid === 'boolean') out = styleKernel.styleWithAvoid(out, op.avoid);
  if (typeof op.color === 'string') {
    const p = styleKernel.PALETTE.find((x) => x.name === op.color);
    out = styleKernel.stylePatch(out, { strokeColor: p ? (p.name === 'plain' ? null : p.stroke) : op.color });
  }
  if (typeof op.style === 'string' && op.style.trim()) {
    const raw = op.style.trim();
    if (raw.includes('=') || raw.includes(';')) {
      out = styleKernel.formatStyle({ ...styleKernel.parseStyle(out), ...styleKernel.parseStyle(raw) });
    } else {
      const p = styleKernel.PALETTE.find((x) => x.name === raw);
      if (p) out = styleKernel.stylePatch(out, { strokeColor: p.name === 'plain' ? null : p.stroke });
    }
  }
  if (op.fontSize !== undefined) {
    out = styleKernel.stylePatch(out, { fontSize: op.fontSize === null ? null : String(op.fontSize) });
  }
  if (typeof op.fontColor === 'string') {
    const isPal = styleKernel.PALETTE.some((p) => p.name === op.fontColor);
    out = isPal ? styleKernel.styleWithTextColorName(out, op.fontColor) : styleKernel.stylePatch(out, { fontColor: op.fontColor });
  }
  if (op.keys && typeof op.keys === 'object' && !Array.isArray(op.keys)) {
    out = styleKernel.stylePatch(out, op.keys);
  }
  return out;
}

// Default template definitions
export const DRAWAI_TEMPLATES = {
  blank: {
    id: 'blank',
    name: '空白画布',
    description: '完全从零开始的空白可编辑画布',
    nodes: [],
    edges: [],
  },
  architecture: {
    id: 'architecture',
    name: '系统分层架构图',
    description: '客户端 · 网关 · 微服务 · 数据存储四层工业级架构',
    nodes: [
      { id: 'client_layer', label: '客户端展现层\n(React Web · 移动端 · Antigravity AUX)', shape: 'stadium', style: 'style=blue', x: 80, y: 40, w: 320, h: 56 },
      { id: 'gateway_layer', label: 'API 网关与接入层\n(认证鉴权 · 路由分发 · 速率限制)', shape: 'rect', style: 'style=purple', x: 80, y: 140, w: 320, h: 56 },
      { id: 'core_service', label: '核心业务微服务群\n(画图协同 · 模型调度 · 工作流编排)', shape: 'rect', style: 'style=green', x: 80, y: 240, w: 320, h: 56 },
      { id: 'data_storage', label: '数据与缓存层\n(PostgreSQL · Redis · 本地媒体库)', shape: 'cylinder', style: 'style=orange', x: 80, y: 340, w: 320, h: 56 },
    ],
    edges: [
      { id: 'e1', from: 'client_layer', to: 'gateway_layer', label: 'HTTPS / WSS' },
      { id: 'e2', from: 'gateway_layer', to: 'core_service', label: 'gRPC / JSON-RPC' },
      { id: 'e3', from: 'core_service', to: 'data_storage', label: 'SQL / Key-Value' },
    ],
  },
  flow: {
    id: 'flow',
    name: '用户认证流程图',
    description: '输入凭据 → 校验 → 成功授权 / 失败重试',
    nodes: [
      { id: 'start', label: '用户登录入口', shape: 'stadium', style: 'style=green', x: 120, y: 40, w: 160, h: 50 },
      { id: 'input', label: '输入账号密码 / SSO', shape: 'rect', style: 'style=plain', x: 120, y: 130, w: 160, h: 50 },
      { id: 'check', label: '凭据校验通过?', shape: 'diamond', style: 'style=yellow', x: 120, y: 220, w: 160, h: 64 },
      { id: 'home', label: '进入工作室首页', shape: 'rect', style: 'style=blue', x: 120, y: 330, w: 160, h: 50 },
      { id: 'retry', label: '提示错误并重试', shape: 'rounded', style: 'style=red', x: 330, y: 227, w: 140, h: 50 },
    ],
    edges: [
      { id: 'e1', from: 'start', to: 'input' },
      { id: 'e2', from: 'input', to: 'check' },
      { id: 'e3', from: 'check', to: 'home', label: '是' },
      { id: 'e4', from: 'check', to: 'retry', label: '否', style: 'dashed=1;strokeColor=#d9423f' },
      { id: 'e5', from: 'retry', to: 'input', label: '返回重试', style: 'dashed=1;edgeStyle=orthogonalEdgeStyle' },
    ],
  },
  storyboard: {
    id: 'storyboard',
    name: '动效短片四分镜',
    description: '开场引入 → 核心痛点 → 解决方案 → 行动号召 (CTA)',
    nodes: [
      { id: 'shot1', label: '镜头 1 · 0~3s\n【开场】极简品牌 Logo 展开，微粒聚拢', shape: 'rounded', style: 'style=purple', x: 60, y: 60, w: 220, h: 70 },
      { id: 'shot2', label: '镜头 2 · 3~7s\n【痛点】多软件来回切换卡顿，杂乱工作台', shape: 'rounded', style: 'style=orange', x: 320, y: 60, w: 220, h: 70 },
      { id: 'shot3', label: '镜头 3 · 7~11s\n【高潮】一站式全能工作台流光切入，自动编排', shape: 'rounded', style: 'style=green', x: 580, y: 60, w: 220, h: 70 },
      { id: 'shot4', label: '镜头 4 · 11~15s\n【结尾】标语与行动号召 (CTA)，光晕收束', shape: 'rounded', style: 'style=blue', x: 840, y: 60, w: 220, h: 70 },
    ],
    edges: [
      { id: 'e1', from: 'shot1', to: 'shot2', label: '切镜 3.0s' },
      { id: 'e2', from: 'shot2', to: 'shot3', label: '转场 7.0s' },
      { id: 'e3', from: 'shot3', to: 'shot4', label: '定格 11.0s' },
    ],
  },
  mindmap: {
    id: 'mindmap',
    name: '全能艺术设计思维导图',
    description: '核心主题向外发散的思维分支结构',
    nodes: [
      { id: 'core', label: '综合艺术创作\\n核心体系', shape: 'ellipse', style: 'style=purple', x: 260, y: 160, w: 140, h: 80 },
      { id: 'b1', label: '矢量图形\n(DrawAI · VTracer)', shape: 'rounded', style: 'style=blue', x: 60, y: 60, w: 140, h: 56 },
      { id: 'b2', label: '像素工坊\n(手写 · 6指标质检)', shape: 'rounded', style: 'style=orange', x: 460, y: 60, w: 140, h: 56 },
      { id: 'b3', label: '动效时间轴\n(OpenMotion · Remotion)', shape: 'rounded', style: 'style=green', x: 60, y: 280, w: 140, h: 56 },
      { id: 'b4', label: '多模态生成\n(Gemini · Flow · ComfyUI)', shape: 'rounded', style: 'style=red', x: 460, y: 280, w: 140, h: 56 },
    ],
    edges: [
      { id: 'e1', from: 'core', to: 'b1' },
      { id: 'e2', from: 'core', to: 'b2' },
      { id: 'e3', from: 'core', to: 'b3' },
      { id: 'e4', from: 'core', to: 'b4' },
    ],
  },
};

// Helper: Auto-layout nodes in memory when layout is requested
export function runSimpleAutoLayout(doc, mode = 'dagre-tb') {
  const nodes = doc.nodes || [];
  if (nodes.length === 0) return;
  const DEFAULT_W = 160;
  const DEFAULT_H = 60;
  const GAP_PRIMARY = 80;
  const GAP_CROSS = 40;

  if (mode === 'grid') {
    const cols = Math.max(1, Math.round(Math.sqrt(nodes.length)));
    nodes.forEach((n, idx) => {
      n.x = (idx % cols) * (DEFAULT_W + GAP_CROSS) + 40;
      n.y = Math.floor(idx / cols) * (DEFAULT_H + GAP_CROSS) + 40;
    });
    return;
  }

  const isTb = mode === 'dagre-tb';
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const inDegree = new Map(nodes.map((n) => [n.id, 0]));
  const adj = new Map(nodes.map((n) => [n.id, []]));

  for (const e of doc.edges || []) {
    if (nodeMap.has(e.from) && nodeMap.has(e.to) && e.from !== e.to) {
      adj.get(e.from).push(e.to);
      inDegree.set(e.to, (inDegree.get(e.to) || 0) + 1);
    }
  }

  // Assign layers via topological traversal
  const layers = [];
  let currentLayer = nodes.filter((n) => inDegree.get(n.id) === 0).map((n) => n.id);
  if (currentLayer.length === 0) currentLayer = [nodes[0].id];
  const visited = new Set(currentLayer);
  layers.push(currentLayer);

  while (visited.size < nodes.length) {
    const nextLayer = [];
    for (const id of currentLayer) {
      for (const nxt of adj.get(id) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          nextLayer.push(nxt);
        }
      }
    }
    if (nextLayer.length === 0) {
      const remaining = nodes.find((n) => !visited.has(n.id));
      if (remaining) {
        visited.add(remaining.id);
        nextLayer.push(remaining.id);
      } else {
        break;
      }
    }
    layers.push(nextLayer);
    currentLayer = nextLayer;
  }

  // Layout positions
  let primaryOffset = 40;
  for (const layer of layers) {
    const totalCross = layer.length * DEFAULT_W + (layer.length - 1) * GAP_CROSS;
    let crossOffset = Math.max(40, (800 - totalCross) / 2);
    for (const id of layer) {
      const n = nodeMap.get(id);
      if (n) {
        if (isTb) {
          n.x = Math.round(crossOffset);
          n.y = Math.round(primaryOffset);
        } else {
          n.x = Math.round(primaryOffset);
          n.y = Math.round(crossOffset);
        }
        crossOffset += (Number(n.w) || DEFAULT_W) + GAP_CROSS;
      }
    }
    primaryOffset += (isTb ? DEFAULT_H : DEFAULT_W) + GAP_PRIMARY;
  }
}

// ── Bridge Handlers ─────────────────────────────────────────────────────────

export async function getDrawAiStatus(customSettings = null) {
  const lib = await loadDrawAiLib(customSettings);
  const root = resolveDrawAiRoot(customSettings);
  const ws = resolveDrawAiWorkspace(customSettings);
  const s = customSettings || loadSettings();

  const installed = Boolean(lib && lib.canvasFormat);
  let docCount = 0;
  let lastDoc = null;

  try {
    if (fs.existsSync(ws)) {
      const files = fs.readdirSync(ws).filter((f) => /\.(drawai|drawio)$/i.test(f));
      docCount = files.length;
      if (files.length > 0) {
        const stats = files.map((f) => ({ name: f, mtime: fs.statSync(path.join(ws, f)).mtimeMs }));
        stats.sort((a, b) => b.mtime - a.mtime);
        lastDoc = stats[0].name;
      }
    }
  } catch {}

  const ffmpegPath =
    (s.artStudio?.ffmpegPath ? expandTilde(s.artStudio.ffmpegPath) : '') ||
    process.env.DRAWAI_FFMPEG_PATH ||
    resolveExecutableOnPath('ffmpeg', [path.join(getDataRoot(), 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')]) ||
    '';
  const hasFfmpeg = Boolean(ffmpegPath && fs.existsSync(ffmpegPath));
  const hasEdge = fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe');
  const hasChrome = fs.existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe') || fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  const hasCustomChrome = Boolean(process.env.DRAWAI_CHROME_PATH && fs.existsSync(process.env.DRAWAI_CHROME_PATH));
  const hasWb = Boolean(lib?.wbScript && fs.existsSync(lib.wbScript));

  let videoRuntime = false;
  let assets = false;
  let styleFrames = false;
  if (installed) {
    try { videoRuntime = Boolean(lib.videoRuntimeMod?.videoRuntimeState?.().ready); } catch {}
    try { assets = Boolean(lib.assetPackMod?.assetsState?.().ready); } catch {}
    try {
      const parent = lib.styleRefMod?.styleReferenceParent?.();
      styleFrames = Boolean(parent && lib.styleRefMod?.findStyleReferenceCollection?.(parent));
    } catch {}
  }

  const lowerRoot = root.toLowerCase();
  const source = lowerRoot.includes('vendor') ? 'bundled' : lowerRoot.includes('node_modules') ? 'npm' : 'custom';

  return {
    ok: true,
    installed,
    version: lib?.version || '0.4.9',
    source,
    root,
    workspaceDir: ws,
    docCount,
    lastDoc,
    templates: Object.values(DRAWAI_TEMPLATES).map((t) => ({ id: t.id, name: t.name, description: t.description })),
    capabilities: {
      read: installed,
      apply: installed,
      export: installed,
      trace: installed,
      videoTrace: installed && hasFfmpeg,
      chat: false, // Composer fallback mode per Opus Blueprint §4.3 & #10
      motion: installed && hasWb,
      motionPlannerV0410: Boolean(lib?.motionPlanner && lib?.motionCore),
      motionAgentToolsV0410: Boolean(lib?.motionAgentTools),
      audio: installed && (hasFfmpeg || hasWb),
      styles: installed,
      canvasUrl: false,
    },
    runtime: {
      videoRuntime,
      assets,
      styleFrames,
      ffmpeg: hasFfmpeg,
      browser: hasEdge || hasChrome || hasCustomChrome,
    },
  };
}

export async function listDrawAiDocs(query = '', customSettings = null) {
  const ws = resolveDrawAiWorkspace(customSettings);
  const q = String(query || '').trim().toLowerCase();
  const docs = [];

  try {
    if (fs.existsSync(ws)) {
      for (const ent of fs.readdirSync(ws, { withFileTypes: true })) {
        if (!ent.isFile() || !/\.(drawai|drawio)$/i.test(ent.name)) continue;
        if (q && !ent.name.toLowerCase().includes(q)) continue;
        const full = path.join(ws, ent.name);
        const st = fs.statSync(full);
        docs.push({
          name: ent.name,
          path: full,
          format: ent.name.toLowerCase().endsWith('.drawai') ? 'drawai' : 'drawio',
          mtime: st.mtimeMs,
          size: st.size,
          pages: 1,
        });
      }
    }
  } catch {}

  docs.sort((a, b) => b.mtime - a.mtime);
  return { ok: true, count: docs.length, docs };
}

export async function newDrawAiDoc(data, customSettings = null) {
  const lib = await loadDrawAiLib(customSettings);
  if (!lib) throw new Error('DrawAI library not found');
  const s = customSettings || loadSettings();
  const ws = resolveDrawAiWorkspace(customSettings);
  const rawName = String(data?.name || '').trim();
  const templateKey = String(data?.template || s?.drawai?.defaultTemplate || 'architecture');
  const template = DRAWAI_TEMPLATES[templateKey] || DRAWAI_TEMPLATES.architecture;
  const format = String(data?.format || 'drawai').toLowerCase() === 'drawio' ? 'drawio' : 'drawai';

  let baseName = rawName || template.name;
  if (!/\.(drawai|drawio)$/i.test(baseName)) baseName += `.${format}`;
  baseName = baseName.replace(/[\\/:*?"<>|]/g, '_');

  let targetPath = path.join(ws, baseName);
  let counter = 1;
  while (fs.existsSync(targetPath)) {
    const ext = path.extname(baseName);
    const stem = path.basename(baseName, ext);
    targetPath = path.join(ws, `${stem}-${counter}${ext}`);
    counter++;
  }

  const doc = {
    version: 2,
    nodes: (template.nodes || []).map((n) => ({
      id: n.id,
      label: n.label,
      style: buildDrawAiNodeStyle(lib.styleKernel, '', n),
      x: n.x,
      y: n.y,
      w: n.w,
      h: n.h,
    })),
    edges: (template.edges || []).map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      label: e.label || '',
      style: buildDrawAiEdgeStyle(lib.styleKernel, undefined, e),
      points: e.points || [],
    })),
  };

  const built = lib.canvasFormat.buildCanvas(doc, { format, name: path.basename(targetPath) });
  fs.writeFileSync(targetPath, built.text, 'utf8');
  const revision = lib.contentHash ? lib.contentHash(built.text) : String(Date.now());

  return {
    ok: true,
    doc: {
      name: path.basename(targetPath),
      path: targetPath,
      format,
      revision,
      nodes: doc.nodes.length,
      edges: doc.edges.length,
    },
  };
}

export async function readDrawAiDoc(rawDoc, pageIndex = 0, customSettings = null) {
  const safe = resolveSafeDrawAiDocPath(rawDoc, customSettings);
  if (!safe.ok) throw new Error(safe.error);
  if (!fs.existsSync(safe.filePath)) throw new Error(`Document not found: ${safe.filePath}`);

  const lib = await loadDrawAiLib(customSettings);
  if (!lib) throw new Error('DrawAI library not found');

  const text = fs.readFileSync(safe.filePath, 'utf8');
  const parsed = lib.canvasFormat.parseCanvas(text, { page: Number(pageIndex) || 0 });
  const doc = parsed.doc || { nodes: [], edges: [] };
  const revision = doc.revision || (lib.contentHash ? lib.contentHash(text) : String(Date.now()));

  let viewBox = { x: 0, y: 0, width: 800, height: 600 };
  try {
    const exp = lib.svgExport.buildExportSvg(doc, { theme: 'light', padding: 24 });
    if (exp?.viewBox) viewBox = exp.viewBox;
  } catch {}

  const nodes = (doc.nodes || []).map((n) => {
    const shape = lib.styleKernel.reportNodeShape(n);
    const color = lib.styleKernel.colorNameFromStyle(n.style || '') || undefined;
    const x = Number(n.x) || 0;
    const y = Number(n.y) || 0;
    const w = Number(n.w) || 160;
    const h = Number(n.h) || 60;
    return {
      id: String(n.id),
      label: String(n.label || ''),
      type: shape,
      shape,
      color,
      style: String(n.style || ''),
      x,
      y,
      w,
      h,
      bbox: [x, y, w, h],
      ...(n.layer ? { layer: n.layer } : {}),
    };
  });

  const edges = (doc.edges || []).map((e) => ({
    id: String(e.id),
    from: String(e.from || ''),
    to: String(e.to || ''),
    label: String(e.label || ''),
    style: String(e.style || ''),
    dash: lib.styleKernel.dashFromStyle(e.style || ''),
    arrow: lib.styleKernel.arrowFromStyle(e.style || ''),
    points: e.points || [],
    ...(e.layer ? { layer: e.layer } : {}),
  }));

  const pageNames = parsed.pageNames || ['第 1 页'];
  const norm = path.resolve(safe.filePath).toLowerCase();

  return {
    ok: true,
    path: safe.filePath,
    name: path.basename(safe.filePath),
    format: safe.filePath.toLowerCase().endsWith('.drawai') ? 'drawai' : 'drawio',
    revision,
    pageIndex: parsed.pageIndex ?? 0,
    pageCount: parsed.pageCount ?? 1,
    pageNames,
    pages: pageNames,
    viewBox,
    nodes,
    edges,
    layers: doc.layers || [],
    notes: parsed.notes || [],
    selection: [],
    meta: doc.meta || {},
    canUndo: Boolean(undoStacks.get(norm)?.length),
    canRedo: Boolean(redoStacks.get(norm)?.length),
  };
}

export async function renderDrawAiPreview(rawDoc, pageIndex = 0, format = 'svg', customSettings = null, opts = {}) {
  const safe = resolveSafeDrawAiDocPath(rawDoc, customSettings);
  if (!safe.ok) return { ok: false, status: safe.status, error: safe.error };
  if (!fs.existsSync(safe.filePath)) return { ok: false, status: 404, error: 'Document not found' };

  const lib = await loadDrawAiLib(customSettings);
  if (!lib) return { ok: false, status: 500, error: 'DrawAI library not found' };

  const s = customSettings || loadSettings();
  const text = fs.readFileSync(safe.filePath, 'utf8');
  const parsed = lib.canvasFormat.parseCanvas(text, { page: Number(pageIndex) || 0 });
  const exported = lib.svgExport.buildExportSvg(parsed.doc, {
    theme: opts?.theme === 'dark' ? 'dark' : 'light',
    padding: 24,
  });

  if (String(format || 'svg').toLowerCase() === 'png') {
    const scale = Number(opts?.scale) || Number(s?.drawai?.exportScale) || 2;
    const png = await lib.svgExport.rasterizeSvgToPng(exported.svg, { scale });
    return { ok: true, contentType: 'image/png', body: png.png, width: png.width, height: png.height, warnings: exported.warnings };
  }

  return {
    ok: true,
    contentType: 'image/svg+xml; charset=utf-8',
    body: Buffer.from(exported.svg, 'utf8'),
    svgText: exported.svg,
    width: exported.width,
    height: exported.height,
    warnings: exported.warnings,
  };
}

export async function applyDrawAiDoc(data, customSettings = null) {
  const safe = resolveSafeDrawAiDocPath(data?.doc, customSettings);
  if (!safe.ok) return { ok: false, status: safe.status || 403, error: safe.error };
  if (!fs.existsSync(safe.filePath)) return { ok: false, status: 404, error: `Document not found: ${safe.filePath}` };

  const lib = await loadDrawAiLib(customSettings);
  if (!lib) throw new Error('DrawAI library not found');

  const text = fs.readFileSync(safe.filePath, 'utf8');
  const parsed = lib.canvasFormat.parseCanvas(text, { page: Number(data?.page) || 0 });
  const doc = parsed.doc || { nodes: [], edges: [] };
  const currentRevision = doc.revision || (lib.contentHash ? lib.contentHash(text) : '');

  if (data?.expectRevision && currentRevision && data.expectRevision !== currentRevision) {
    return {
      ok: false,
      status: 409,
      code: 'REVISION_CONFLICT',
      currentRevision,
      error: `Revision conflict: expected ${data.expectRevision}, current is ${currentRevision}`,
    };
  }

  pushUndoSnapshot(safe.filePath, text);

  const ops = Array.isArray(data?.ops) ? data.ops : [];
  const aliases = new Map();
  const resolveId = (v) => (typeof v === 'string' && aliases.has(v) ? aliases.get(v) : v);
  const diff = { added: 0, updated: 0, removed: 0 };
  const created = [];
  const changed = [];
  const removed = [];

  for (const op of ops) {
    if (!op || typeof op !== 'object') continue;
    if (op.op === 'addNode') {
      const id = op.id || `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      if (op.as) aliases.set(op.as, id);
      doc.nodes.push({
        id,
        label: op.label || '',
        style: buildDrawAiNodeStyle(lib.styleKernel, '', op),
        x: op.x !== undefined ? Number(op.x) : undefined,
        y: op.y !== undefined ? Number(op.y) : undefined,
        w: Number(op.w) || (op.shape === 'svg' ? 120 : 160),
        h: Number(op.h) || (op.shape === 'svg' ? 120 : 60),
        ...(op.layer ? { layer: String(op.layer) } : {}),
      });
      created.push({ id, type: 'node', label: op.label || '' });
      diff.added++;
    } else if (op.op === 'addEdge') {
      const id = op.id || `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      if (op.as) aliases.set(op.as, id);
      doc.edges.push({
        id,
        from: resolveId(op.from),
        to: resolveId(op.to),
        label: op.label || '',
        style: buildDrawAiEdgeStyle(lib.styleKernel, undefined, op),
        points: Array.isArray(op.points) ? op.points : [],
        ...(op.layer ? { layer: String(op.layer) } : {}),
      });
      created.push({ id, type: 'edge', label: op.label || '' });
      diff.added++;
    } else if (op.op === 'setLabel') {
      const targetIds = new Set((Array.isArray(op.ids) ? op.ids : [op.id]).map(resolveId));
      for (const n of doc.nodes) {
        if (targetIds.has(n.id)) { n.label = String(op.label ?? ''); changed.push(n.id); diff.updated++; }
      }
      for (const e of doc.edges) {
        if (targetIds.has(e.id)) { e.label = String(op.label ?? ''); changed.push(e.id); diff.updated++; }
      }
    } else if (op.op === 'setStyle') {
      const targetIds = new Set((Array.isArray(op.ids) ? op.ids : [op.id]).map(resolveId));
      for (const n of doc.nodes) {
        if (targetIds.has(n.id)) {
          n.style = buildDrawAiNodeStyle(lib.styleKernel, n.style || '', op);
          if (op.w) n.w = Number(op.w);
          if (op.h) n.h = Number(op.h);
          changed.push(n.id);
          diff.updated++;
        }
      }
      for (const e of doc.edges) {
        if (targetIds.has(e.id)) {
          e.style = buildDrawAiEdgeStyle(lib.styleKernel, e.style, op);
          if (op.clearPoints) delete e.points;
          changed.push(e.id);
          diff.updated++;
        }
      }
    } else if (op.op === 'setEdge') {
      const targetId = resolveId(op.id);
      const edge = doc.edges.find((e) => e.id === targetId);
      if (edge) {
        if (op.from !== undefined) edge.from = op.from === null ? undefined : resolveId(op.from);
        if (op.to !== undefined) edge.to = op.to === null ? undefined : resolveId(op.to);
        if (Array.isArray(op.points)) edge.points = op.points;
        changed.push(edge.id);
        diff.updated++;
      }
    } else if (op.op === 'move') {
      const targetIds = new Set((Array.isArray(op.ids) ? op.ids : [op.id]).map(resolveId));
      const dx = Number(op.dx) || 0;
      const dy = Number(op.dy) || 0;
      for (const n of doc.nodes) {
        if (targetIds.has(n.id)) {
          n.x = op.x !== undefined ? Number(op.x) : (Number(n.x) || 0) + dx;
          n.y = op.y !== undefined ? Number(op.y) : (Number(n.y) || 0) + dy;
          changed.push(n.id);
          diff.updated++;
        }
      }
    } else if (op.op === 'duplicate') {
      const targetIds = (Array.isArray(op.ids) ? op.ids : [op.id]).map(resolveId);
      const dx = Number.isFinite(Number(op.dx)) ? Number(op.dx) : 20;
      const dy = Number.isFinite(Number(op.dy)) ? Number(op.dy) : 20;
      const remap = new Map();
      for (const tid of targetIds) {
        const src = doc.nodes.find((n) => n.id === tid);
        if (!src) continue;
        const nid = `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        remap.set(src.id, nid);
        if (op.as && targetIds.length === 1) aliases.set(op.as, nid);
        doc.nodes.push({ ...JSON.parse(JSON.stringify(src)), id: nid, x: (Number(src.x) || 0) + dx, y: (Number(src.y) || 0) + dy });
        created.push({ id: nid, type: 'node', label: src.label || '' });
        diff.added++;
      }
      if (op.withEdges !== false) {
        for (const e of [...doc.edges]) {
          if (remap.has(e.from) && remap.has(e.to)) {
            const eid = `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
            doc.edges.push({ ...JSON.parse(JSON.stringify(e)), id: eid, from: remap.get(e.from), to: remap.get(e.to) });
            created.push({ id: eid, type: 'edge', label: e.label || '' });
            diff.added++;
          }
        }
      }
    } else if (op.op === 'order') {
      const targetIds = (Array.isArray(op.ids) ? op.ids : [op.id]).map(resolveId);
      const set = new Set(targetIds);
      const picked = doc.nodes.filter((n) => set.has(n.id));
      if (picked.length) {
        const rest = doc.nodes.filter((n) => !set.has(n.id));
        doc.nodes = op.to === 'back' ? [...picked, ...rest] : [...rest, ...picked];
        changed.push(...targetIds);
        diff.updated += picked.length;
      }
    } else if (op.op === 'remove') {
      const targetIds = new Set((Array.isArray(op.ids) ? op.ids : [op.id]).map(resolveId));
      const beforeN = doc.nodes.length;
      const beforeE = doc.edges.length;
      doc.nodes = doc.nodes.filter((n) => !targetIds.has(n.id));
      doc.edges = doc.edges.filter((e) => !targetIds.has(e.id) && !targetIds.has(e.from) && !targetIds.has(e.to));
      for (const tid of targetIds) removed.push(tid);
      diff.removed += Math.max(0, beforeN - doc.nodes.length) + Math.max(0, beforeE - doc.edges.length);
    }
  }

  // Place nodes lacking coordinates; run layout if explicitly requested
  if (data?.layout && data.layout !== 'none') {
    runSimpleAutoLayout(doc, data.layout);
  } else {
    let slot = 0;
    for (const n of doc.nodes) {
      if (!Number.isFinite(Number(n.x))) n.x = 60 + (slot % 4) * 200;
      if (!Number.isFinite(Number(n.y))) n.y = 60 + Math.floor(slot / 4) * 100;
      slot++;
    }
  }

  const applied = lib.canvasFormat.applyCanvas(text, doc, { page: Number(data?.page) || 0 });
  fs.writeFileSync(safe.filePath, applied.text, 'utf8');
  const nextRevision = lib.contentHash ? lib.contentHash(applied.text) : String(Date.now());

  return {
    ok: true,
    path: safe.filePath,
    prevRevision: currentRevision,
    revision: nextRevision,
    nodeCount: doc.nodes.length,
    edgeCount: doc.edges.length,
    diff,
    created,
    changed,
    removed,
  };
}

export async function undoDrawAiDoc(data, customSettings = null) {
  const safe = resolveSafeDrawAiDocPath(data?.doc, customSettings);
  if (!safe.ok) return { ok: false, status: safe.status || 403, error: safe.error };
  if (!fs.existsSync(safe.filePath)) return { ok: false, status: 404, error: 'Document not found' };
  const lib = await loadDrawAiLib(customSettings);
  const currentText = fs.readFileSync(safe.filePath, 'utf8');
  const previousText = popUndoSnapshot(safe.filePath, currentText);
  if (!previousText) return { ok: false, code: 'NO_HISTORY', error: '无可撤销的历史记录' };
  fs.writeFileSync(safe.filePath, previousText, 'utf8');
  const revision = lib?.contentHash ? lib.contentHash(previousText) : String(Date.now());
  return { ok: true, path: safe.filePath, revision, message: '已撤销上一轮改动' };
}

export async function redoDrawAiDoc(data, customSettings = null) {
  const safe = resolveSafeDrawAiDocPath(data?.doc, customSettings);
  if (!safe.ok) return { ok: false, status: safe.status || 403, error: safe.error };
  if (!fs.existsSync(safe.filePath)) return { ok: false, status: 404, error: 'Document not found' };
  const lib = await loadDrawAiLib(customSettings);
  const currentText = fs.readFileSync(safe.filePath, 'utf8');
  const nextText = popRedoSnapshot(safe.filePath, currentText);
  if (!nextText) return { ok: false, code: 'NO_HISTORY', error: '无可重做的历史记录' };
  fs.writeFileSync(safe.filePath, nextText, 'utf8');
  const revision = lib?.contentHash ? lib.contentHash(nextText) : String(Date.now());
  return { ok: true, path: safe.filePath, revision, message: '已重做改动' };
}

export async function exportDrawAiDoc(data, customSettings = null) {
  const safe = resolveSafeDrawAiDocPath(data?.doc, customSettings);
  if (!safe.ok) throw new Error(safe.error);
  const format = String(data?.format || 'svg').toLowerCase() === 'png' ? 'png' : 'svg';
  const rendered = await renderDrawAiPreview(safe.filePath, data?.page || 0, format, customSettings, {
    scale: data?.scale,
    theme: data?.theme,
  });
  if (!rendered.ok) throw new Error(rendered.error || 'Export failed');

  const ws = resolveDrawAiWorkspace(customSettings);
  const baseName = path.basename(safe.filePath, path.extname(safe.filePath));
  let outFile = path.join(ws, `${baseName}_export.${format}`);
  if (data?.out) {
    const safeOut = resolveSafeDrawAiDocPath(data.out, customSettings, { allowAnyExt: true });
    if (!safeOut.ok) throw new Error(safeOut.error);
    outFile = safeOut.filePath;
  }

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, rendered.body);

  return {
    ok: true,
    format,
    out: outFile,
    name: path.basename(outFile),
    width: rendered.width,
    height: rendered.height,
  };
}

const DRAWAI_JOBS = new Map();

function createJob(kind, meta = {}) {
  const id = `da_${kind}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const job = { id, kind, status: 'running', pct: 0, out: null, error: null, createdAt: Date.now(), ...meta };
  DRAWAI_JOBS.set(id, job);
  if (DRAWAI_JOBS.size > 100) {
    const oldest = DRAWAI_JOBS.keys().next().value;
    if (oldest) DRAWAI_JOBS.delete(oldest);
  }
  return job;
}

export function getDrawAiJob(jobId) {
  const id = String(jobId || '').trim();
  if (!id || !DRAWAI_JOBS.has(id)) {
    return { ok: false, status: 404, error: `DrawAI job not found: ${id || '(empty)'}` };
  }
  return { ok: true, ...DRAWAI_JOBS.get(id) };
}

async function decodeRasterWithFallback(lib, filePath, customSettings = null) {
  const rawBytes = fs.readFileSync(filePath);
  try {
    return await lib.rasterMod.decodeRaster(rawBytes);
  } catch (err) {
    const s = customSettings || loadSettings();
    const pyExe = expandTilde(s?.artStudio?.paintPythonPath || s?.artStudio?.pixelPythonPath || '');
    if (!pyExe || !fs.existsSync(pyExe)) throw err;
    const pyCode = [
      'import io, sys',
      'from PIL import Image',
      'im = Image.open(sys.argv[1]).convert("RGBA")',
      'buf = io.BytesIO()',
      'im.save(buf, format="PNG")',
      'sys.stdout.buffer.write(buf.getvalue())',
    ].join('; ');
    const conv = spawnSync(pyExe, ['-c', pyCode, filePath], {
      encoding: 'buffer',
      windowsHide: true,
      timeout: 20000,
    });
    if (conv.status !== 0 || !conv.stdout || conv.stdout.length === 0) throw err;
    return lib.rasterMod.decodePng(conv.stdout);
  }
}

export async function traceDrawAiImage(data, customSettings = null) {
  const lib = await loadDrawAiLib(customSettings);
  if (!lib) throw new Error('DrawAI library not found');
  const s = customSettings || loadSettings();
  const ws = resolveDrawAiWorkspace(customSettings);
  const rawSrc = String(data?.src || data?.image || data?.path || '').trim();
  if (!rawSrc) throw new Error('Source file path (src) is required');
  const src = path.resolve(expandTilde(rawSrc));
  if (!fs.existsSync(src) || !fs.statSync(src).isFile()) {
    throw new Error(`Source file not found: ${src}`);
  }

  const kind = String(data?.kind || '').toLowerCase() === 'video' || /\.(mp4|webm|mov|mkv)$/i.test(src) ? 'video' : 'image';
  const colors = Math.max(2, Math.min(24, Math.round(Number(data?.colors) || 16)));
  const keepText = Boolean(data?.keepText);
  const detailVal = String(data?.detail || 'medium').toLowerCase();
  const detailNum = Number(data?.detail);
  const isHighDetail = detailVal === 'high' || (Number.isFinite(detailNum) && detailNum >= 70);
  const isLowDetail = detailVal === 'low' || (Number.isFinite(detailNum) && detailNum > 0 && detailNum <= 30);

  const traceOpts = {
    colors,
    preset: data?.preset || (keepText ? 'lineart' : 'default'),
    removeBg: Boolean(data?.removeBg),
    scale: Number(data?.scale) || (isLowDetail ? 2 : 1),
    epsilon: Number(data?.epsilon) || (isHighDetail ? 1.0 : isLowDetail ? 2.8 : 1.5),
    grid: Number(data?.grid) || (isHighDetail ? 640 : isLowDetail ? 320 : 499),
    ...(keepText ? { protectLuma: 135, colorsDark: Math.min(colors, 4) } : {}),
  };

  if (kind === 'video') {
    const ffmpegPath = expandTilde(s?.artStudio?.ffmpegPath || process.env.DRAWAI_FFMPEG_PATH || '');
    if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
      throw new Error('Video trace requires FFmpeg (configure settings.artStudio.ffmpegPath)');
    }
    const job = createJob('video_trace', { pct: 5, src });
    const jobDir = path.join(ws, '.drawai-jobs', job.id);
    fs.mkdirSync(jobDir, { recursive: true });
    const fps = Math.max(0.5, Math.min(24, Number(data?.fps) || 2));
    const range = String(data?.range || '').trim();
    const args = ['-hide_banner', '-loglevel', 'error', '-y'];
    const mRange = /^(\d+(?:\.\d+)?)\s*[-,]\s*(\d+(?:\.\d+)?)$/.exec(range);
    if (mRange) {
      args.push('-ss', mRange[1], '-to', mRange[2]);
    }
    args.push('-i', src, '-vf', `fps=${fps},scale='min(480,iw)':-1`, '-frames:v', '12', path.join(jobDir, 'frame_%04d.png'));

    const child = spawn(ffmpegPath, args, { windowsHide: true });
    let errText = '';
    child.stderr?.on('data', (d) => { errText += d.toString('utf8'); });
    child.on('error', (err) => {
      job.status = 'failed';
      job.error = err.message;
    });
    child.on('close', async (code) => {
      if (code !== 0) {
        job.status = 'failed';
        job.error = errText || `ffmpeg exited ${code}`;
        return;
      }
      try {
        const frames = fs.readdirSync(jobDir).filter((f) => f.endsWith('.png')).sort();
        const svgFiles = [];
        for (let i = 0; i < frames.length; i++) {
          job.pct = Math.min(95, Math.round(((i + 1) / Math.max(1, frames.length)) * 90) + 5);
          const fp = path.join(jobDir, frames[i]);
          const raster = await decodeRasterWithFallback(lib, fp, customSettings);
          const res = lib.traceMod.traceRasterToSvg(raster, traceOpts);
          const outFrameSvg = path.join(jobDir, frames[i].replace(/\.png$/, '.svg'));
          fs.writeFileSync(outFrameSvg, res.svg, 'utf8');
          svgFiles.push(outFrameSvg);
        }
        job.status = 'done';
        job.pct = 100;
        job.out = svgFiles[0] || jobDir;
        job.frames = svgFiles;
      } catch (err) {
        job.status = 'failed';
        job.error = err.message;
      }
    });
    return { ok: true, jobId: job.id, status: job.status, pct: job.pct };
  }

  const raster = await decodeRasterWithFallback(lib, src, customSettings);
  const traceRes = lib.traceMod.traceRasterToSvg(raster, traceOpts);

  const outName = `trace_${path.basename(src, path.extname(src))}_${Date.now()}.svg`;
  const outSvg = path.join(ws, outName);
  fs.writeFileSync(outSvg, traceRes.svg, 'utf8');

  const job = createJob('image_trace', { status: 'done', pct: 100, src, out: outSvg });

  let embeddedDoc = null;
  if (data?.doc) {
    try {
      const applied = await applyDrawAiDoc({
        doc: data.doc,
        ops: [{
          op: 'addNode',
          shape: 'svg',
          svg: traceRes.svg,
          label: path.basename(src),
          w: raster.width > 300 ? 300 : raster.width,
          h: raster.width > 300 ? Math.round(300 * (raster.height / raster.width)) : raster.height,
          x: 60,
          y: 60,
        }],
      }, customSettings);
      if (applied?.ok) embeddedDoc = applied;
    } catch {}
  }

  return {
    ok: true,
    jobId: job.id,
    src,
    out: outSvg,
    name: outName,
    svg: traceRes.svg,
    metrics: traceRes.metrics,
    embeddedDoc,
  };
}

export async function chatDrawAiDoc(data, customSettings = null) {
  const ws = resolveDrawAiWorkspace(customSettings);
  const docName = String(data?.doc || '').trim();
  const message = String(data?.message || '').trim();
  const selection = Array.isArray(data?.selection) ? data.selection : [];
  const page = Number(data?.page) || 0;
  const docPath = docName ? (path.isAbsolute(docName) ? docName : path.join(ws, docName)) : path.join(ws, '<target>.drawai');
  const selText = selection.length ? `选中节点: ${selection.join(', ')}` : '作用域: 整个画布';
  const composerPrompt = [
    `请使用 art_drawai_read 读取画布 "${docPath}" (page=${page}) 获取最新 revision，`,
    `然后调用 art_drawai_apply(doc="${docPath}", expectRevision=<revision>, ops=[...]) 完成以下修改：`,
    `- ${selText}`,
    `- 需求：${message || '（请填写修改描述）'}`,
  ].join('\n');

  return {
    ok: false,
    code: 'NO_CHAT',
    error: 'Sidecar 暂未内置 LLM 对话引擎，请复制指令到 Antigravity 主对话中执行。',
    composerPrompt,
  };
}

function resolveSafeMotionProjectDir(data, customSettings = null) {
  const ws = resolveDrawAiWorkspace(customSettings);
  const projectsBase = path.join(ws, '.wb-projects');
  fs.mkdirSync(projectsBase, { recursive: true });
  const rawName = String(data?.projectName || (data?.doc ? path.basename(String(data.doc), path.extname(String(data.doc))) : 'motion-project'))
    .replace(/[^a-zA-Z0-9_\-\u4e00-\u9fff]+/g, '_')
    .slice(0, 60) || 'motion-project';
  const target = path.resolve(projectsBase, rawName);
  const realBase = fs.realpathSync(projectsBase);
  const normBase = process.platform === 'win32' ? realBase.toLowerCase() : realBase;
  const normTarget = process.platform === 'win32' ? target.toLowerCase() : target;
  if (!normTarget.startsWith(normBase + path.sep)) {
    throw new Error('Project directory escapes workspace');
  }
  return target;
}

function runWbCliSync(wbScript, args, ffmpegPath) {
  const res = spawnSync(process.execPath, [wbScript, ...args, '--json'], {
    env: {
      ...process.env,
      ...(ffmpegPath ? { DRAWAI_FFMPEG_PATH: ffmpegPath, WORKBUDDY_FFMPEG_PATH: ffmpegPath } : {}),
    },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 90000,
  });
  let json = null;
  try {
    json = JSON.parse(res.stdout || '{}');
  } catch {
    json = { stdout: (res.stdout || '').trim(), stderr: (res.stderr || '').trim() };
  }
  return { ok: res.status === 0, status: res.status, data: json, stderr: (res.stderr || '').trim() };
}

export async function runDrawAiMotion(data, customSettings = null) {
  const lib = await loadDrawAiLib(customSettings);
  if (!lib || !fs.existsSync(lib.wbScript)) {
    return { ok: false, code: 'RUNTIME_MISSING', error: 'DrawAI Workbuddy CLI unavailable' };
  }
  const s = customSettings || loadSettings();
  const ffmpegPath = expandTilde(s?.artStudio?.ffmpegPath || process.env.DRAWAI_FFMPEG_PATH || '');
  const action = String(data?.action || 'status').toLowerCase();

  if (action === 'status' || action === 'setup') {
    const doc = runWbCliSync(lib.wbScript, ['doctor'], ffmpegPath);
    return { ok: true, action, doctor: doc.data };
  }

  const projectDir = resolveSafeMotionProjectDir(data, customSettings);

  if (action === 'project') {
    const exists = fs.existsSync(path.join(projectDir, 'timeline.json'));
    if (exists && !data?.force) {
      const opened = runWbCliSync(lib.wbScript, ['open', '--dir', projectDir], ffmpegPath);
      return { ok: opened.ok, action, projectDir, ...opened.data };
    }
    const cli = ['create', '--dir', projectDir];
    if (data?.spec) cli.push('--spec', String(data.spec));
    if (data?.duration) cli.push('--duration', String(data.duration));
    if (data?.style) cli.push('--style', String(data.style));
    if (data?.cards) cli.push('--cards', String(data.cards));
    if (data?.prompt) cli.push('--prompt', String(data.prompt));
    if (data?.force) cli.push('--force');
    const created = runWbCliSync(lib.wbScript, cli, ffmpegPath);
    return { ok: created.ok, action, projectDir, ...(created.data || {}), ...(created.ok ? {} : { error: created.stderr || created.data?.error }) };
  }

  if (action === 'preview') {
    if (!fs.existsSync(path.join(projectDir, 'timeline.json'))) {
      return { ok: false, code: 'NO_PROJECT', error: '尚未建立视频工程，请先执行 action="project"', projectDir };
    }
    const cli = ['preview', '--dir', projectDir];
    if (data?.frames) cli.push('--frames', Array.isArray(data.frames) ? data.frames.join(',') : String(data.frames));
    const prev = runWbCliSync(lib.wbScript, cli, ffmpegPath);
    return { ok: prev.ok, action, projectDir, ...(prev.data || {}), frame: prev.data?.sheet || prev.data?.frames?.[0]?.file || null };
  }

  if (action === 'render') {
    if (!fs.existsSync(path.join(projectDir, 'timeline.json'))) {
      return { ok: false, code: 'NO_PROJECT', error: '尚未建立视频工程，请先执行 action="project"', projectDir };
    }
    const job = createJob('motion_render', { pct: 5, projectDir });
    const cli = [lib.wbScript, 'render', '--dir', projectDir, '--wait', '--json'];
    if (data?.range) cli.push('--range', Array.isArray(data.range) ? data.range.join(',') : String(data.range));
    const child = spawn(process.execPath, cli, {
      env: { ...process.env, ...(ffmpegPath ? { DRAWAI_FFMPEG_PATH: ffmpegPath, WORKBUDDY_FFMPEG_PATH: ffmpegPath } : {}) },
      windowsHide: true,
    });
    let outBuf = '';
    let errBuf = '';
    child.stdout?.on('data', (d) => { outBuf += d.toString('utf8'); });
    child.stderr?.on('data', (d) => { errBuf += d.toString('utf8'); });
    child.on('error', (err) => { job.status = 'failed'; job.error = err.message; });
    child.on('close', (code) => {
      if (code !== 0) {
        job.status = 'failed';
        job.error = errBuf.trim() || `render exited ${code}`;
        return;
      }
      job.status = 'done';
      job.pct = 100;
      try {
        const parsed = JSON.parse(outBuf || '{}');
        job.out = parsed.output || parsed.out || path.join(projectDir, '.out', 'film.mp4');
      } catch {
        job.out = path.join(projectDir, '.out', 'film.mp4');
      }
    });
    return { ok: true, action, jobId: job.id, status: job.status, pct: job.pct, projectDir };
  }

  if (action === 'apply') {
    const applied = runWbCliSync(lib.wbScript, ['render', 'apply', '--dir', projectDir], ffmpegPath);
    return { ok: applied.ok, action, projectDir, ...(applied.data || {}) };
  }

  if (action === 'validate_plan') {
    if (!lib.motionCore?.validateMotionPlan) return { ok: false, error: 'validateMotionPlan unavailable' };
    const result = lib.motionCore.validateMotionPlan(data?.plan || {});
    return { ok: true, action, valid: Boolean(result?.ok ?? result?.valid ?? !result?.errors?.length), result };
  }

  if (action === 'validate_audio') {
    if (!lib.motionCore?.validateAudioTimeline) return { ok: false, error: 'validateAudioTimeline unavailable' };
    const result = lib.motionCore.validateAudioTimeline(data?.audioTimeline || {});
    return { ok: true, action, valid: Boolean(result?.ok ?? result?.valid ?? !result?.errors?.length), result };
  }

  if (action === 'card_contract') {
    if (!lib.motionLib?.motionCardContract) return { ok: false, error: 'motionCardContract unavailable' };
    const ids = Array.isArray(data?.cardIds) ? data.cardIds.map(String) : [];
    const contracts = ids.map((id) => ({ id, contract: lib.motionLib.motionCardContract(id) }));
    const catalog = lib.motionLib.shotCardCatalog ? lib.motionLib.shotCardCatalog() : null;
    return { ok: true, action, contracts, totalCatalogCards: Array.isArray(catalog) ? catalog.length : undefined };
  }

  if (action === 'agent_tools') {
    if (!lib.motionAgentTools?.motionAgentToolDeclarations) {
      return { ok: false, error: 'motionAgentToolDeclarations unavailable' };
    }
    const decls = typeof lib.motionAgentTools.motionAgentToolDeclarations === 'function'
      ? lib.motionAgentTools.motionAgentToolDeclarations()
      : lib.motionAgentTools.motionAgentToolDeclarations;
    return { ok: true, action, count: Array.isArray(decls) ? decls.length : 0, declarations: decls };
  }

  if (action === 'read_project') {
    if (!lib.motionProject?.readMotionProject) return { ok: false, error: 'readMotionProject unavailable' };
    return { ok: true, action, projectDir, project: lib.motionProject.readMotionProject(projectDir) };
  }

  if (action === 'prepare_project') {
    if (!lib.motionProject?.prepareMotionProject) return { ok: false, error: 'prepareMotionProject unavailable' };
    return { ok: true, action, projectDir, prepared: lib.motionProject.prepareMotionProject(projectDir, data?.spec || {}) };
  }

  return { ok: false, error: `Unsupported motion action: ${action}` };
}

export async function runDrawAiAudio(data, customSettings = null) {
  const lib = await loadDrawAiLib(customSettings);
  if (!lib) return { ok: false, error: 'DrawAI library not found' };
  const s = customSettings || loadSettings();
  const ffmpegPath = expandTilde(s?.artStudio?.ffmpegPath || process.env.DRAWAI_FFMPEG_PATH || '');
  const action = String(data?.action || 'list').toLowerCase();

  if (action === 'analyze') {
    const audioFile = path.resolve(expandTilde(String(data?.file || '').trim()));
    if (!audioFile || !fs.existsSync(audioFile)) {
      return { ok: false, status: 400, error: `Audio file not found: ${data?.file || '(empty)'}` };
    }
    if (ffmpegPath) process.env.DRAWAI_FFMPEG_PATH = ffmpegPath;
    const beats = await lib.beatsMod.analyzeBeats(audioFile);
    return { ok: true, action, file: audioFile, ...beats };
  }

  const projectDir = resolveSafeMotionProjectDir(data, customSettings);
  if (!fs.existsSync(path.join(projectDir, 'timeline.json'))) {
    return { ok: false, code: 'NO_PROJECT', error: '尚未建立视频工程，请先调用 motion action="project"', projectDir };
  }

  if (action === 'voice') {
    const sub = String(data?.subAction || 'list');
    const cli = ['voice', sub, '--dir', projectDir];
    if (data?.voice) cli.push('--voice', String(data.voice));
    if (data?.script) cli.push('--script', String(data.script));
    const res = runWbCliSync(lib.wbScript, cli, ffmpegPath);
    return { ok: res.ok, action, projectDir, ...(res.data || {}) };
  }

  if (action === 'verify') {
    const res = runWbCliSync(lib.wbScript, ['verify', '--dir', projectDir], ffmpegPath);
    return { ok: res.ok, action, projectDir, ...(res.data || {}) };
  }

  if (['list', 'add', 'remove', 'apply'].includes(action)) {
    const cli = ['audio', action, '--dir', projectDir];
    if (data?.file) cli.push('--file', String(data.file));
    if (data?.role) cli.push('--role', String(data.role));
    if (data?.at !== undefined) cli.push('--at', String(data.at));
    if (data?.id) cli.push('--id', String(data.id));
    const res = runWbCliSync(lib.wbScript, cli, ffmpegPath);
    return { ok: res.ok, action, projectDir, ...(res.data || {}) };
  }

  return { ok: false, error: `Unsupported audio action: ${action}` };
}

export function getDrawAiShots(query = '') {
  try {
    const root = resolveDrawAiRoot();
    const catalogPath = path.join(root, 'lib', 'motion', 'shotcraft', 'catalog.json');
    if (!fs.existsSync(catalogPath)) return { ok: true, count: 0, shots: [] };
    const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    const q = String(query || '').trim().toLowerCase();
    const matches = [];
    for (const card of catalog.cards || []) {
      const hay = `${card.name || ''} ${card.title || ''} ${card.id || ''} ${card.category || ''}`.toLowerCase();
      if (!q || hay.includes(q)) {
        for (const st of card.styles || []) {
          matches.push({
            cardId: card.id,
            cardName: card.name || card.title || card.id,
            category: card.category,
            styleKey: st.key,
            duration: st.duration || '150f',
            demo: st.demo,
          });
        }
      }
    }
    return { ok: true, count: matches.length, shots: matches.slice(0, 50) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export function getDrawAiStyles() {
  try {
    const root = resolveDrawAiRoot();
    const catalogPath = path.join(root, 'lib', 'motion', 'mgstyles', 'catalog.json');
    if (!fs.existsSync(catalogPath)) return { ok: true, styles: [] };
    const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    const styles = (catalog.styles || []).map((s) => ({
      slug: s.slug,
      id: s.slug,
      name: s.name,
      en: s.en,
      engine: s.engine,
      aspect: s.rhythm?.aspect || '16:9',
      fps: s.rhythm?.fps || 30,
      palette: s.palette || {},
      swatch: [s.palette?.page || '#ffffff', s.palette?.accent || '#5b5bd6', s.palette?.text || '#14161c'],
    }));
    return { ok: true, count: styles.length, styles };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export function resolveSafeDrawAiFile(fileName, customSettings = null) {
  const ws = resolveDrawAiWorkspace(customSettings);
  const raw = String(fileName || '').trim();
  if (!raw || raw.includes('\0')) {
    return { ok: false, status: 403, error: 'Invalid file parameter' };
  }
  const canonicalWs = fs.existsSync(ws) ? fs.realpathSync(ws) : path.resolve(ws);
  const candidate = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(canonicalWs, raw);
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const normWs = norm(canonicalWs);
  const normCand = norm(candidate);

  if (!normCand.startsWith(normWs + path.sep)) {
    return { ok: false, status: 403, error: 'File path escapes workspace directory' };
  }
  if (!fs.existsSync(candidate)) {
    return { ok: false, status: 404, error: 'File not found' };
  }
  const realCandidate = fs.realpathSync(candidate);
  if (!norm(realCandidate).startsWith(normWs + path.sep)) {
    return { ok: false, status: 403, error: 'Symlink escapes workspace' };
  }
  const st = fs.statSync(realCandidate);
  if (!st.isFile()) {
    return { ok: false, status: 403, error: 'Target is not a file' };
  }
  const ext = path.extname(realCandidate).toLowerCase();
  const mimeMap = {
    '.svg': 'image/svg+xml; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
    '.ogg': 'audio/ogg',
    '.drawai': 'application/json; charset=utf-8',
    '.drawio': 'application/xml; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
  };
  const mime = mimeMap[ext];
  if (!mime) {
    return { ok: false, status: 403, error: 'Unsupported DrawAI file extension' };
  }
  return { ok: true, filePath: realCandidate, contentType: mime, byteLength: st.size };
}
