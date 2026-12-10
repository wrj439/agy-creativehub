import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getCollabRecipesByCategory } from '../core/collab-recipes.mjs';
import {
  composeCodeAnimBrief,
  getCodeAnimStyleDetail,
  getFySkillStatus,
  loadCodeAnimCatalog,
  runFySkillDoctor,
  runFyStyleAudit,
  runFyValidateTask,
  searchCodeAnimStyles,
} from '../core/code-anim-catalog.mjs';
import {
  applyDrawAiDoc,
  DRAWAI_TEMPLATES,
  exportDrawAiDoc,
  getDrawAiJob,
  getDrawAiShots,
  getDrawAiStatus,
  getDrawAiStyles,
  listDrawAiDocs,
  newDrawAiDoc,
  readDrawAiDoc,
  redoDrawAiDoc,
  runDrawAiAudio,
  runDrawAiMotion,
  traceDrawAiImage,
  undoDrawAiDoc,
} from '../core/drawai-bridge.mjs';
import { launchFlowBrowser } from '../core/flow-browser-launcher.mjs';
import {
  addFlowMusicJob,
  addFlowVideoJob,
  buildBrowserExecutionPlan,
  deleteFlowJob,
  loadFlowQueue,
  saveFlowQueue,
  updateFlowJob,
} from '../core/flow-queue-store.mjs';
import {
  cancelLoginBrowser,
  checkCookie,
  checkKernelLatestVersion,
  confirmLoginBrowser,
  deleteCookie,
  generateGeminiCanvas,
  generateGeminiImage,
  generateGeminiMusic,
  generateGeminiVideoAsync,
  getGeminiWebStatus,
  getKeepAliveDaemonStatus,
  getKernelConfig,
  getVideoQuota,
  importFromSystemBrowser,
  installOrUpdateKernel,
  openLoginBrowser,
  restartKernel,
  runKeepAliveTick,
  startKeepAliveDaemon,
  startKernel,
  stopKeepAliveDaemon,
  testKernelChat,
  updateKernelConfig,
} from '../core/gemini-web-manager.mjs';
import {
  getImageMergeSources,
  runAnimeSearch,
  runPhotoSearch,
  runUnifiedImageSearch,
} from '../core/image-merge-bridge.mjs';
import { McpStdioServer } from '../core/mcp-stdio.mjs';
import { ensureOpenMotionService, getOpenMotionStatus } from '../core/openmotion-bridge.mjs';
import {
  getPaintState,
  listPaintGallery,
  runVectorizeDraw,
  sendPaintControl,
} from '../core/paint-engine.mjs';
import {
  listPixelGallery,
  resolvePixelPaths,
  runPixelBlueprint,
  runPixelCritique,
  runPixelGifToSheet,
  runPixelQuantize,
  runPixelSheetToGif,
} from '../core/pixel-engine.mjs';
import {
  getAsepriteStatus,
  runAsepriteBuild,
  runAsepriteExport,
} from '../core/aseprite-engine.mjs';
import {
  getGifFactoryStatus,
  listGifFactoryTemplates,
  runGifFactoryRender,
} from '../core/gif-factory-engine.mjs';
import { resolvePythonExe } from '../core/python-runner.mjs';
import { loadQuotaLedger, recordQuotaEvent, saveQuotaLedger } from '../core/quota-ledger.mjs';
import { safeFetch, untrustedData } from '../core/safe-fetch.mjs';
import { expandTilde, getDefaultPicRoot, loadSettings, resolveEnvKeyStatus, resolveGeminiWebEndpoint } from '../core/settings-store.mjs';
import { exportComfyPromptOutputs, listComfyWorkflows, testConnections } from '../core/suite-diagnostics.mjs';
import { callStitchTool, downloadStitchScreenFiles, getStitchStatus } from '../core/stitch-bridge.mjs';
import { cancelGenieSession, createGenieSession, getGenieStatus, launchProjectGenieBrowser } from '../core/genie-bridge.mjs';

const OMNI_VIDEO_SCRIPT = path.join(
  os.homedir(),
  '.gemini',
  'config',
  'plugins',
  'gemini-api',
  'skills',
  'gemini-omni-flash-api',
  'scripts',
  'video',
  'generate_video.py',
);

const FLOW_VIDEO_MODELS = {
  'veo-lite': {
    id: 'veo-lite',
    uiLabel: 'Veo 3.1 Lite',
    creditsPerClip: 0,
    tier: 'draft_unlimited',
    note: 'Ultra 低优先级 0 点无限生成，适合提示词验证、草稿与分镜试错',
  },
  'veo-fast': {
    id: 'veo-fast',
    uiLabel: 'Veo 3.1 Fast',
    creditsPerClip: 10,
    tier: 'ultra_half_price',
    note: 'Ultra 半价权益仅需 10 点/片段（10,000 点/月 ≈ 1,000 个高质量片段 + 每日 50 点免费刷新）',
  },
  'veo-quality': {
    id: 'veo-quality',
    uiLabel: 'Veo 3.1 Quality',
    creditsPerClip: 50,
    tier: 'cinema_final',
    note: '最高物理真实感与光影画质，适合终稿精修镜头',
  },
  'gemini-video': {
    id: 'gemini-video',
    uiLabel: 'Gemini Web Veo (127.0.0.1:8083)',
    creditsPerClip: 0,
    tier: 'gemini_web_pool',
    note: '走本机 gemini-web 订阅池，不消耗 Flow 点数',
  },
  'gemini-omni-1.2-flash': {
    id: 'gemini-omni-1.2-flash',
    uiLabel: 'Gemini Omni 1.2 Flash (Official API)',
    creditsPerClip: 0,
    tier: 'paid_api',
    note: '走官方 GEMINI_API_KEY，按 API 计费，适合脚本化批处理',
  },
};

const FLOW_MUSIC_MODELS = {
  'flow-music': {
    id: 'flow-music',
    uiLabel: 'Flow Music',
    creditsPerTrack: 20,
    monthlyBudget: 30000,
    note: '每月额外 30,000 点音乐生成额度，支持完整人声、乐器与对话微调',
  },
  'gemini-music': {
    id: 'gemini-music',
    uiLabel: 'Gemini Lyria (127.0.0.1:8083)',
    creditsPerTrack: 0,
    monthlyBudget: 0,
    note: '走本机 gemini-web 订阅池（Lyria），不消耗 Flow Music 点数',
  },
};

function formatTimestamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

function resolveTargetOutPath(rawOutPath, defaultDir, prefix, defaultExt) {
  const baseDir = path.resolve(expandTilde(defaultDir || path.join(getDefaultPicRoot(), 'gemini')));
  const cleaned = String(rawOutPath || '').trim();
  if (!cleaned) return path.join(baseDir, `${prefix}_${formatTimestamp()}${defaultExt}`);
  if (!path.isAbsolute(cleaned) && !cleaned.includes('/') && !cleaned.includes('\\')) {
    return path.join(baseDir, cleaned);
  }
  return path.resolve(expandTilde(cleaned));
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function mirrorFileToDir(savedPath, targetDir) {
  if (!savedPath || !fs.existsSync(savedPath) || !targetDir) return null;
  const dir = path.resolve(expandTilde(targetDir));
  const src = path.resolve(savedPath);
  if (path.dirname(src).toLowerCase() === dir.toLowerCase()) return src;
  fs.mkdirSync(dir, { recursive: true });
  const baseName = path.basename(src);
  const candidate = path.join(dir, baseName);
  const srcHash = sha256File(src);
  if (fs.existsSync(candidate)) {
    if (sha256File(candidate) === srcHash) return candidate;
    const parsed = path.parse(baseName);
    const alt = path.join(dir, `${parsed.name}_${formatTimestamp()}${parsed.ext}`);
    fs.copyFileSync(src, alt);
    return alt;
  }
  fs.copyFileSync(src, candidate);
  return candidate;
}

function resolveInsideDir(rootDir, relPath) {
  const root = path.resolve(rootDir);
  const candidate = path.resolve(root, String(relPath || ''));
  const normRoot = process.platform === 'win32' ? root.toLowerCase() : root;
  const normCand = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
  if (normCand !== normRoot && !normCand.startsWith(normRoot + path.sep)) {
    throw new Error(`Path escapes reference root: ${relPath}`);
  }
  return candidate;
}

function filterTextByQuery(text, query, maxChars) {
  const q = String(query || '').trim().toLowerCase();
  const limit = Math.max(500, Math.min(60000, Number(maxChars) || 12000));
  if (!q) {
    return { content: text.slice(0, limit), truncated: text.length > limit, totalChars: text.length };
  }
  const lines = text.split(/\r?\n/);
  const matchedRanges = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].toLowerCase().includes(q)) {
      const start = Math.max(0, i - 3);
      const end = Math.min(lines.length - 1, i + 12);
      const prev = matchedRanges[matchedRanges.length - 1];
      if (prev && start <= prev.end + 1) prev.end = Math.max(prev.end, end);
      else matchedRanges.push({ start, end });
    }
  }
  const snippet = matchedRanges.length
    ? matchedRanges.map((r) => `--- L${r.start + 1}-${r.end + 1} ---\n${lines.slice(r.start, r.end + 1).join('\n')}`).join('\n\n')
    : `No lines matched query: ${query}`;
  return {
    content: snippet.slice(0, limit),
    truncated: snippet.length > limit,
    totalChars: text.length,
    matchBlockCount: matchedRanges.length,
  };
}

function listDshComfyReferences(s) {
  const refRoot = s.comfyui.comfyImageSkillDir ? expandTilde(s.comfyui.comfyImageSkillDir) : '';
  const packsRoot = s.comfyui.skillsDir ? expandTilde(s.comfyui.skillsDir) : '';
  const docs = [];
  if (refRoot && fs.existsSync(refRoot)) {
    for (const ent of fs.readdirSync(refRoot, { withFileTypes: true })) {
      if (!ent.isFile()) continue;
      if (!/^(SKILL|MODEL-GALLERY|PROMPT-RECIPES|IMAGE-TO-PROMPT|REFERENCE-CASES)\.md$|^lora-index\.json$/i.test(ent.name)) continue;
      const st = fs.statSync(path.join(refRoot, ent.name));
      docs.push({ name: ent.name, sizeBytes: st.size, path: path.join(refRoot, ent.name) });
    }
  }
  const packs = [];
  if (packsRoot && fs.existsSync(packsRoot)) {
    for (const ent of fs.readdirSync(packsRoot, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const packDir = path.join(packsRoot, ent.name);
      const skillFile = path.join(packDir, 'SKILL.md');
      if (!fs.existsSync(skillFile)) continue;
      const refDir = path.join(packDir, 'references');
      const refFiles = fs.existsSync(refDir)
        ? fs.readdirSync(refDir).filter((f) => /\.(md|json|txt)$/i.test(f))
        : [];
      packs.push({ name: ent.name, skillFile, referenceFiles: refFiles });
    }
    packs.sort((a, b) => a.name.localeCompare(b.name));
  }
  const comfyMjs = refRoot ? path.join(refRoot, 'scripts', 'comfy.mjs') : '';
  return {
    comfyImageSkillDir: refRoot,
    skillsDir: packsRoot,
    comfyMjsPath: comfyMjs && fs.existsSync(comfyMjs) ? comfyMjs : null,
    docs,
    skillPackCount: packs.length,
    skillPacks: packs,
  };
}

async function probeFlowProxy(s) {
  const base = String(s?.googleFlow?.proxyBaseUrl || '').trim().replace(/\/+$/, '');
  if (!base) return { configured: false, reachable: false, baseUrl: '' };
  try {
    const resp = await fetch(`${base}/v1/models`, { signal: AbortSignal.timeout(2500) });
    return { configured: true, reachable: resp.ok || resp.status < 500, status: resp.status, baseUrl: base };
  } catch (err) {
    return { configured: true, reachable: false, baseUrl: base, error: err.message };
  }
}

async function callOpenAiMediaProxy({ baseUrl, apiKey, model, prompt, outFile }) {
  const resp = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], stream: false }),
    signal: AbortSignal.timeout(300000),
  });
  const text = await resp.text();
  if (!resp.ok) throw new Error(`Proxy HTTP ${resp.status}: ${text.slice(0, 300)}`);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Proxy returned non-JSON: ${text.slice(0, 200)}`);
  }
  const content = String(data?.choices?.[0]?.message?.content || '');
  const dataUri = /data:([a-zA-Z0-9.+/-]+);base64,([A-Za-z0-9+/=\r\n]+)/.exec(content);
  if (dataUri?.[2]) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, Buffer.from(dataUri[2].replace(/[\r\n\s]/g, ''), 'base64'));
    return { savedPath: outFile, mimeType: dataUri[1], content: content.slice(0, 500) };
  }
  const urlMatch = /https?:\/\/[^\s)"'>]+/.exec(content);
  if (urlMatch?.[0]) {
    const mediaResp = await fetch(urlMatch[0], {
      headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
      signal: AbortSignal.timeout(60000),
    });
    if (mediaResp.ok) {
      const buf = Buffer.from(await mediaResp.arrayBuffer());
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, buf);
      return { savedPath: outFile, url: urlMatch[0], byteLength: buf.length, content: content.slice(0, 500) };
    }
  }
  return { savedPath: null, content: content.slice(0, 1500) };
}

const server = new McpStdioServer({ name: 'agy-art-studio', version: '1.1.0' });

server
  // ── 1. 总览与协作配方 ─────────────────────────────────────────────────────
  .registerTool({
    name: 'art_studio_overview',
    description:
      'Inspect readiness of all 7 creative engines (DrawAI Canvas, OpenMotion, Vector Paint, Handwritten Pixel Art, Gemini Web, Google Flow, ComfyUI) and return classified multi-engine collaboration recipes and panel links.',
    inputSchema: {
      type: 'object',
      properties: {
        recipeCategory: { type: 'string', description: 'Optional category or keyword filter for collaboration recipes' },
      },
    },
    handler: async (args) => {
      const s = loadSettings();
      const [drawai, openmotion, diag, geminiWeb] = await Promise.all([
        getDrawAiStatus(s).catch((err) => ({ ok: true, installed: false, error: err.message })),
        getOpenMotionStatus(s),
        testConnections('all', s),
        getGeminiWebStatus(s, { includeUpdateCheck: false, includeVideoQuota: true }).catch(() => null),
      ]);
      const paint = getPaintState(s);
      const paintGallery = listPaintGallery(s);
      const pixelPaths = resolvePixelPaths(s);
      const pixelGallery = listPixelGallery(s);
      const { ledger } = loadQuotaLedger();
      const proxy = await probeFlowProxy(s);
      const workflows = listComfyWorkflows(s);

      return {
        ok: true,
        panelPill: '[综合艺术创作工作室](sidecar://agy-art-studio/studio/ui.html)',
        pluginManageLink: '[agy-art-studio](customization://agy-art-studio)',
        engines: {
          drawai: {
            installed: Boolean(drawai?.installed),
            version: drawai?.version || null,
            source: drawai?.source || 'repo',
            workspaceDir: drawai?.workspaceDir || null,
            docCount: drawai?.docCount ?? 0,
            lastDoc: drawai?.lastDoc || null,
            capabilities: drawai?.capabilities || {},
            runtime: drawai?.runtime || {},
          },
          openmotion: {
            online: openmotion.online,
            studioUrl: openmotion.studioUrl,
            ffmpegExists: openmotion.ffmpegExists,
            mcpToolsCount: openmotion.mcpToolsCount,
            projects: openmotion.projects,
          },
          paint: {
            pythonReady: paint.paths.pythonExists,
            scriptReady: paint.paths.scriptExists,
            galleryCount: paintGallery.count,
            galleryDir: paintGallery.dir,
            activeTask: paint.task,
          },
          pixel: {
            pythonReady: pixelPaths.pythonExists,
            pixelKitReady: pixelPaths.pixelKitExists,
            pngNodeReady: pixelPaths.pngNodeExists,
            galleryCount: pixelGallery.count,
            outputDir: pixelPaths.outputDir,
          },
          geminiWeb: {
            online: Boolean(diag.geminiMedia?.webKernelOnline),
            baseUrl: diag.geminiMedia?.webBaseUrl,
            version: geminiWeb?.kernel?.version || null,
            cookiesEnabled: geminiWeb?.cookies?.enabled ?? 0,
            hasOfficialApiKey: Boolean(diag.geminiMedia?.hasOfficialApiKey),
            outputDir: s.geminiMedia?.outputDir,
          },
          googleFlow: {
            proxyConfigured: proxy.configured,
            proxyReachable: proxy.reachable,
            flowVideoRemainingMonthly: Math.max(0, ledger.flow.monthlyVideoCreditsBudget - ledger.flow.usedVideoCreditsThisMonth),
            flowDailyRefreshRemaining: Math.max(0, ledger.flow.dailyRefreshBudget - ledger.flow.usedDailyRefreshToday),
            flowMusicRemainingMonthly: Math.max(0, ledger.flow.monthlyMusicCreditsBudget - ledger.flow.usedMusicCreditsThisMonth),
          },
          comfyui: {
            online: Boolean(diag.comfyui?.httpProbe?.ok),
            serverUrl: diag.comfyui?.serverUrl,
            workflowCount: workflows.count,
            outputDir: s.comfyui?.outputDir,
          },
        },
        collaborationRecipes: getCollabRecipesByCategory(args?.recipeCategory),
      };
    },
  })

  // ── 2. 矢量重绘 (dsh-paint) ───────────────────────────────────────────────
  .registerTool({
    name: 'art_vectorize_draw',
    description:
      'Redraw a local raster image into infinitely scalable vector SVG + supersampled PNG via local CPU VTracer (dsh-paint). Supports 1024/2048/4096/8192 size, trace resolution, crop, and live HUD progress tracking.',
    inputSchema: {
      type: 'object',
      properties: {
        src: { type: 'string', description: 'Absolute path to input image (png/jpg/webp)' },
        size: { type: 'integer', description: 'Output long-edge pixels (1024/2048/4096/8192, default 2048)' },
        trace: { type: 'integer', description: 'Trace resolution (defaults to size)' },
        out: { type: 'string', description: 'Optional PNG output path' },
        svg: { type: 'string', description: 'Optional SVG output path' },
        crop: { type: 'boolean', description: 'Center-crop to square' },
        label: { type: 'string', description: 'Progress label' },
      },
      required: ['src'],
    },
    handler: async (args) => runVectorizeDraw(args),
  })
  .registerTool({
    name: 'art_vectorize_status',
    description: 'Inspect current dsh-paint vectorization progress, Python 3.12 runtime readiness, and gallery path.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => getPaintState(),
  })
  .registerTool({
    name: 'art_vectorize_control',
    description: 'Pause, resume, or stop a running dsh-paint vectorization job via paint-control.json.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['pause', 'resume', 'stop'], description: 'Control action' },
      },
      required: ['action'],
    },
    handler: async (args) => sendPaintControl(args.action),
  })
  .registerTool({
    name: 'art_paint_gallery',
    description: 'List generated vectorization PNG/SVG files in the dsh-paint gallery directory.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => listPaintGallery(),
  })

  // ── 3. 手写像素画与像素转化 (dsh-pixel-art) ───────────────────────────────
  .registerTool({
    name: 'art_pixel_quantize',
    description:
      'Convert any reference image (e.g. ComfyUI or Gemini output) into authentic pixel art using BOX downsampling, optional 4x4 Bayer dithering, MEDIANCUT palette quantization, NEAREST integer upscaling, and automated 6-metric pixel_kit.critique() scoring.',
    inputSchema: {
      type: 'object',
      properties: {
        src: { type: 'string', description: 'Input image path' },
        gridSize: { type: 'integer', description: 'Target long-edge grid size (e.g. 64, 96, 128, 256; default 128)' },
        colors: { type: 'integer', description: 'Palette colors (4-256; default 44)' },
        scale: { type: 'integer', description: 'Integer NEAREST upscale factor (default 4)' },
        dither: { type: 'boolean', description: 'Apply 4x4 ordered Bayer dithering before quantization (default false)' },
        levels: { type: 'integer', description: 'Color levels when dither=true (default 32)' },
        autoCrop: { type: 'boolean', description: 'Auto-crop uniform border/padding before downsampling (default false)' },
        out: { type: 'string', description: 'Optional output PNG path (defaults to settings.artStudio.pixelOutputDir)' },
      },
      required: ['src'],
    },
    handler: async (args) => runPixelQuantize(args),
  })
  .registerTool({
    name: 'art_pixel_critique',
    description:
      'Run handwritten-pixel-art 6-metric objective critique (edge, form, flatRatio, distinct, blowout, chroma + score/100 + defects) on a pixel art PNG.',
    inputSchema: {
      type: 'object',
      properties: {
        src: { type: 'string', description: 'Path to PNG image to critique' },
        scale: { type: 'integer', description: 'Optional integer upscale factor used when rendering (e.g. 4) to restore original grid' },
      },
      required: ['src'],
    },
    handler: async (args) => runPixelCritique(args),
  })
  .registerTool({
    name: 'art_pixel_kit_info',
    description: 'Return paths to bundled handwritten-pixel-art assets (pixel_kit.py, png_node.mjs), Python executable, and pixel gallery files.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => ({
      ok: true,
      paths: resolvePixelPaths(),
      gallery: listPixelGallery(),
    }),
  })
  .registerTool({
    name: 'art_pixel_blueprint',
    description:
      'Run dsh-aseprite-inspired local passive pixel blueprints: border background keying (key_bg), transparent trim (trim), integer pixel grid normalization (grid_norm), DB16/PICO-8/custom palette snapping (palette_snap), and crisp 1px outer pixel outline (outline).',
    inputSchema: {
      type: 'object',
      properties: {
        src: { type: 'string', description: 'Input PNG/JPG/WebP path' },
        out: { type: 'string', description: 'Optional output PNG path' },
        ops: {
          type: 'array',
          items: { type: 'string', enum: ['key_bg', 'trim', 'grid_norm', 'palette_snap', 'outline'] },
          description: 'Ordered passive blueprint pipeline (default ["key_bg","trim","outline"])',
        },
        gridSize: { type: 'integer', description: 'Target native pixel grid size for grid_norm (e.g. 32, 48, 64)' },
        scale: { type: 'integer', description: 'Integer NEAREST upscale factor (default 1)' },
        outlineColor: { type: 'string', description: 'Hex outline color (default #FFFFFF)' },
        outlineConnectivity: { type: 'integer', description: '4 or 8 pixel neighbor connectivity (default 4)' },
        palette: { type: 'string', description: 'Preset palette name: db16 or pico8' },
        customPalette: { type: 'array', items: { type: 'string' }, description: 'Optional hex color list for palette_snap' },
        colors: { type: 'integer', description: 'MEDIANCUT color count when no preset/custom palette is given (default 24)' },
        trimPad: { type: 'integer', description: 'Transparent pixel padding after trim (default 0)' },
        keyTolerance: { type: 'integer', description: 'Color tolerance for key_bg flood-fill (default 28)' },
      },
      required: ['src'],
    },
    handler: async (args) => runPixelBlueprint(args),
  })
  .registerTool({
    name: 'art_pixel_gif_to_sheet',
    description:
      'Decompose any animated GIF into a horizontal sprite sheet PNG and return frame size, frame count, and per-frame ms durations (Aseprite-style sprite sheet import/analysis).',
    inputSchema: {
      type: 'object',
      properties: {
        src: { type: 'string', description: 'Input GIF path' },
        out: { type: 'string', description: 'Optional output horizontal sprite sheet PNG path' },
      },
      required: ['src'],
    },
    handler: async (args) => runPixelGifToSheet(args),
  })
  .registerTool({
    name: 'art_pixel_sheet_to_gif',
    description:
      'Assemble a horizontal sprite sheet PNG (or list of frame PNGs) into a crisp transparent animated GIF with a globally locked shared palette (zero color flicker), custom per-frame ms durations, optional 1px outline, integer NEAREST upscaling, and optional onion-skin motion preview strip.',
    inputSchema: {
      type: 'object',
      properties: {
        src: { type: 'string', description: 'Input horizontal sprite sheet PNG path (if frames is not passed)' },
        frames: { type: 'array', items: { type: 'string' }, description: 'Optional ordered list of frame PNG paths' },
        out: { type: 'string', description: 'Output GIF path' },
        frameWidth: { type: 'integer', description: 'Frame width in pixels (defaults to sheet height or width/frameCount)' },
        frameCount: { type: 'integer', description: 'Number of frames in horizontal sheet' },
        scale: { type: 'integer', description: 'Integer NEAREST upscale factor (default 4)' },
        durationMs: { type: 'integer', description: 'Default per-frame duration in ms (default 100)' },
        durations: { type: 'array', items: { type: 'integer' }, description: 'Optional per-frame ms durations array' },
        outlineColor: { type: 'string', description: 'Optional 1px hex outline color applied per frame before upscaling' },
        onionSkinOut: { type: 'string', description: 'Optional path to save an Aseprite-style onion-skin preview strip PNG' },
      },
      required: ['out'],
    },
    handler: async (args) => runPixelSheetToGif(args),
  })
  .registerTool({
    name: 'art_aseprite_status',
    description: 'Check real Aseprite CLI (aseprite.exe --version, -b, --script) readiness and dsh-aseprite codec path.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => getAsepriteStatus(),
  })
  .registerTool({
    name: 'art_aseprite_build',
    description:
      'Build a multi-layer, frame-tagged .aseprite project via real aseprite.exe -b --script (custom luaScript or declarative layers/frames/tags), with optional SpriteSheet PNG + JSON + GIF export.',
    inputSchema: {
      type: 'object',
      properties: {
        outAseprite: { type: 'string', description: 'Output .aseprite file path' },
        width: { type: 'integer', description: 'Canvas width in pixels (declarative mode)' },
        height: { type: 'integer', description: 'Canvas height in pixels (declarative mode)' },
        layers: { type: 'array', items: { type: 'object' }, description: 'Layer definitions [{ name, opacity? }]' },
        frameCount: { type: 'integer', description: 'Number of frames' },
        durationMs: { type: 'integer', description: 'Default frame duration in ms (default 120)' },
        durations: { type: 'array', items: { type: 'integer' }, description: 'Per-frame durations in ms' },
        frames: { type: 'array', items: { type: 'object' }, description: 'Frame specs [{ image?, layer?, cels?: [{ layer, image, x?, y? }] }]' },
        tags: { type: 'array', items: { type: 'object' }, description: 'Frame tags [{ name, from, to, aniDir? }]' },
        luaScript: { type: 'string', description: 'Optional raw Lua script string executed with --script' },
        scriptFile: { type: 'string', description: 'Optional path to an existing .lua script file' },
        params: { type: 'object', description: 'Key-value pairs passed as --script-param k=v' },
        exportSheet: { type: ['boolean', 'string'], description: 'Export horizontal sprite sheet PNG (true or path)' },
        exportJson: { type: ['boolean', 'string'], description: 'Export json-array metadata (true or path)' },
        exportGif: { type: ['boolean', 'string'], description: 'Export animated GIF (true or path)' },
        scale: { type: 'integer', description: 'Optional integer export scale factor' },
      },
      required: ['outAseprite'],
    },
    handler: async (args) => runAsepriteBuild(args),
  })
  .registerTool({
    name: 'art_aseprite_export',
    description: 'Export an existing .aseprite file via aseprite.exe -b into horizontal SpriteSheet PNG, json-array metadata, and/or animated GIF.',
    inputSchema: {
      type: 'object',
      properties: {
        src: { type: 'string', description: 'Input .aseprite file path' },
        outSheet: { type: 'string', description: 'Output SpriteSheet PNG path' },
        outJson: { type: 'string', description: 'Output JSON metadata path' },
        outGif: { type: 'string', description: 'Output GIF path' },
        tag: { type: 'string', description: 'Optional frame tag filter' },
        layer: { type: 'string', description: 'Optional layer filter' },
        scale: { type: 'integer', description: 'Optional integer scale factor' },
        sheetType: { type: 'string', description: 'horizontal | vertical | rows | packed (default horizontal)' },
      },
      required: ['src'],
    },
    handler: async (args) => runAsepriteExport(args),
  })
  .registerTool({
    name: 'art_gif_factory_status',
    description: 'Check local gif-factory repository, Python/Pillow runtime, available 16 motions and 15 pixel icons.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => getGifFactoryStatus(),
  })
  .registerTool({
    name: 'art_gif_factory_templates',
    description: 'List gif-factory 12 style templates, 16 parametric light-motion curves, and 15 pixel emotion icons.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => listGifFactoryTemplates(),
  })
  .registerTool({
    name: 'art_gif_factory_render',
    description:
      'Render zero-flicker transparent GIF stickers/pet animations or audit an existing GIF via gif-factory (mode: pack | pixel_actions | keyframes | review).',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['pack', 'pixel_actions', 'keyframes', 'review'], description: 'Execution mode (default pack)' },
        src: { type: 'string', description: 'Source image/atlas path (for pack) or GIF path (for review)' },
        manifest: { type: 'string', description: 'Manifest JSON path (for pixel_actions / keyframes)' },
        outDir: { type: 'string', description: 'Output directory' },
        name: { type: 'string', description: 'Output GIF base name' },
        text: { type: 'string', description: 'Optional sticker caption text' },
        motion: { type: 'string', description: 'Light-motion curve: nod, jump, sway, startle, tremble, ponder, breathe, stomp, rush, peek, pulse, pop, offer, lean, droop, dance' },
        icon: { type: 'string', description: 'Pixel badge icon: none, spark, heart, tear, check, question, alert, sleep, steam, note, cross, bubble, dots, bolt, arrow, petal' },
        renderStyle: { type: 'string', enum: ['hd', 'pixel'], description: 'hd (512x512) or pixel (320x320)' },
        ink: { type: 'string', description: 'Caption/badge ink hex color (default #181A22)' },
        tint: { type: 'string', description: 'Icon tint hex color (default #FF2A55)' },
        cols: { type: 'integer', description: 'Atlas grid columns (default 1)' },
        rows: { type: 'integer', description: 'Atlas grid rows (default 1)' },
        cellCol: { type: 'integer', description: 'Selected cell column (default 0)' },
        cellRow: { type: 'integer', description: 'Selected cell row (default 0)' },
      },
    },
    handler: async (args) => runGifFactoryRender(args),
  })

  // ── 4. OpenMotion 状态与启动桥接 ──────────────────────────────────────────
  .registerTool({
    name: 'art_openmotion_status',
    description:
      'Check OpenMotion Studio preview service (:4173), FFmpeg/FFprobe availability, and existing video/design/game projects in MOTION_DATA_DIR.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => getOpenMotionStatus(),
  })
  .registerTool({
    name: 'art_openmotion_ensure',
    description: 'Ensure OpenMotion Studio preview server is running (reuses existing instance or spawns preview.ts in background with FFmpeg env).',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => ensureOpenMotionService(),
  })

  // ── 5. Gemini Web 多模态工具 ──────────────────────────────────────────────
  .registerTool({
    name: 'art_gemini_probe',
    description: 'Inspect Gemini Web kernel status, cookie pool, image_upscale setting, 5h video quota, and official GEMINI_API_KEY.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => {
      const s = loadSettings();
      const [diag, geminiWeb] = await Promise.all([
        testConnections('geminiMedia', s),
        getGeminiWebStatus(s, { includeUpdateCheck: false, includeVideoQuota: true }).catch(() => null),
      ]);
      return { ...diag.geminiMedia, geminiWeb, omniVideoScriptPath: OMNI_VIDEO_SCRIPT };
    },
  })
  .registerTool({
    name: 'art_gemini_web_control',
    description: 'Manage gemini-web2api-go kernel lifecycle, passwordless login, cookie import, keepalive, runtime config, and video quota.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'status', 'start_kernel', 'restart_kernel', 'check_update', 'install_kernel',
            'login_open', 'login_confirm', 'login_cancel', 'import_system', 'keepalive_now',
            'keepalive_start', 'keepalive_stop', 'keepalive_status',
            'video_quota', 'test', 'get_config', 'set_config', 'delete_cookie', 'check_cookie',
          ],
        },
        cookieId: { type: 'string' },
        config: { type: 'object' },
        prompt: { type: 'string' },
        browser: { type: 'string', enum: ['auto', 'edge', 'chrome'] },
        label: { type: 'string' },
        cleanMode: { type: 'boolean' },
        closeWindow: { type: 'boolean' },
        version: { type: 'string' },
        force: { type: 'boolean' },
        hours: { type: 'integer' },
      },
      required: ['action'],
    },
    handler: async (args) => {
      const s = loadSettings();
      switch (args.action) {
        case 'status': return getGeminiWebStatus(s, { includeUpdateCheck: false, includeVideoQuota: true });
        case 'start_kernel': return startKernel(s);
        case 'restart_kernel': return restartKernel(s);
        case 'check_update': {
          const [upd, st] = await Promise.all([
            checkKernelLatestVersion(s),
            getGeminiWebStatus(s, { includeUpdateCheck: false, includeVideoQuota: false }),
          ]);
          return { ...upd, currentVersion: st.kernel?.version || null, binExists: Boolean(st.endpoint?.binExists) };
        }
        case 'install_kernel': return installOrUpdateKernel(s, { version: args.version || '', force: Boolean(args.force) });
        case 'login_open': return openLoginBrowser(s, { cleanMode: args?.cleanMode });
        case 'login_confirm': return confirmLoginBrowser(s, { label: args.label || 'antigravity-browser', closeWindow: args.closeWindow !== false });
        case 'login_cancel': return cancelLoginBrowser(s);
        case 'import_system': return importFromSystemBrowser(s, { browser: args.browser || 'auto', label: args.label || 'system-browser' });
        case 'keepalive_now': return runKeepAliveTick(s);
        case 'keepalive_start': return startKeepAliveDaemon(s);
        case 'keepalive_stop': return stopKeepAliveDaemon(s);
        case 'keepalive_status': return getKeepAliveDaemonStatus(s);
        case 'video_quota': return getVideoQuota(resolveGeminiWebEndpoint(s), args.hours || 8);
        case 'test': return testKernelChat(resolveGeminiWebEndpoint(s), { prompt: args.prompt || 'hi' });
        case 'get_config': return getKernelConfig(resolveGeminiWebEndpoint(s));
        case 'set_config': return updateKernelConfig(resolveGeminiWebEndpoint(s), args.config || {});
        case 'delete_cookie': return deleteCookie(resolveGeminiWebEndpoint(s), args.cookieId);
        case 'check_cookie': return checkCookie(resolveGeminiWebEndpoint(s), args.cookieId);
        default: throw new Error(`Unsupported action: ${args.action}`);
      }
    },
  })
  .registerTool({
    name: 'art_gemini_image',
    description: 'Generate or edit images via Gemini Nano Banana (gemini-image). Supports referenceImages (up to 6) and 2K upscale.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        referenceImages: { type: 'array', items: { type: 'string' } },
        aspectRatio: { type: 'string' },
        upscale: { type: 'boolean' },
        model: { type: 'string' },
        outPath: { type: 'string' },
        timeoutMs: { type: 'integer' },
      },
      required: ['prompt'],
    },
    handler: async (args) => {
      const s = loadSettings();
      const res = await generateGeminiImage(s, {
        prompt: String(args.prompt),
        referenceImages: args.referenceImages,
        aspectRatio: args.aspectRatio,
        upscale: typeof args.upscale === 'boolean' ? args.upscale : undefined,
        model: args.model || s.geminiMedia.imageModel || 'gemini-image',
        outPath: args.outPath,
        timeoutMs: Number(args.timeoutMs) || 180000,
      });
      const archivedPaths = (res.savedFiles || []).map((fp) => mirrorFileToDir(fp, s.geminiMedia.outputDir)).filter(Boolean);
      return { ...res, archivedPath: archivedPaths[0] || null, archivedPaths };
    },
  })
  .registerTool({
    name: 'art_gemini_music',
    description: 'Generate music via Gemini Lyria (gemini-music) through local gemini-web kernel.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        lyrics: { type: 'string' },
        instrumental: { type: 'boolean' },
        model: { type: 'string' },
        outPath: { type: 'string' },
        timeoutMs: { type: 'integer' },
      },
      required: ['prompt'],
    },
    handler: async (args) => {
      const s = loadSettings();
      const res = await generateGeminiMusic(s, {
        prompt: String(args.prompt),
        lyrics: args.lyrics || '',
        instrumental: Boolean(args.instrumental),
        model: args.model || s.geminiMedia.musicModel || 'gemini-music',
        outPath: args.outPath,
        timeoutMs: Number(args.timeoutMs) || 180000,
      });
      return { ...res, archivedPath: mirrorFileToDir(res.savedPath, s.geminiMedia.outputDir) };
    },
  })
  .registerTool({
    name: 'art_gemini_video',
    description: 'Generate or extend video via gemini_web async /v1/videos (Veo) or official_api (gemini-omni-1.2-flash).',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        channel: { type: 'string', enum: ['gemini_web', 'official_api'] },
        duration: { type: 'integer' },
        aspectRatio: { type: 'string', enum: ['16:9', '9:16'] },
        resolution: { type: 'string', enum: ['360p', '720p', '1080p', '4k'] },
        firstFrame: { type: 'string' },
        lastFrame: { type: 'string' },
        extendFromVideoId: { type: 'string' },
        outPath: { type: 'string' },
        timeoutMs: { type: 'integer' },
      },
      required: ['prompt'],
    },
    handler: async (args) => {
      const s = loadSettings();
      const channel = args.channel || 'gemini_web';
      if (channel === 'gemini_web') {
        const res = await generateGeminiVideoAsync(s, {
          model: s.geminiMedia.videoModel || 'gemini-video',
          prompt: String(args.prompt),
          aspectRatio: args.aspectRatio || '16:9',
          firstFrame: args.firstFrame || '',
          extendFromVideoId: args.extendFromVideoId || '',
          outPath: args.outPath,
          timeoutMs: Number(args.timeoutMs) || 300000,
        });
        return { ...res, archivedPath: mirrorFileToDir(res.savedPath, s.geminiMedia.outputDir) };
      }
      const keyEnv = s.geminiMedia.officialApiKeyEnv || 'GEMINI_API_KEY';
      if (!resolveEnvKeyStatus(keyEnv)) throw new Error(`Missing environment variable ${keyEnv}`);
      if (!fs.existsSync(OMNI_VIDEO_SCRIPT)) throw new Error(`Missing script: ${OMNI_VIDEO_SCRIPT}`);
      const outFile = resolveTargetOutPath(args.outPath, s.geminiMedia.outputDir, 'veo', '.mp4');
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      const cliArgs = [OMNI_VIDEO_SCRIPT, String(args.prompt), '--output', outFile];
      if (args.duration) cliArgs.push('--duration', String(args.duration));
      if (args.aspectRatio) cliArgs.push('--aspect-ratio', String(args.aspectRatio));
      if (args.resolution) cliArgs.push('--resolution', String(args.resolution));
      if (args.firstFrame) cliArgs.push('--first-frame', path.resolve(String(args.firstFrame)));
      if (args.lastFrame) cliArgs.push('--last-frame', path.resolve(String(args.lastFrame)));
      const pyExe = resolvePythonExe();
      return new Promise((resolve, reject) => {
        const child = spawn(pyExe, ['-X', 'utf8', ...cliArgs], {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          env: { ...process.env, GEMINI_API_KEY: process.env[keyEnv] },
        });
        let stdout = '';
        let stderr = '';
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', (c) => (stdout += c));
        child.stderr.on('data', (c) => (stderr += c));
        child.on('error', reject);
        child.on('close', (code) => {
          if (code !== 0) return reject(new Error(stderr || stdout || `generate_video.py exited ${code}`));
          resolve({
            ok: true,
            channel,
            model: s.geminiMedia.officialVideoModel,
            outPath: outFile,
            archivedPath: mirrorFileToDir(outFile, s.geminiMedia.outputDir),
            logs: stdout.slice(-2000),
          });
        });
      });
    },
  })
  .registerTool({
    name: 'art_gemini_canvas',
    description: 'Generate interactive HTML / Markdown / code artifacts using gemini-canvas via local gemini-web kernel.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        model: { type: 'string' },
        outPath: { type: 'string' },
        timeoutMs: { type: 'integer' },
      },
      required: ['prompt'],
    },
    handler: async (args) => {
      const s = loadSettings();
      const res = await generateGeminiCanvas(s, {
        prompt: String(args.prompt),
        model: args.model || s.geminiMedia.canvasModel || 'gemini-canvas',
        outPath: args.outPath,
        timeoutMs: Number(args.timeoutMs) || 180000,
      });
      return { ...res, archivedPath: mirrorFileToDir(res.savedPath, s.geminiMedia.outputDir) };
    },
  })
  .registerTool({
    name: 'art_gemini_tts',
    description: 'Synthesize speech audio via official Gemini TTS model (gemini-3.8-flash-tts) using GEMINI_API_KEY.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        voiceName: { type: 'string' },
        model: { type: 'string' },
        outPath: { type: 'string' },
      },
      required: ['text'],
    },
    handler: async (args) => {
      const s = loadSettings();
      const keyEnv = s.geminiMedia.officialApiKeyEnv || 'GEMINI_API_KEY';
      const apiKey = process.env[keyEnv]?.trim();
      if (!apiKey) throw new Error(`Missing environment variable ${keyEnv}`);
      const model = args.model || s.geminiMedia.officialTtsModel || 'gemini-3.8-flash-tts';
      const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          model,
          input: String(args.text),
          response_modalities: ['audio'],
          generation_config: { speech_config: { voice_config: { prebuilt_voice_config: { voice_name: args.voiceName || 'Kore' } } } },
        }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(`Gemini TTS HTTP ${resp.status}: ${JSON.stringify(json).slice(0, 300)}`);
      const audioPart = (json?.outputs || []).find((o) => o?.type === 'audio' || o?.mime_type?.startsWith('audio/'));
      if (!audioPart?.data) throw new Error('Gemini TTS returned no audio data');
      const dest = resolveTargetOutPath(args.outPath, s.geminiMedia.outputDir, 'gemini_tts', '.wav');
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, Buffer.from(audioPart.data, 'base64'));
      return { ok: true, model, outPath: dest, archivedPath: mirrorFileToDir(dest, s.geminiMedia.outputDir) };
    },
  })

  // ── 6. Google Flow 视频与音乐 ─────────────────────────────────────────────
  .registerTool({
    name: 'art_flow_probe',
    description: 'Inspect Google Flow channels (flow2api proxy, gemini-web :8083, official GEMINI_API_KEY) and Ultra credit ledger.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => {
      const s = loadSettings();
      const [proxy, diag, webStatus] = await Promise.all([
        probeFlowProxy(s),
        testConnections('geminiMedia', s),
        getGeminiWebStatus(s, { includeUpdateCheck: false, includeVideoQuota: true }).catch(() => null),
      ]);
      const { path: ledgerPath, ledger } = loadQuotaLedger();
      return {
        ok: true,
        flowProxy: proxy,
        geminiWeb: {
          baseUrl: diag.geminiMedia.webBaseUrl,
          online: diag.geminiMedia.webKernelOnline,
          version: webStatus?.kernel?.version || null,
          cookiesEnabled: webStatus?.cookies?.enabled ?? 0,
          videoQuota: webStatus?.videoQuota || null,
        },
        webUrls: { flow: s.googleFlow.flowWebUrl, flowMusic: s.googleFlow.flowMusicWebUrl },
        outputDir: s.googleFlow.outputDir,
        quotaLedgerPath: ledgerPath,
        quotaSummary: {
          flowVideoRemainingMonthly: Math.max(0, ledger.flow.monthlyVideoCreditsBudget - ledger.flow.usedVideoCreditsThisMonth),
          flowDailyRefreshRemaining: Math.max(0, ledger.flow.dailyRefreshBudget - ledger.flow.usedDailyRefreshToday),
          flowMusicRemainingMonthly: Math.max(0, ledger.flow.monthlyMusicCreditsBudget - ledger.flow.usedMusicCreditsThisMonth),
        },
      };
    },
  })
  .registerTool({
    name: 'art_flow_route',
    description: 'Recommend optimal Google Flow / Gemini model based on intent (video_draft, video_clip, video_hero, music, image).',
    inputSchema: {
      type: 'object',
      properties: {
        intent: { type: 'string', enum: ['video_draft', 'video_clip', 'video_hero', 'music', 'image'] },
        preferZeroCost: { type: 'boolean' },
      },
      required: ['intent'],
    },
    handler: async (args) => {
      const intent = args.intent;
      if (intent === 'video_draft' || (args.preferZeroCost && intent.startsWith('video'))) {
        return { ok: true, recommended: FLOW_VIDEO_MODELS['veo-lite'], alternative: FLOW_VIDEO_MODELS['gemini-video'] };
      }
      if (intent === 'video_clip') {
        return { ok: true, recommended: FLOW_VIDEO_MODELS['veo-fast'], alternative: FLOW_VIDEO_MODELS['gemini-video'] };
      }
      if (intent === 'video_hero') {
        return { ok: true, recommended: FLOW_VIDEO_MODELS['veo-quality'], alternative: FLOW_VIDEO_MODELS['veo-fast'] };
      }
      if (intent === 'music') {
        return { ok: true, recommended: FLOW_MUSIC_MODELS['flow-music'], alternative: FLOW_MUSIC_MODELS['gemini-music'] };
      }
      return { ok: true, recommended: { id: 'gemini-image', uiLabel: 'Nano Banana (gemini-image)', creditsPerImage: 0 } };
    },
  })
  .registerTool({
    name: 'art_flow_video',
    description: 'Generate video across Flow models (veo-lite, veo-fast, veo-quality, gemini-video) or return browser execution plan.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        model: { type: 'string', enum: ['auto', 'veo-lite', 'veo-fast', 'veo-quality', 'gemini-video'] },
        aspectRatio: { type: 'string', enum: ['16:9', '9:16'] },
        firstFrame: { type: 'string' },
        extendFromVideoId: { type: 'string' },
        outPath: { type: 'string' },
        recordCredits: { type: 'boolean' },
      },
      required: ['prompt'],
    },
    handler: async (args) => {
      const s = loadSettings();
      const prompt = String(args.prompt || '').trim();
      const requestedModel = args.model || s.googleFlow.defaultVideoModel || 'veo-fast';
      const targetModel = requestedModel === 'auto' ? 'veo-fast' : requestedModel;
      const modelMeta = FLOW_VIDEO_MODELS[targetModel] || FLOW_VIDEO_MODELS['veo-fast'];
      const outFile = resolveTargetOutPath(args.outPath, s.googleFlow.outputDir, targetModel.replace(/[^a-z0-9_-]/gi, '_'), '.mp4');

      const proxy = await probeFlowProxy(s);
      if (proxy.configured && proxy.reachable) {
        const apiKey = process.env[s.googleFlow.proxyApiKeyEnv || 'FLOW_API_KEY']?.trim() || '';
        const res = await callOpenAiMediaProxy({ baseUrl: proxy.baseUrl, apiKey, model: targetModel, prompt, outFile });
        if (args.recordCredits !== false) {
          recordQuotaEvent({ service: 'flow_video', model: targetModel, amount: modelMeta.creditsPerClip, note: prompt.slice(0, 60) });
        }
        return { ok: Boolean(res.savedPath), channel: 'flow_proxy', model: targetModel, ...res };
      }
      if (targetModel === 'gemini-video' || requestedModel === 'auto') {
        try {
          const res = await generateGeminiVideoAsync(s, {
            model: s.geminiMedia.videoModel || 'gemini-video',
            prompt,
            aspectRatio: args.aspectRatio || '16:9',
            firstFrame: args.firstFrame || '',
            extendFromVideoId: args.extendFromVideoId || '',
            outPath: outFile,
          });
          if (res.ok || requestedModel === 'gemini-video') return res;
        } catch (err) {
          if (requestedModel === 'gemini-video') return { ok: false, channel: 'gemini_web', error: err.message };
        }
      }
      return {
        ok: true,
        mode: 'browser_subagent_required',
        targetUrl: s.googleFlow.flowWebUrl || 'https://labs.google/fx/tools/flow',
        model: modelMeta,
        aspectRatio: args.aspectRatio || '16:9',
        prompt,
        saveToDir: expandTilde(s.googleFlow.outputDir || path.join(getDefaultPicRoot(), 'gemini')),
        suggestedOutFile: outFile,
      };
    },
  })
  .registerTool({
    name: 'art_flow_music',
    description: 'Generate music via Flow Music or Gemini Lyria, or return browser execution plan.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        model: { type: 'string', enum: ['auto', 'flow-music', 'gemini-music'] },
        outPath: { type: 'string' },
      },
      required: ['prompt'],
    },
    handler: async (args) => {
      const s = loadSettings();
      const prompt = String(args.prompt || '').trim();
      const requested = args.model || s.googleFlow.defaultMusicModel || 'flow-music';
      const outFile = resolveTargetOutPath(args.outPath, s.googleFlow.outputDir, 'flow_music', '.mp3');
      const proxy = await probeFlowProxy(s);
      if (proxy.configured && proxy.reachable) {
        const apiKey = process.env[s.googleFlow.proxyApiKeyEnv || 'FLOW_API_KEY']?.trim() || '';
        const res = await callOpenAiMediaProxy({ baseUrl: proxy.baseUrl, apiKey, model: requested === 'auto' ? 'flow-music' : requested, prompt, outFile });
        recordQuotaEvent({ service: 'flow_music', model: 'flow-music', amount: 20, note: prompt.slice(0, 60) });
        return { ok: Boolean(res.savedPath), channel: 'flow_proxy', ...res };
      }
      if (requested === 'gemini-music' || requested === 'auto') {
        try {
          const res = await generateGeminiMusic(s, { model: s.geminiMedia.musicModel || 'gemini-music', prompt, outPath: outFile });
          if (res.ok || requested === 'gemini-music') return res;
        } catch (err) {
          if (requested === 'gemini-music') return { ok: false, channel: 'gemini_web', error: err.message };
        }
      }
      return {
        ok: true,
        mode: 'browser_subagent_required',
        targetUrl: s.googleFlow.flowMusicWebUrl || 'https://flow.music.google',
        model: FLOW_MUSIC_MODELS['flow-music'],
        prompt,
        saveToDir: expandTilde(s.googleFlow.outputDir || path.join(getDefaultPicRoot(), 'gemini')),
        suggestedOutFile: outFile,
      };
    },
  })
  .registerTool({
    name: 'art_flow_quota',
    description: 'View or update persistent Ultra credit ledger for Flow, Flow Music, Jules, and Colab.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'record', 'reset_daily', 'reset_monthly'] },
        service: { type: 'string', enum: ['jules', 'colab', 'flow_video', 'flow_music'] },
        model: { type: 'string' },
        amount: { type: 'number' },
        note: { type: 'string' },
      },
      required: ['action'],
    },
    handler: async (args) => {
      if (args.action === 'record') {
        return { ok: true, ...recordQuotaEvent({ service: args.service, model: args.model, amount: args.amount, note: args.note }) };
      }
      const { path: fp, ledger } = loadQuotaLedger();
      if (args.action === 'reset_daily') {
        ledger.jules.tasksCreatedToday = 0;
        ledger.flow.usedDailyRefreshToday = 0;
        ledger.flow.veoLiteClipsToday = 0;
        saveQuotaLedger(ledger, fp);
      } else if (args.action === 'reset_monthly') {
        ledger.colab.usedComputeUnitsThisMonth = 0;
        ledger.flow.usedVideoCreditsThisMonth = 0;
        ledger.flow.veoFastClipsThisMonth = 0;
        ledger.flow.usedMusicCreditsThisMonth = 0;
        ledger.flow.musicTracksThisMonth = 0;
        saveQuotaLedger(ledger, fp);
      }
      return { ok: true, path: fp, ledger };
    },
  })
  .registerTool({
    name: 'art_flow_queue',
    description: 'Manage Flow storyboard & music queue (list, add_video, add_music, update_status, remove, clear_done, export_browser_plan).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add_video', 'add_music', 'update_status', 'remove', 'clear_done', 'export_browser_plan'] },
        id: { type: 'string' },
        title: { type: 'string' },
        model: { type: 'string' },
        aspectRatio: { type: 'string', enum: ['16:9', '9:16'] },
        prompt: { type: 'string' },
        scenes: { type: 'array', items: { type: 'object' } },
        lyrics: { type: 'string' },
        refinements: { type: 'array', items: { type: 'string' } },
        status: { type: 'string', enum: ['queued', 'running', 'done', 'failed'] },
        outputFiles: { type: 'array', items: { type: 'string' } },
        notes: { type: 'string' },
      },
      required: ['action'],
    },
    handler: async (args) => {
      switch (args.action) {
        case 'list': { const q = loadFlowQueue(); return { ok: true, path: q.path, count: q.items.length, items: q.items }; }
        case 'add_video': return { ok: true, ...addFlowVideoJob(args) };
        case 'add_music': return { ok: true, ...addFlowMusicJob(args) };
        case 'update_status': return { ok: true, ...updateFlowJob(args.id, { status: args.status, outputFiles: args.outputFiles, notes: args.notes }) };
        case 'remove': return { ok: true, ...deleteFlowJob(args.id) };
        case 'clear_done': {
          const { path: fp, items } = loadFlowQueue();
          const kept = items.filter((it) => it.status !== 'done');
          saveFlowQueue(kept, fp);
          return { ok: true, path: fp, removed: items.length - kept.length, items: kept };
        }
        case 'export_browser_plan': {
          const { items } = loadFlowQueue();
          const job = args.id ? items.find((it) => it.id === args.id) : items.find((it) => it.status === 'queued') || items[0];
          if (!job) throw new Error('No matching Flow job found');
          return { ok: true, job, plan: buildBrowserExecutionPlan(job) };
        }
        default: throw new Error(`Unsupported queue action: ${args.action}`);
      }
    },
  })
  .registerTool({
    name: 'art_flow_launch_browser',
    description: 'Launch dedicated Chrome/Edge window with persistent Google profile to Flow or Flow Music.',
    inputSchema: {
      type: 'object',
      properties: { target: { type: 'string', enum: ['flow', 'flow_music'] } },
    },
    handler: async (args) => launchFlowBrowser(args?.target || 'flow'),
  })

  // ── 7. ComfyUI & 公共搜图 ─────────────────────────────────────────────────
  .registerTool({
    name: 'art_comfyui_workflows',
    description: 'Scan configured ComfyUI directories for .json workflow files.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => listComfyWorkflows(),
  })
  .registerTool({
    name: 'art_comfyui_reference',
    description: 'Read DSH comfyui-image reference docs (MODEL-GALLERY.md, PROMPT-RECIPES.md, lora-index.json) and aieasy-* workflow skill packs.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['index', 'read_doc', 'read_skill_pack'] },
        doc: { type: 'string' },
        pack: { type: 'string' },
        query: { type: 'string' },
        maxChars: { type: 'integer' },
      },
    },
    handler: async (args) => {
      const s = loadSettings();
      const idx = listDshComfyReferences(s);
      const action = args?.action || 'index';
      if (action === 'index') return { ok: true, ...idx };
      if (action === 'read_doc') {
        const docName = String(args?.doc || 'SKILL.md').trim();
        const fp = resolveInsideDir(idx.comfyImageSkillDir, docName);
        if (!fs.existsSync(fp)) throw new Error(`Doc not found: ${fp}`);
        return { ok: true, doc: docName, path: fp, ...filterTextByQuery(fs.readFileSync(fp, 'utf8'), args?.query, args?.maxChars) };
      }
      if (action === 'read_skill_pack') {
        const needle = String(args?.pack || '').trim().toLowerCase();
        const match = idx.skillPacks.find((p) => p.name.toLowerCase() === needle) || idx.skillPacks.find((p) => p.name.toLowerCase().includes(needle));
        if (!match) throw new Error(`Skill pack not found: ${args?.pack}`);
        const packDir = path.dirname(match.skillFile);
        const files = [{ rel: 'SKILL.md', full: match.skillFile }, ...match.referenceFiles.map((rf) => ({ rel: path.join('references', rf), full: resolveInsideDir(packDir, path.join('references', rf)) }))];
        const combined = files.map((f) => `# === ${f.rel} ===\n${fs.readFileSync(f.full, 'utf8')}`).join('\n\n');
        return { ok: true, pack: match.name, packDir, files: files.map((f) => f.rel), ...filterTextByQuery(combined, args?.query, args?.maxChars) };
      }
      throw new Error(`Unsupported action: ${action}`);
    },
  })
  .registerTool({
    name: 'art_comfyui_queue',
    description: 'Submit ComfyUI API prompt JSON (or workflowPath) to local ComfyUI and export outputs to settings.comfyui.outputDir.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'object' },
        workflowPath: { type: 'string' },
        waitForCompletion: { type: 'boolean' },
        outputDir: { type: 'string' },
        timeoutMs: { type: 'integer' },
      },
    },
    handler: async (args) => {
      const s = loadSettings();
      const base = String(s.comfyui.serverUrl || 'http://127.0.0.1:8188').replace(/\/+$/, '');
      const graph = args?.prompt || (args?.workflowPath ? JSON.parse(fs.readFileSync(String(args.workflowPath), 'utf8')) : null);
      if (!graph || typeof graph !== 'object') throw new Error('Provide prompt object or workflowPath');
      const resp = await fetch(`${base}/prompt`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: graph }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(`ComfyUI /prompt HTTP ${resp.status}: ${JSON.stringify(data)}`);
      const targetDir = expandTilde(args?.outputDir || s.comfyui.outputDir || path.join(getDefaultPicRoot(), 'comfyui'));
      const waitMs = Number(args?.timeoutMs) || 180000;
      if (data?.prompt_id && args?.waitForCompletion !== false) {
        const exp = await exportComfyPromptOutputs(base, data.prompt_id, targetDir, waitMs);
        return { ok: true, serverUrl: base, ...data, outputDir: exp.outputDir, savedFiles: exp.savedFiles, exportTimedOut: Boolean(exp.timedOut), exportError: exp.error || null };
      }
      if (data?.prompt_id) exportComfyPromptOutputs(base, data.prompt_id, targetDir, waitMs).catch(() => {});
      return { ok: true, serverUrl: base, ...data, outputDir: path.resolve(targetDir), savedFiles: [] };
    },
  })
  .registerTool({
    name: 'art_image_hunt',
    description: 'SSRF-safe public image search across Wikimedia Commons or Safebooru.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        source: { type: 'string', enum: ['wikimedia', 'safebooru'] },
        limit: { type: 'integer' },
      },
      required: ['query'],
    },
    handler: async (args) => {
      const q = String(args.query || '').trim();
      const limit = Math.max(1, Math.min(20, Number(args.limit) || 8));
      if (args.source === 'safebooru') {
        const res = await safeFetch(`https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1&limit=${limit}&tags=${encodeURIComponent(q.replace(/\s+/g, '_'))}`, 120000, { allowPorts: [443] });
        const arr = JSON.parse(res.body || '[]');
        return untrustedData({ source: 'safebooru', results: (Array.isArray(arr) ? arr : []).slice(0, limit) });
      }
      const res = await safeFetch(`https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(q)}&gsrlimit=${limit}&prop=imageinfo&iiprop=url|mime|size&format=json`, 120000, { allowPorts: [443] });
      const pages = Object.values(JSON.parse(res.body)?.query?.pages || {});
      return untrustedData({
        source: 'wikimedia',
        results: pages.slice(0, limit).map((p) => ({ title: p.title, url: p.imageinfo?.[0]?.url || '', width: p.imageinfo?.[0]?.width, height: p.imageinfo?.[0]?.height })),
      });
    },
  })
  .registerTool({
    name: 'art_image_search',
    description:
      'Unified single-entry image search & reverse image lookup: mode="anime" (Booru ZH->EN tags + e621 auth + Pixiv/Wallhaven/Safebooru), mode="photo" (14 stock/web/Iconify icon sources), mode="reverse" (SauceNAO API + e621 IQDB + Danbooru IQDB + Bing Visual via imagePath or imageUrl), mode="sources" (readiness & masked API key status).',
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['anime', 'photo', 'reverse', 'sources'],
          description: 'Search mode (auto-inferred from imagePath/imageUrl -> reverse, query -> anime, else sources)',
        },
        query: { type: 'string', description: 'Text search query (for anime/photo modes)' },
        count: { type: 'integer', description: 'Target count (anime: default 6 max 40; photo: default 8 max 40)' },
        rating: { type: 'string', enum: ['s', 'q', 'e', 'any'], description: 'Safety rating filter for anime (default s)' },
        tags: { type: 'string', description: 'Extra booru tags for anime mode' },
        engine: { type: 'string', description: 'Preset engine (anime: anime|moe|booru|furry; photo: auto|intl|cc|both|icons)' },
        sources: { type: 'string', description: 'Comma-separated explicit sources' },
        minPixels: { type: 'integer', description: 'Minimum longer-side pixel size' },
        noAI: { type: 'boolean', description: 'Filter out AI-generated tag/sources (anime)' },
        collection: { type: 'string', description: 'Iconify collection when engine=icons' },
        color: { type: 'string', description: 'Icon tint hex color e.g. #181717' },
        outDir: { type: 'string', description: 'Output directory under default picture root or workspace' },
        imagePath: { type: 'string', description: 'Local image file path (for mode="reverse")' },
        imageUrl: { type: 'string', description: 'Public HTTP/HTTPS image URL (for mode="reverse")' },
        engines: {
          description: 'Reverse engines (array or comma-separated): saucenao, e621, danbooru, bing',
          oneOf: [
            { type: 'string' },
            { type: 'array', items: { type: 'string', enum: ['saucenao', 'e621', 'danbooru', 'bing'] } },
          ],
        },
        minScore: { type: 'number', description: 'Minimum similarity score threshold for reverse mode (default 60)' },
        timeoutMs: { type: 'integer', description: 'Execution timeout in milliseconds' },
      },
    },
    handler: async (args) => {
      const res = await runUnifiedImageSearch(args || {}, loadSettings());
      return res?.mode === 'reverse' ? untrustedData(res) : res;
    },
  })
  .registerTool({
    name: 'art_anime_search',
    description:
      '[Compatibility alias of art_image_search(mode="anime")] Unified anime/character reference search: Booru Chinese-to-tag resolution + e621/Danbooru + Pixiv/Wallhaven/Safebooru merged & deduplicated.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Character name or query' },
        count: { type: 'integer', description: 'Target count (default 6, max 40)' },
        rating: { type: 'string', enum: ['s', 'q', 'e', 'any'] },
        tags: { type: 'string' },
        engine: { type: 'string', enum: ['anime', 'moe', 'booru', 'furry'] },
        sources: { type: 'string' },
        minPixels: { type: 'integer' },
        noAI: { type: 'boolean' },
        outDir: { type: 'string' },
      },
      required: ['query'],
    },
    handler: (args) => runAnimeSearch(args, loadSettings()),
  })
  .registerTool({
    name: 'art_photo_search',
    description: '[Compatibility alias of art_image_search(mode="photo")] Unified general photo/stock/icon search (dsh-image-merge across 14 sources).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        count: { type: 'integer' },
        engine: { type: 'string', enum: ['auto', 'intl', 'cc', 'both', 'icons'] },
        sources: { type: 'string' },
        minPixels: { type: 'integer' },
        collection: { type: 'string' },
        color: { type: 'string' },
        outDir: { type: 'string' },
      },
      required: ['query'],
    },
    handler: (args) => runPhotoSearch(args, loadSettings()),
  })
  .registerTool({
    name: 'art_image_merge_sources',
    description: '[Compatibility alias of art_image_search(mode="sources")] Inspect dsh-image-merge and reverse-image source availability & masked credential readiness.',
    inputSchema: { type: 'object', properties: {} },
    handler: () => getImageMergeSources(loadSettings()),
  })

  // ── 8. DrawAI 画布、复刻与音视频 (dsh-drawai 7th engine) ─────────────────
  .registerTool({
    name: 'art_drawai_status',
    description: 'Inspect DrawAI 7th engine installation, capabilities, runtime components (videoRuntime/assets/styleFrames/ffmpeg/browser), and optionally list workspace .drawai/.drawio canvases.',
    inputSchema: {
      type: 'object',
      properties: {
        includeDocs: { type: 'boolean', description: 'Also return matching workspace documents (default true)' },
        query: { type: 'string', description: 'Optional document filename filter' },
      },
    },
    handler: async (args) => {
      const s = loadSettings();
      const status = await getDrawAiStatus(s);
      if (args?.includeDocs !== false) {
        const docs = await listDrawAiDocs(args?.query || '', s);
        return { ...status, docs: docs.docs };
      }
      return status;
    },
  })
  .registerTool({
    name: 'art_drawai_read',
    description: 'Read nodes, edges, layers, viewBox, and content-hash revision from a DrawAI .drawai or .drawio canvas.',
    inputSchema: {
      type: 'object',
      properties: {
        doc: { type: 'string', description: 'Canvas filename (in DrawAI workspace) or absolute path' },
        page: { type: 'integer', description: 'Page index (0-based, default 0)' },
      },
      required: ['doc'],
    },
    handler: async (args) => readDrawAiDoc(args.doc, args.page || 0),
  })
  .registerTool({
    name: 'art_drawai_apply',
    description: 'Apply structured operations (addNode, addEdge, setLabel, setStyle, setEdge, move, duplicate, order, remove) to a DrawAI canvas with optimistic expectRevision guard, or undo/redo last edit.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['apply', 'undo', 'redo'], description: 'Action (default apply)' },
        doc: { type: 'string', description: 'Canvas filename or path' },
        page: { type: 'integer', description: 'Page index (default 0)' },
        expectRevision: { type: 'string', description: 'Revision hash from art_drawai_read for optimistic concurrency lock' },
        layout: { type: 'string', enum: ['none', 'dagre-tb', 'dagre-lr', 'grid'], description: 'Optional auto-layout mode' },
        ops: {
          type: 'array',
          items: { type: 'object' },
          description: 'Operations list: {op:"addNode"|"addEdge"|"setLabel"|"setStyle"|"setEdge"|"move"|"duplicate"|"order"|"remove", ...}',
        },
      },
      required: ['doc'],
    },
    handler: async (args) => {
      const action = String(args?.action || 'apply').toLowerCase();
      if (action === 'undo') return undoDrawAiDoc(args);
      if (action === 'redo') return redoDrawAiDoc(args);
      return applyDrawAiDoc(args);
    },
  })
  .registerTool({
    name: 'art_drawai_export',
    description: 'Export a DrawAI .drawai / .drawio canvas to vector SVG or headless @resvg/resvg-js PNG inside the DrawAI workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        doc: { type: 'string', description: 'Canvas filename or path' },
        format: { type: 'string', enum: ['svg', 'png'], description: 'Output format (default svg)' },
        scale: { type: 'number', description: 'PNG scale multiplier (default 2)' },
        page: { type: 'integer', description: 'Page index (default 0)' },
        theme: { type: 'string', enum: ['light', 'dark'], description: 'Export theme (default light)' },
        out: { type: 'string', description: 'Optional output filename inside DrawAI workspace' },
      },
      required: ['doc'],
    },
    handler: async (args) => exportDrawAiDoc(args),
  })
  .registerTool({
    name: 'art_drawai_trace',
    description: 'Trace a raster image (PNG/JPG/WebP) or video into editable SVG via DrawAI traceRasterToSvg, optionally embedding it into a target .drawai canvas.',
    inputSchema: {
      type: 'object',
      properties: {
        src: { type: 'string', description: 'Absolute path to input image or video' },
        kind: { type: 'string', enum: ['image', 'video'], description: 'Input media kind (auto-detected if omitted)' },
        colors: { type: 'integer', description: 'Palette color count (2-24, default 16)' },
        preset: { type: 'string', enum: ['default', 'lineart', 'photo', 'simple'], description: 'Tracing preset' },
        removeBg: { type: 'boolean', description: 'Remove solid/white background (default false)' },
        keepText: { type: 'boolean', description: 'Enhance dark linework/text preservation' },
        detail: { type: 'string', description: 'Detail level: low | medium | high (or 0-100)' },
        fps: { type: 'number', description: 'Frame rate for video trace (default 2)' },
        range: { type: 'string', description: 'Time range e.g. "0-5" for video trace' },
        doc: { type: 'string', description: 'Optional target .drawai doc to insert the traced SVG node' },
      },
      required: ['src'],
    },
    handler: async (args) => traceDrawAiImage(args),
  })
  .registerTool({
    name: 'art_drawai_templates',
    description: 'List DrawAI preset canvas templates, create a new .drawai canvas from a template, list workspace canvases, or search 124 Shotcraft cards and 15 MG whole-film styles.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'create', 'docs', 'shots', 'styles'], description: 'Action (default list)' },
        template: { type: 'string', enum: ['blank', 'architecture', 'flow', 'storyboard', 'mindmap'], description: 'Template key when action=create' },
        name: { type: 'string', description: 'New canvas filename when action=create' },
        format: { type: 'string', enum: ['drawai', 'drawio'], description: 'Canvas format when action=create (default drawai)' },
        query: { type: 'string', description: 'Search keyword for docs or shots' },
      },
    },
    handler: async (args) => {
      const action = String(args?.action || 'list').toLowerCase();
      if (action === 'create') return newDrawAiDoc(args);
      if (action === 'docs') return listDrawAiDocs(args?.query || '');
      if (action === 'shots') return getDrawAiShots(args?.query || '');
      if (action === 'styles') return getDrawAiStyles();
      return {
        ok: true,
        templates: Object.values(DRAWAI_TEMPLATES).map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description,
          nodeCount: t.nodes.length,
          edgeCount: t.edges.length,
        })),
      };
    },
  })
  .registerTool({
    name: 'art_drawai_motion',
    description:
      'Run DrawAI Workbuddy Remotion motion pipelines and dsh-drawai v0.4.10 motion-planner tools (status, project, preview, render, apply, job, validate_plan, validate_audio, card_contract, agent_tools, prepare_project, read_project).',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'status',
            'setup',
            'project',
            'preview',
            'render',
            'apply',
            'job',
            'validate_plan',
            'validate_audio',
            'card_contract',
            'agent_tools',
            'prepare_project',
            'read_project',
          ],
          description: 'Motion action',
        },
        doc: { type: 'string', description: 'Associated .drawai doc or project name' },
        projectName: { type: 'string', description: 'Project folder name under workspace/.wb-projects/' },
        spec: { type: ['string', 'object'], description: 'Video spec e.g. "1920x1080@30" or object for prepare_project' },
        duration: { type: 'number', description: 'Duration in seconds' },
        style: { type: 'string', description: 'MG style slug e.g. "09-bauhaus"' },
        cards: { type: 'string', description: 'Shotcraft cards spec' },
        prompt: { type: 'string', description: 'Project brief prompt' },
        frames: { type: 'string', description: 'Frame numbers for preview' },
        range: { type: 'string', description: 'Frame range for pilot render e.g. "0,90"' },
        jobId: { type: 'string', description: 'Job ID when action=job' },
        force: { type: 'boolean' },
        plan: { type: 'object', description: 'MotionPlan object for validate_plan' },
        audioTimeline: { type: 'object', description: 'AudioTimeline object for validate_audio' },
        cardIds: { type: 'array', items: { type: 'string' }, description: 'Shotcraft card IDs for card_contract' },
      },
      required: ['action'],
    },
    handler: async (args) => {
      if (args.action === 'job') return getDrawAiJob(args.jobId);
      return runDrawAiMotion(args);
    },
  })
  .registerTool({
    name: 'art_drawai_audio',
    description: 'Run DrawAI audio & voice workflows: beat/BPM analysis (analyze), track management (list/add/remove/apply), narration synthesis (voice), or sync verification (verify).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['analyze', 'list', 'add', 'remove', 'apply', 'voice', 'verify'], description: 'Audio action' },
        file: { type: 'string', description: 'Audio file path (for analyze or add)' },
        doc: { type: 'string', description: 'Associated .drawai doc or project name' },
        projectName: { type: 'string', description: 'Project folder name' },
        role: { type: 'string', enum: ['bgm', 'sfx', 'voice'] },
        at: { type: 'number', description: 'Start time in seconds' },
        id: { type: 'string', description: 'Cue ID for remove' },
        subAction: { type: 'string', enum: ['list', 'plan', 'say', 'align'], description: 'Subaction for voice' },
        voice: { type: 'string' },
        script: { type: 'string' },
      },
      required: ['action'],
    },
    handler: async (args) => runDrawAiAudio(args),
  })
  .registerTool({
    name: 'art_code_anim_styles',
    description:
      'Browse, search, inspect, compose, and audit the 341 Code Animation style prompts integrated with fy-code-animation v1.0.0 (doctor health check, SHA & dependency audit, task-card contract validation, plus OpenMotion / DrawAI / Gemini Web / Google Flow / ComfyUI matching).',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['overview', 'search', 'get', 'compose', 'doctor', 'audit', 'validate_task'],
          description: 'overview: stats, fy-code-animation status & matching matrix; search: filter styles; get: full prompt + code by id; compose: assemble fy-code-animation production brief; doctor: run fy-code-animation scripts/doctor.py; audit: SHA-verified full prompt & dependency audit; validate_task: validate task.json via scripts/validate_task.py',
        },
        query: { type: 'string', description: 'Keyword filter for search (e.g. "粒子", "水墨", "包豪斯", "剪纸")' },
        series: { type: 'string', description: 'Series filter: AG, M, K, Z, H, L, V, X, R, O, or ALL' },
        engine: { type: 'string', enum: ['all', 'openmotion', 'drawai', 'geminiWeb', 'googleFlow', 'comfyui'], description: 'Filter by recommended engine' },
        stillOnly: { type: 'boolean', description: 'Only return styles with preview still image' },
        limit: { type: 'integer', description: 'Max entries to return (default 40)' },
        offset: { type: 'integer', description: 'Pagination offset' },
        id: { type: 'string', description: 'Style ID for action=get or action=audit (e.g. A1, B3, L36, M1, V11, X10, O1)' },
        ids: { type: 'array', items: { type: 'string' }, description: 'List of style IDs for action=compose' },
        topic: { type: 'string', description: 'Creative topic/copy for action=compose' },
        duration: { type: 'number', description: 'Target video duration in seconds (default 20)' },
        aspect: { type: 'string', description: 'Aspect ratio e.g. 16:9 or 9:16 (default 16:9)' },
        withAudio: { type: 'boolean', description: 'Include BGM/SFX instructions (default true)' },
        phase: { type: 'string', enum: ['card', 'still', 'audition', 'final'], description: 'Delivery phase scope for action=compose (default card)' },
        taskFile: { type: 'string', description: 'Path to task.json file for action=validate_task' },
      },
    },
    handler: async (args) => {
      const action = String(args?.action || 'overview').toLowerCase();
      if (action === 'doctor') return runFySkillDoctor();
      if (action === 'audit') return runFyStyleAudit(args?.id || args?.query);
      if (action === 'validate_task') return runFyValidateTask(args?.taskFile);
      if (action === 'get') return getCodeAnimStyleDetail(args?.id);
      if (action === 'compose') return composeCodeAnimBrief(args || {});
      if (action === 'search') return searchCodeAnimStyles(args || {});
      const cat = loadCodeAnimCatalog();
      if (!cat.ok) return { ...cat, fySkill: getFySkillStatus() };
      return {
        ok: true,
        rootDir: cat.rootDir,
        fySkill: cat.fySkill,
        stats: cat.stats,
        series: cat.meta,
        pluginMatch: cat.pluginMatch,
      };
    },
  })

  // ── 9. Google Stitch (UI/原型) & Genie 4 (实时互动世界) ──────────────────
  .registerTool({
    name: 'art_stitch_call',
    description:
      'Interact with Google Stitch MCP (https://stitch.googleapis.com/mcp): action="status" (list tools & projects), action="call" (invoke any Stitch tool such as create_project, generate_screen_from_text, edit_screens, generate_variants, create_design_system, list_screens, get_screen), or action="download" (save screen HTML & screenshot PNG to E:\\AI\\pic\\stitch).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'call', 'download'], description: 'Operation mode (default status)' },
        tool: { type: 'string', description: 'Stitch MCP tool name when action=call (e.g. create_project, generate_screen_from_text, list_projects, list_screens, get_screen)' },
        args: { type: 'object', description: 'Arguments passed to the Stitch MCP tool' },
        projectId: { type: 'string', description: 'Project ID for action=download' },
        screenId: { type: 'string', description: 'Screen ID for action=download' },
        outDir: { type: 'string', description: 'Optional output directory override' },
      },
    },
    handler: async (args) => {
      const s = loadSettings();
      const action = String(args?.action || 'status').toLowerCase();
      if (action === 'call') return callStitchTool(args?.tool, args?.args || {}, s);
      if (action === 'download') {
        return downloadStitchScreenFiles({ projectId: args?.projectId, screenId: args?.screenId, outDir: args?.outDir }, s);
      }
      return getStitchStatus(s);
    },
  })
  .registerTool({
    name: 'art_genie_status',
    description: 'Inspect Google Genie 4 (models/genie-4) API readiness, @google/genai SDK availability, and Project Genie web URL.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => getGenieStatus(loadSettings()),
  })
  .registerTool({
    name: 'art_genie_session',
    description: 'Create a Genie 4 Live Interactions session + ephemeral auth_token (action="create"), cancel a session (action="cancel"), or open Project Genie web UI (action="launch_web").',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'cancel', 'launch_web'], description: 'Action (default create)' },
        interactionId: { type: 'string', description: 'Interaction ID when action=cancel' },
      },
    },
    handler: async (args) => {
      const s = loadSettings();
      const action = String(args?.action || 'create').toLowerCase();
      if (action === 'cancel') return cancelGenieSession(args?.interactionId, s);
      if (action === 'launch_web') return launchProjectGenieBrowser(s);
      return createGenieSession(s);
    },
  });

server.start();
