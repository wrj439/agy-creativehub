import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveCoreDir() {
  const candidates = [
    path.resolve(__dirname, '..', '..', 'core'), // installed plugin: sidecars/studio/ -> ../../core
    path.resolve(__dirname, '..', 'core'),       // dev workspace: src/sidecar-studio/ -> ../core
    path.join(__dirname, 'core'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'settings-store.mjs'))) return c;
  }
  return candidates[0];
}

const CORE_DIR = resolveCoreDir();
const settingsMod = await import(pathToFileURL(path.join(CORE_DIR, 'settings-store.mjs')).href);
const diagMod = await import(pathToFileURL(path.join(CORE_DIR, 'suite-diagnostics.mjs')).href);
const flowQueueMod = await import(pathToFileURL(path.join(CORE_DIR, 'flow-queue-store.mjs')).href);
const quotaMod = await import(pathToFileURL(path.join(CORE_DIR, 'quota-ledger.mjs')).href);
const flowBrowserMod = await import(pathToFileURL(path.join(CORE_DIR, 'flow-browser-launcher.mjs')).href);
const geminiWebMod = await import(pathToFileURL(path.join(CORE_DIR, 'gemini-web-manager.mjs')).href);
const paintMod = await import(pathToFileURL(path.join(CORE_DIR, 'paint-engine.mjs')).href);
const pixelMod = await import(pathToFileURL(path.join(CORE_DIR, 'pixel-engine.mjs')).href);
const asepriteMod = await import(pathToFileURL(path.join(CORE_DIR, 'aseprite-engine.mjs')).href);
const gifFactoryMod = await import(pathToFileURL(path.join(CORE_DIR, 'gif-factory-engine.mjs')).href);
const omMod = await import(pathToFileURL(path.join(CORE_DIR, 'openmotion-bridge.mjs')).href);
const recipesMod = await import(pathToFileURL(path.join(CORE_DIR, 'collab-recipes.mjs')).href);
const drawaiMod = await import(pathToFileURL(path.join(CORE_DIR, 'drawai-bridge.mjs')).href);
const codeAnimMod = await import(pathToFileURL(path.join(CORE_DIR, 'code-anim-catalog.mjs')).href);
const imageMergeMod = await import(pathToFileURL(path.join(CORE_DIR, 'image-merge-bridge.mjs')).href);
const guideDataMod = await import(pathToFileURL(path.join(CORE_DIR, 'creative-guide-data.mjs')).href);
const sgMod = await import(pathToFileURL(path.join(CORE_DIR, 'supergravity-bridge.mjs')).href);
const stitchMod = await import(pathToFileURL(path.join(CORE_DIR, 'stitch-bridge.mjs')).href);
const genieMod = await import(pathToFileURL(path.join(CORE_DIR, 'genie-bridge.mjs')).href);

const { expandTilde, getDataRoot, getDefaultPicRoot, getSettingsPath, loadSettings, saveSettings, resolveGeminiWebEndpoint } = settingsMod;
const { testConnections, listComfyWorkflows, exportComfyPromptOutputs } = diagMod;
const { addFlowMusicJob, addFlowVideoJob, buildBrowserExecutionPlan, deleteFlowJob, loadFlowQueue, updateFlowJob } = flowQueueMod;
const { loadQuotaLedger, recordQuotaEvent, saveQuotaLedger } = quotaMod;
const { launchFlowBrowser } = flowBrowserMod;
const {
  cancelLoginBrowser, checkCookie, checkKernelLatestVersion, confirmLoginBrowser, deleteCookie,
  generateGeminiCanvas, generateGeminiImage, generateGeminiMusic, generateGeminiVideoAsync,
  getGeminiWebStatus, getKeepAliveDaemonStatus, importFromSystemBrowser, installOrUpdateKernel, openLoginBrowser,
  restartKernel, runKeepAliveTick, startKeepAliveDaemon, startKernel, stopKeepAliveDaemon, testKernelChat, updateKernelConfig,
} = geminiWebMod;
const { deletePaintGalleryFiles, getPaintState, listPaintGallery, resolvePaintPaths, resolveSafePaintFile, runVectorizeDraw, sendPaintControl } = paintMod;
const { deletePixelGalleryFiles, listPixelGallery, resolvePixelPaths, resolveSafePixelFile, runPixelCritique, runPixelQuantize } = pixelMod;
const { getAsepriteStatus, runAsepriteBuild, runAsepriteExport } = asepriteMod;
const { getGifFactoryStatus, listGifFactoryTemplates, runGifFactoryRender } = gifFactoryMod;
const { ensureOpenMotionService, getOpenMotionStatus } = omMod;
const { COLLAB_RECIPES } = recipesMod;
const {
  applyDrawAiDoc, chatDrawAiDoc, exportDrawAiDoc, getDrawAiJob, getDrawAiShots,
  getDrawAiStatus, getDrawAiStyles, listDrawAiDocs, newDrawAiDoc, readDrawAiDoc,
  redoDrawAiDoc, renderDrawAiPreview, resolveSafeDrawAiFile, runDrawAiAudio,
  runDrawAiMotion, traceDrawAiImage, undoDrawAiDoc,
} = drawaiMod;
const {
  getImageMergeSources,
  runAnimeSearch,
  runPhotoSearch,
  runReverseImageSearch,
  runUnifiedImageSearch,
} = imageMergeMod;
const { getCreativeGuidePayload } = guideDataMod;

const VENDOR_ASEPRITE_FILES = new Set(['ase-codec.js', 'editor.js', 'blueprints.js']);
const VENDOR_ASEPRITE_DIR = path.resolve(__dirname, '..', '..', 'vendor', 'dsh-aseprite');
const VENDOR_GENAI_WEB_FILE = path.resolve(__dirname, '..', '..', 'node_modules', '@google', 'genai', 'dist', 'web', 'index.mjs');
const {
  composeCodeAnimBrief, getCodeAnimStyleDetail, loadCodeAnimCatalog,
  resolveSafeCodeAnimFile, runFySkillDoctor, runFyStyleAudit, searchCodeAnimStyles,
} = codeAnimMod;

function readPreloadJs() {
  const candidates = [
    path.join(os.homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
    } catch {}
  }
  return '// Preload stub\n';
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        req.destroy();
        reject(new Error('Payload too large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function listDshComfyReferences(s) {
  const refRoot = expandTilde(s.comfyui.comfyImageSkillDir || path.join(getDataRoot(), 'skills', 'comfyui-image'));
  const packsRoot = expandTilde(s.comfyui.skillsDir || path.join(getDataRoot(), 'comfyui', 'skills'));
  const docs = [];
  if (refRoot && fs.existsSync(refRoot)) {
    for (const ent of fs.readdirSync(refRoot, { withFileTypes: true })) {
      if (ent.isFile() && /^(SKILL|MODEL-GALLERY|PROMPT-RECIPES|IMAGE-TO-PROMPT|REFERENCE-CASES)\.md$|^lora-index\.json$/i.test(ent.name)) {
        docs.push({ name: ent.name, sizeBytes: fs.statSync(path.join(refRoot, ent.name)).size });
      }
    }
  }
  const packs = [];
  if (packsRoot && fs.existsSync(packsRoot)) {
    for (const ent of fs.readdirSync(packsRoot, { withFileTypes: true })) {
      if (ent.isDirectory() && fs.existsSync(path.join(packsRoot, ent.name, 'SKILL.md'))) {
        packs.push({ name: ent.name });
      }
    }
    packs.sort((a, b) => a.name.localeCompare(b.name));
  }
  return { comfyImageSkillDir: refRoot, skillsDir: packsRoot, docs, skillPacks: packs };
}

const PREVIEW_MIME_MAP = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.html': 'text/html; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

export function resolveSafeGeminiMediaFile(fileQuery, customSettings = null) {
  const s = customSettings || loadSettings();
  const raw = String(fileQuery || '').trim();
  if (!raw || raw.includes('\0')) return { ok: false, status: 400, error: 'Missing or invalid file parameter' };
  const rootDir = path.resolve(expandTilde(s.geminiMedia?.outputDir || path.join(getDefaultPicRoot(), 'gemini')));
  const canonicalRoot = fs.existsSync(rootDir) ? fs.realpathSync(rootDir) : rootDir;
  const candidate = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(rootDir, raw);
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  if (!norm(candidate).startsWith(norm(canonicalRoot) + path.sep)) {
    return { ok: false, status: 403, error: 'File path escapes geminiMedia.outputDir' };
  }
  if (!fs.existsSync(candidate)) return { ok: false, status: 404, error: 'Media file not found' };
  const realCandidate = fs.realpathSync(candidate);
  if (!norm(realCandidate).startsWith(norm(canonicalRoot) + path.sep)) {
    return { ok: false, status: 403, error: 'Symlink escapes geminiMedia.outputDir' };
  }
  const st = fs.statSync(realCandidate);
  if (!st.isFile()) return { ok: false, status: 403, error: 'Target is not a file' };
  const contentType = PREVIEW_MIME_MAP[path.extname(realCandidate).toLowerCase()];
  if (!contentType) return { ok: false, status: 403, error: 'Unsupported media preview extension' };
  return { ok: true, filePath: realCandidate, contentType, byteLength: st.size };
}

// ── Route Handlers ─────────────────────────────────────────────────────────
async function handleStudioOverview() {
  const s = loadSettings();
  const [drawai, openmotion, diag, geminiWeb] = await Promise.all([
    getDrawAiStatus(s).catch(() => ({ ok: true, installed: false })),
    getOpenMotionStatus(s),
    testConnections('all', s),
    getGeminiWebStatus(s, { includeUpdateCheck: false, includeVideoQuota: true }).catch(() => null),
  ]);
  const paint = getPaintState(s);
  const paintGallery = listPaintGallery(s);
  const pixelPaths = resolvePixelPaths(s);
  const pixelGallery = listPixelGallery(s);
  const { ledger } = loadQuotaLedger();
  const workflows = listComfyWorkflows(s);
  return {
    status: 200,
    body: {
      ok: true,
      settingsPath: getSettingsPath(),
      engines: {
        drawai: {
          installed: Boolean(drawai?.installed),
          version: drawai?.version || null,
          source: drawai?.source || 'repo',
          docCount: drawai?.docCount ?? 0,
          lastDoc: drawai?.lastDoc || null,
          capabilities: drawai?.capabilities || {},
          runtime: drawai?.runtime || {},
        },
        openmotion,
        paint: { ...paint, galleryCount: paintGallery.count },
        pixel: { paths: pixelPaths, galleryCount: pixelGallery.count },
        geminiWeb: { ...diag.geminiMedia, status: geminiWeb },
        googleFlow: {
          outputDir: s.googleFlow?.outputDir,
          flowWebUrl: s.googleFlow?.flowWebUrl,
          flowMusicWebUrl: s.googleFlow?.flowMusicWebUrl,
          proxyBaseUrl: s.googleFlow?.proxyBaseUrl || '',
          ledger: ledger.flow,
        },
        comfyui: { ...diag.comfyui, workflowCount: workflows.count, outputDir: s.comfyui?.outputDir },
      },
      recipesCount: COLLAB_RECIPES.length,
    },
  };
}

async function handleGetSettings() {
  return { status: 200, body: { ok: true, path: getSettingsPath(), settings: loadSettings() } };
}
async function handlePostSettings(data) {
  const saved = saveSettings((data && data.settings) || data);
  return { status: 200, body: { ok: true, ...saved } };
}
async function handleStudioRecipes(data) {
  const q = String(data?.q || '').trim().toLowerCase();
  const items = q
    ? COLLAB_RECIPES.filter((r) => (r.category + r.title + r.summary).toLowerCase().includes(q))
    : COLLAB_RECIPES;
  return { status: 200, body: { ok: true, count: items.length, recipes: items } };
}

// OpenMotion
async function handleOpenMotionStatus() {
  return { status: 200, body: await getOpenMotionStatus() };
}
async function handleOpenMotionEnsure() {
  try {
    return { status: 200, body: await ensureOpenMotionService() };
  } catch (err) {
    return { status: 500, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}

// Paint (dsh-paint)
async function handlePaintState() {
  return { status: 200, body: getPaintState() };
}
async function handlePaintRun(data) {
  try {
    const res = await runVectorizeDraw({
      src: data?.src,
      size: data?.size,
      trace: data?.trace,
      crop: Boolean(data?.crop),
      label: data?.label || '矢量重绘',
    });
    return { status: 200, body: res };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handlePaintControl(data) {
  try {
    return { status: 200, body: sendPaintControl(data?.action) };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handlePaintGallery() {
  return { status: 200, body: listPaintGallery() };
}
async function handlePaintGalleryDelete(data) {
  return { status: 200, body: deletePaintGalleryFiles(data?.names || data?.name) };
}
async function handlePaintOpenFolder() {
  const paths = resolvePaintPaths();
  if (!fs.existsSync(paths.galleryDir)) fs.mkdirSync(paths.galleryDir, { recursive: true });
  execFile('cmd.exe', ['/c', 'start', '', paths.galleryDir], { timeout: 5000, windowsHide: false }, () => {});
  return { status: 200, body: { ok: true, dir: paths.galleryDir } };
}

// Pixel (dsh-pixel-art + Aseprite)
async function handlePixelInfo() {
  const aseprite = await getAsepriteStatus().catch((e) => ({ ok: false, error: e.message }));
  return { status: 200, body: { ok: true, paths: resolvePixelPaths(), gallery: listPixelGallery(), aseprite } };
}
async function handleAsepriteStatus() {
  return { status: 200, body: await getAsepriteStatus() };
}
async function handleAsepriteBuild(data) {
  try {
    return { status: 200, body: await runAsepriteBuild(data || {}) };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handleAsepriteExport(data) {
  try {
    return { status: 200, body: await runAsepriteExport(data || {}) };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handleGifFactoryStatus() {
  return { status: 200, body: await getGifFactoryStatus() };
}
async function handleGifFactoryTemplates() {
  return { status: 200, body: listGifFactoryTemplates() };
}
async function handleGifFactoryRender(data) {
  try {
    return { status: 200, body: await runGifFactoryRender(data || {}) };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handlePixelQuantize(data) {
  try {
    return { status: 200, body: await runPixelQuantize(data || {}) };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handlePixelCritique(data) {
  try {
    return { status: 200, body: await runPixelCritique(data || {}) };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handlePixelGallery() {
  return { status: 200, body: listPixelGallery() };
}
async function handlePixelGalleryDelete(data) {
  return { status: 200, body: deletePixelGalleryFiles(data?.names || data?.name) };
}

// Gemini Web
async function handleGeminiStatus(data) {
  const checkUpdate = data?.checkUpdate === true || data?.checkUpdate === 'true' || data?.checkUpdate === '1';
  return { status: 200, body: await getGeminiWebStatus(loadSettings(), { includeUpdateCheck: checkUpdate, includeVideoQuota: true }) };
}
async function handleGeminiStart() { const r = await startKernel(loadSettings()); return { status: r.ok ? 200 : 500, body: r }; }
async function handleGeminiRestart() { const r = await restartKernel(loadSettings()); return { status: r.ok ? 200 : 500, body: r }; }
async function handleGeminiCheck() {
  const s = loadSettings();
  const [upd, st] = await Promise.all([checkKernelLatestVersion(s), getGeminiWebStatus(s, { includeUpdateCheck: false, includeVideoQuota: false })]);
  return { status: 200, body: { ...upd, currentVersion: st.kernel?.version || null, binExists: Boolean(st.endpoint?.binExists) } };
}
async function handleGeminiInstall(data) { const r = await installOrUpdateKernel(loadSettings(), { version: data?.version || '', force: Boolean(data?.force) }); return { status: r.ok ? 200 : 500, body: r }; }
async function handleGeminiLoginOpen(data) { const r = await openLoginBrowser(loadSettings(), { cleanMode: data?.cleanMode }); return { status: r.ok ? 200 : 500, body: r }; }
async function handleGeminiLoginConfirm(data) { return { status: 200, body: await confirmLoginBrowser(loadSettings(), { label: data?.label || 'antigravity-browser', closeWindow: data?.closeWindow !== false }) }; }
async function handleGeminiLoginCancel() { return { status: 200, body: await cancelLoginBrowser(loadSettings()) }; }
async function handleGeminiImportSystem(data) { return { status: 200, body: await importFromSystemBrowser(loadSettings(), { browser: data?.browser || 'auto', label: data?.label || 'system-browser' }) }; }
async function handleGeminiLogout(data) {
  const s = loadSettings();
  const ep = resolveGeminiWebEndpoint(s);
  if (data?.cookieId !== undefined && data?.cookieId !== '') {
    const res = await deleteCookie(ep, data.cookieId);
    return { status: res.ok ? 200 : res.status || 500, body: res };
  }
  const st = await getGeminiWebStatus(s, { includeUpdateCheck: false, includeVideoQuota: false });
  const deleted = [];
  for (const c of st.cookies?.items || []) {
    const r = await deleteCookie(ep, c.id);
    if (r.ok) deleted.push(c.id);
  }
  return { status: 200, body: { ok: true, deleted } };
}
async function handleGeminiKeepAlive() { const r = await runKeepAliveTick(loadSettings()); return { status: r.ok ? 200 : 500, body: r }; }
async function handleGeminiKeepAliveStart() { const r = await startKeepAliveDaemon(loadSettings()); return { status: r.ok ? 200 : 500, body: r }; }
async function handleGeminiKeepAliveStop() { const r = await stopKeepAliveDaemon(loadSettings()); return { status: r.ok ? 200 : 500, body: r }; }
async function handleGeminiKeepAliveStatus() { const r = await getKeepAliveDaemonStatus(loadSettings()); return { status: r.ok ? 200 : 500, body: r }; }
async function handleGeminiTest(data) { const ep = resolveGeminiWebEndpoint(loadSettings()); const r = await testKernelChat(ep, { prompt: data?.prompt || 'hi', proxyId: data?.proxyId || '' }); return { status: r.ok ? 200 : r.status || 500, body: r }; }
async function handleGeminiConfig(data) {
  const ep = resolveGeminiWebEndpoint(loadSettings());
  if (data?.cookieCheckId) { const chk = await checkCookie(ep, data.cookieCheckId); return { status: chk.ok ? 200 : chk.status || 500, body: chk }; }
  const rawPatch = data?.config && typeof data.config === 'object' ? data.config : { ...data };
  delete rawPatch.token;
  const res = await updateKernelConfig(ep, rawPatch);
  return { status: res.ok ? 200 : res.status || 500, body: res };
}
async function handleGeminiGenerate(data) {
  const s = loadSettings();
  const kind = String(data?.kind || 'image').toLowerCase();
  const prompt = String(data?.prompt || '').trim();
  if (!prompt) return { status: 400, body: { ok: false, error: 'prompt is required' } };
  if (kind === 'video') {
    const r = await generateGeminiVideoAsync(s, { prompt, aspectRatio: data?.aspectRatio || '16:9', firstFrame: data?.firstFrame || '', extendFromVideoId: data?.extendFromVideoId || '', outPath: data?.outPath, model: data?.model });
    return { status: r.ok ? 200 : (r.status === 429 ? 429 : 500), body: r };
  }
  if (kind === 'music') {
    const r = await generateGeminiMusic(s, { prompt, lyrics: data?.lyrics || '', instrumental: Boolean(data?.instrumental), outPath: data?.outPath, model: data?.model });
    return { status: r.ok ? 200 : 500, body: r };
  }
  if (kind === 'canvas') {
    const r = await generateGeminiCanvas(s, { prompt, outPath: data?.outPath, model: data?.model });
    return { status: r.ok ? 200 : 500, body: r };
  }
  const r = await generateGeminiImage(s, { prompt, referenceImages: Array.isArray(data?.referenceImages) ? data.referenceImages : [], aspectRatio: data?.aspectRatio || '', upscale: typeof data?.upscale === 'boolean' ? data.upscale : undefined, outPath: data?.outPath, model: data?.model });
  return { status: r.ok ? 200 : 500, body: r };
}

// Google Flow
async function handleFlowState() {
  const s = loadSettings();
  const { path: queuePath, items } = loadFlowQueue();
  const { path: quotaPath, ledger } = loadQuotaLedger();
  const diag = await testConnections('geminiMedia', s);
  const proxyBase = String(s.googleFlow?.proxyBaseUrl || '').trim().replace(/\/+$/, '');
  return {
    status: 200,
    body: {
      ok: true,
      queuePath,
      items,
      quotaPath,
      ledger,
      channels: {
        flowProxyConfigured: Boolean(proxyBase),
        flowProxyUrl: proxyBase,
        geminiWebOnline: Boolean(diag.geminiMedia?.webKernelOnline),
        geminiWebUrl: diag.geminiMedia?.webBaseUrl || 'http://127.0.0.1:8083',
        hasOfficialApiKey: Boolean(diag.geminiMedia?.hasOfficialApiKey),
      },
      outputDir: s.googleFlow?.outputDir || path.join(getDefaultPicRoot(), 'gemini'),
    },
  };
}
async function handleFlowQueueAdd(data) {
  const kind = data?.type === 'flow_music' ? 'flow_music' : 'flow_video';
  const res = kind === 'flow_music' ? addFlowMusicJob(data) : addFlowVideoJob(data);
  return { status: 200, body: { ok: true, ...res, plan: buildBrowserExecutionPlan(res.job) } };
}
async function handleFlowQueueStatus(data) {
  if (!data?.id) return { status: 400, body: { ok: false, error: 'id is required' } };
  const res = updateFlowJob(data.id, { status: data.status, outputFiles: data.outputFiles, notes: data.notes });
  if (data.status === 'done' && data.deductCredits !== false) {
    const job = res.job;
    if (job.type === 'flow_music' && job.model === 'flow-music') recordQuotaEvent({ service: 'flow_music', model: 'flow-music', amount: 20, note: job.title });
    else if (job.type === 'flow_video') {
      const costMap = { 'veo-lite': 0, 'veo-fast': 10, 'veo-quality': 50, 'gemini-video': 0 };
      recordQuotaEvent({ service: 'flow_video', model: job.model, amount: (costMap[job.model] ?? 10) * Math.max(1, (job.scenes || []).length), note: job.title });
    }
  }
  return { status: 200, body: { ok: true, ...res, quota: loadQuotaLedger().ledger } };
}
async function handleFlowQueueDelete(data) {
  if (!data?.id) return { status: 400, body: { ok: false, error: 'id is required' } };
  return { status: 200, body: { ok: true, ...deleteFlowJob(data.id) } };
}
async function handleFlowQuota(data) {
  const action = data?.action || 'status';
  if (action === 'record') return { status: 200, body: { ok: true, ...recordQuotaEvent({ service: data?.service, model: data?.model, amount: data?.amount, note: data?.note }) } };
  const { path: fp, ledger } = loadQuotaLedger();
  if (action === 'calibrate' && data?.patch) {
    if (data.patch.usedVideoCreditsThisMonth !== undefined) ledger.flow.usedVideoCreditsThisMonth = Math.max(0, Number(data.patch.usedVideoCreditsThisMonth) || 0);
    if (data.patch.usedMusicCreditsThisMonth !== undefined) ledger.flow.usedMusicCreditsThisMonth = Math.max(0, Number(data.patch.usedMusicCreditsThisMonth) || 0);
    saveQuotaLedger(ledger, fp);
  } else if (action === 'reset_daily') {
    ledger.flow.usedDailyRefreshToday = 0; ledger.flow.veoLiteClipsToday = 0; saveQuotaLedger(ledger, fp);
  } else if (action === 'reset_monthly') {
    ledger.flow.usedVideoCreditsThisMonth = 0; ledger.flow.veoFastClipsThisMonth = 0; ledger.flow.usedMusicCreditsThisMonth = 0; ledger.flow.musicTracksThisMonth = 0; saveQuotaLedger(ledger, fp);
  }
  return { status: 200, body: { ok: true, path: fp, ledger } };
}
async function handleFlowLaunchBrowser(data) {
  return { status: 200, body: launchFlowBrowser(data?.target || 'flow') };
}
async function handleFlowRunDirect(data) {
  const s = loadSettings();
  const prompt = String(data?.prompt || '').trim();
  if (!prompt) return { status: 400, body: { ok: false, error: 'prompt is required' } };
  const model = String(data?.model || 'gemini-video');
  const proxyBase = String(s.googleFlow?.proxyBaseUrl || '').trim().replace(/\/+$/, '');
  if (!proxyBase || model.startsWith('gemini-')) {
    if (model.includes('music')) {
      const res = await generateGeminiMusic(s, { model, prompt, outPath: data?.outPath });
      return { status: res.ok ? 200 : 500, body: res };
    }
    const res = await generateGeminiVideoAsync(s, { model, prompt, aspectRatio: data?.aspectRatio || '16:9', firstFrame: data?.firstFrame || '', extendFromVideoId: data?.extendFromVideoId || '', outPath: data?.outPath });
    return { status: res.ok ? 200 : (res.status === 429 ? 429 : 500), body: res };
  }
  const apiKey = process.env[s.googleFlow?.proxyApiKeyEnv || 'FLOW_API_KEY']?.trim() || '';
  const resp = await fetch(`${proxyBase}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], stream: false }),
    signal: AbortSignal.timeout(180000),
  });
  const text = await resp.text();
  if (!resp.ok) return { status: resp.status, body: { ok: false, error: text.slice(0, 400) } };
  const parsed = JSON.parse(text);
  const content = String(parsed?.choices?.[0]?.message?.content || '');
  const outDir = path.resolve(expandTilde(s.googleFlow?.outputDir || path.join(getDefaultPicRoot(), 'gemini')));
  const ext = model.includes('music') ? '.mp3' : '.mp4';
  const outFile = path.join(outDir, `${model.replace(/[^a-z0-9_-]/gi, '_')}_${Date.now()}${ext}`);
  let savedPath = null;
  const dataUri = /data:[a-zA-Z0-9.+/-]+;base64,([A-Za-z0-9+/=\r\n]+)/.exec(content);
  if (dataUri?.[1]) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outFile, Buffer.from(dataUri[1].replace(/[\r\n\s]/g, ''), 'base64'));
    savedPath = outFile;
  }
  return { status: 200, body: { ok: true, model, channel: 'flow_proxy', savedPath, content: content.slice(0, 500) } };
}

// ComfyUI
async function handleComfyWorkflows() {
  return { status: 200, body: { ok: true, ...listComfyWorkflows() } };
}
async function handleComfyReferences() {
  return { status: 200, body: { ok: true, ...listDshComfyReferences(loadSettings()) } };
}
async function handleComfyWorkflowFile(data) {
  const filePath = String(data?.path || '');
  const list = listComfyWorkflows();
  if (!list.workflows.some((w) => path.resolve(w.path) === path.resolve(filePath))) {
    return { status: 403, body: { ok: false, error: 'Workflow path not in configured ComfyUI directories' } };
  }
  return { status: 200, body: { ok: true, path: filePath, content: fs.readFileSync(filePath, 'utf8') } };
}
async function handleComfyQueue(data) {
  const s = loadSettings();
  const base = String(s.comfyui.serverUrl || 'http://127.0.0.1:8188').replace(/\/+$/, '');
  let promptGraph = data?.prompt;
  if (!promptGraph && data?.workflowPath) {
    const list = listComfyWorkflows(s);
    if (!list.workflows.some((w) => path.resolve(w.path) === path.resolve(data.workflowPath))) {
      return { status: 403, body: { ok: false, error: 'Workflow path not allowed' } };
    }
    promptGraph = JSON.parse(fs.readFileSync(data.workflowPath, 'utf8'));
  }
  if (!promptGraph || typeof promptGraph !== 'object') return { status: 400, body: { ok: false, error: 'Invalid ComfyUI API prompt JSON' } };
  const resp = await fetch(`${base}/prompt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: promptGraph }) });
  const text = await resp.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
  let savedFiles = [];
  let outputDir = expandTilde(s.comfyui.outputDir || path.join(getDefaultPicRoot(), 'comfyui'));
  if (resp.ok && parsed?.prompt_id) {
    if (data?.waitForCompletion === true) {
      const exp = await exportComfyPromptOutputs(base, parsed.prompt_id, outputDir, Number(data?.timeoutMs) || 180000);
      savedFiles = exp.savedFiles || [];
      outputDir = exp.outputDir || outputDir;
    } else {
      exportComfyPromptOutputs(base, parsed.prompt_id, outputDir).catch(() => {});
    }
  }
  return { status: resp.ok ? 200 : resp.status, body: { ok: resp.ok, status: resp.status, data: parsed, outputDir, savedFiles } };
}

// DrawAI (dsh-drawai 7th engine)
async function handleDrawAiStatus() {
  try { return { status: 200, body: await getDrawAiStatus(loadSettings()) }; }
  catch (err) { return { status: 200, body: { ok: true, installed: false, error: err instanceof Error ? err.message : String(err) } }; }
}
async function handleDrawAiDocs(data) {
  return { status: 200, body: await listDrawAiDocs(data?.q || '', loadSettings()) };
}
async function handleDrawAiNew(data) {
  try { return { status: 200, body: await newDrawAiDoc(data, loadSettings()) }; }
  catch (err) { return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } }; }
}
async function handleDrawAiRead(data) {
  try { return { status: 200, body: await readDrawAiDoc(data?.doc, data?.page || 0, loadSettings()) }; }
  catch (err) { return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } }; }
}
async function handleDrawAiPreviewBinary(data) {
  const out = await renderDrawAiPreview(data?.doc || '', data?.page || 0, data?.format || 'svg', loadSettings(), {
    theme: data?.theme,
    scale: data?.scale,
  });
  if (!out.ok) {
    return { status: out.status || 400, contentType: 'application/json; charset=utf-8', body: Buffer.from(JSON.stringify({ ok: false, error: out.error })) };
  }
  return { status: 200, contentType: out.contentType, body: out.body };
}
async function handleDrawAiApply(data) {
  try {
    const res = await applyDrawAiDoc(data, loadSettings());
    return { status: res.status || (res.ok ? 200 : 400), body: res };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handleDrawAiChat(data) {
  return { status: 200, body: await chatDrawAiDoc(data, loadSettings()) };
}
async function handleDrawAiUndo(data) {
  try {
    const res = await undoDrawAiDoc(data, loadSettings());
    return { status: res.status || 200, body: res };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handleDrawAiRedo(data) {
  try {
    const res = await redoDrawAiDoc(data, loadSettings());
    return { status: res.status || 200, body: res };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handleDrawAiExport(data) {
  try { return { status: 200, body: await exportDrawAiDoc(data, loadSettings()) }; }
  catch (err) { return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } }; }
}
async function handleDrawAiTrace(data) {
  try { return { status: 200, body: await traceDrawAiImage(data, loadSettings()) }; }
  catch (err) { return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } }; }
}
async function handleDrawAiJob(data) {
  const res = getDrawAiJob(data?.id);
  return { status: res.status || 200, body: res };
}
async function handleDrawAiShots(data) {
  return { status: 200, body: getDrawAiShots(data?.q || '') };
}
async function handleDrawAiStyles() {
  return { status: 200, body: getDrawAiStyles() };
}
async function handleDrawAiMotion(data) {
  try { return { status: 200, body: await runDrawAiMotion(data, loadSettings()) }; }
  catch (err) { return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } }; }
}
async function handleDrawAiAudio(data) {
  try { return { status: 200, body: await runDrawAiAudio(data, loadSettings()) }; }
  catch (err) { return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } }; }
}
async function handleDrawAiFileBinary(data) {
  return handleBinarySafe(resolveSafeDrawAiFile, data?.name || '');
}
async function handleCodeAnimCatalog(data) {
  const res = searchCodeAnimStyles(
    {
      query: data?.q || data?.query || '',
      series: data?.series || 'ALL',
      engine: data?.engine || 'all',
      stillOnly: data?.stillOnly === 'true' || data?.stillOnly === '1',
      limit: Number(data?.limit) || 400,
      offset: Number(data?.offset) || 0,
    },
    loadSettings(),
  );
  return { status: res.ok ? 200 : 404, body: res };
}
async function handleCodeAnimDetail(data) {
  const res = getCodeAnimStyleDetail(data?.id || '', loadSettings());
  return { status: res.ok ? 200 : 404, body: res };
}
async function handleCodeAnimCompose(data) {
  const res = composeCodeAnimBrief(data || {}, loadSettings());
  return { status: res.ok ? 200 : 400, body: res };
}
async function handleCodeAnimFileBinary(data) {
  return handleBinarySafe((p) => resolveSafeCodeAnimFile(p, loadSettings()), data?.path || '');
}
async function handleCodeAnimFyDoctor() {
  const res = runFySkillDoctor(loadSettings());
  return { status: res.ok ? 200 : 500, body: res };
}
async function handleCodeAnimAudit(data) {
  const res = runFyStyleAudit(data?.id || data?.query || '', loadSettings());
  return { status: res.ok ? 200 : 400, body: res };
}

// Pure-JS Aseprite (dsh-aseprite v0.3.0), dsh-image-merge, and Creative Hub Guide
function resolveSafeAsepriteJsFile(name) {
  const raw = String(name || '').trim();
  if (!raw || raw.includes('\0') || raw.includes('/') || raw.includes('\\') || raw === '..' || raw === '.') {
    return { ok: false, status: 403, error: 'Invalid filename' };
  }
  const ext = path.extname(raw).toLowerCase();
  const mimeMap = { '.aseprite': 'application/octet-stream', '.ase': 'application/octet-stream', '.png': 'image/png' };
  const mime = mimeMap[ext];
  if (!mime) return { ok: false, status: 403, error: 'Only .aseprite, .ase, and .png are allowed' };
  const paths = resolvePixelPaths(loadSettings());
  const base = fs.existsSync(paths.outputDir) ? fs.realpathSync(paths.outputDir) : path.resolve(paths.outputDir);
  const target = path.resolve(base, raw);
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  if (!norm(target).startsWith(norm(base) + path.sep)) return { ok: false, status: 403, error: 'Path escapes pixel dir' };
  if (!fs.existsSync(target)) return { ok: false, status: 404, error: 'File not found' };
  const realTarget = fs.realpathSync(target);
  if (!norm(realTarget).startsWith(norm(base) + path.sep)) return { ok: false, status: 403, error: 'Symlink escapes pixel dir' };
  return { ok: true, filePath: realTarget, contentType: mime, size: fs.statSync(realTarget).size };
}

function handleAsepriteJsFiles() {
  const paths = resolvePixelPaths(loadSettings());
  if (!fs.existsSync(paths.outputDir)) return { status: 200, body: { ok: true, dir: paths.outputDir, files: [] } };
  const files = fs
    .readdirSync(paths.outputDir, { withFileTypes: true })
    .filter((e) => e.isFile() && /\.(aseprite|ase|png)$/i.test(e.name))
    .map((e) => {
      const full = path.join(paths.outputDir, e.name);
      const st = fs.statSync(full);
      return { name: e.name, path: full, size: st.size, mtime: st.mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  return { status: 200, body: { ok: true, dir: paths.outputDir, files } };
}

function handleAsepriteJsSave(data) {
  const rawName = String(data?.name || 'sprite').trim().replace(/[^\p{L}\p{N}_.-]+/gu, '_');
  const ext = String(data?.ext || '.aseprite').toLowerCase() === '.png' ? '.png' : '.aseprite';
  const baseName = rawName.replace(/\.(aseprite|ase|png)$/i, '') || `sprite_${Date.now()}`;
  const b64 = String(data?.base64 || '').trim();
  if (!b64) return { status: 400, body: { ok: false, error: 'base64 is required' } };
  const buf = Buffer.from(b64, 'base64');
  if (buf.length > 20 * 1024 * 1024) return { status: 400, body: { ok: false, error: 'File exceeds 20 MB limit' } };
  const paths = resolvePixelPaths(loadSettings());
  fs.mkdirSync(paths.outputDir, { recursive: true });
  const filePath = path.join(paths.outputDir, `${baseName}${ext}`);
  fs.writeFileSync(filePath, buf);
  return { status: 200, body: { ok: true, name: `${baseName}${ext}`, path: filePath, size: buf.length } };
}

function handleAsepriteJsFileBinary(data) {
  return handleBinarySafe(resolveSafeAsepriteJsFile, data?.name || '');
}

function resolveSafeImageMergeFile(filePathRaw) {
  const raw = String(filePathRaw || '').trim();
  if (!raw || raw.includes('\0')) return { ok: false, status: 403, error: 'Invalid file path' };
  const allowedRoots = [path.resolve(getDefaultPicRoot()), path.resolve(getDataRoot())];
  const target = path.resolve(expandTilde(raw));
  if (!fs.existsSync(target)) return { ok: false, status: 404, error: 'Image file not found' };
  const realTarget = fs.realpathSync(target);
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const inside = allowedRoots.some((r) => {
    const rr = fs.existsSync(r) ? fs.realpathSync(r) : r;
    return norm(realTarget).startsWith(norm(rr) + path.sep);
  });
  if (!inside) return { ok: false, status: 403, error: 'File outside allowed image output directories' };
  const ext = path.extname(realTarget).toLowerCase();
  const mimeMap = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };
  const mime = mimeMap[ext];
  if (!mime) return { ok: false, status: 403, error: 'Unsupported image extension' };
  return { ok: true, filePath: realTarget, contentType: mime, size: fs.statSync(realTarget).size };
}

async function handleStudioGuide() {
  return { status: 200, body: getCreativeGuidePayload() };
}

async function handleImageMergeSources() {
  return { status: 200, body: await getImageMergeSources(loadSettings()) };
}

async function handleImageMergeSearch(data) {
  try {
    return { status: 200, body: await runUnifiedImageSearch(data || {}, loadSettings()) };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}

async function handleImageMergeReverse(data) {
  try {
    return { status: 200, body: await runReverseImageSearch(data || {}, loadSettings()) };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}

async function handleImageMergeAnime(data) {
  try {
    return { status: 200, body: await runAnimeSearch(data || {}, loadSettings()) };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}

async function handleImageMergePhoto(data) {
  try {
    return { status: 200, body: await runPhotoSearch(data || {}, loadSettings()) };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}

function handleImageMergeFileBinary(data) {
  return handleBinarySafe(resolveSafeImageMergeFile, data?.file || '');
}

async function handleUploadFile(data) {
  try {
    const rawUrl = String(data?.dataUrl || '');
    if (!rawUrl) return { status: 400, body: { ok: false, error: 'Missing dataUrl' } };
    const b64 = rawUrl.replace(/^data:[^,]*;base64,/i, '').trim();
    if (!b64) return { status: 400, body: { ok: false, error: 'Empty base64 payload' } };
    const buf = Buffer.from(b64, 'base64');
    if (buf.length === 0) return { status: 400, body: { ok: false, error: 'Decoded file is empty' } };
    if (buf.length > 200 * 1024 * 1024) return { status: 400, body: { ok: false, error: 'File exceeds 200 MB limit' } };

    const rawName = path.basename(String(data?.name || 'upload.bin'));
    let safeName = rawName.replace(/[^\w.\-\u4e00-\u9fa5]/g, '_').replace(/^\.+/, '');
    if (safeName.length > 120) {
      const ext = path.extname(safeName).slice(0, 16);
      safeName = safeName.slice(0, 120 - ext.length) + ext;
    }
    if (!safeName) safeName = 'upload.bin';

    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const ymd = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
    const hms = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const rand4 = Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');

    const s = loadSettings();
    const baseOut = path.resolve(expandTilde(s.geminiMedia?.outputDir || path.join(getDefaultPicRoot(), 'gemini')));
    const dir = path.join(baseOut, '_uploads', ymd);
    fs.mkdirSync(dir, { recursive: true });
    const outPath = path.join(dir, `${hms}-${rand4}-${safeName}`);
    fs.writeFileSync(outPath, buf);
    return { status: 200, body: { ok: true, path: outPath, size: buf.length } };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}

async function handleSupergravityCall(data) {
  try {
    const out = await sgMod.callTool(data?.tool, data?.args || {}, {
      submit: data?.submit === true,
      confirm: data?.confirm,
    });
    return { status: 200, body: out };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}

async function handleSupergravityStatus() {
  try {
    const out = await sgMod.callTool('supergravity_status', {});
    return { status: 200, body: out };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}

async function handleSupergravityDoctor() {
  try {
    const out = await sgMod.cliAction('doctor');
    return { status: 200, body: out };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}

// Google Stitch & Genie 4
async function handleStitchStatus() {
  try {
    return { status: 200, body: await stitchMod.getStitchStatus(loadSettings()) };
  } catch (err) {
    return { status: 500, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handleStitchCall(data) {
  try {
    return { status: 200, body: await stitchMod.callStitchTool(data?.tool, data?.args || {}, loadSettings()) };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handleStitchDownload(data) {
  try {
    return {
      status: 200,
      body: await stitchMod.downloadStitchScreenFiles(
        { projectId: data?.projectId, screenId: data?.screenId, outDir: data?.outDir },
        loadSettings(),
      ),
    };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handleGenieStatus() {
  try {
    return { status: 200, body: await genieMod.getGenieStatus(loadSettings()) };
  } catch (err) {
    return { status: 500, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handleGenieSession() {
  try {
    return { status: 200, body: await genieMod.createGenieSession(loadSettings()) };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}
async function handleGenieCancel(data) {
  try {
    return { status: 200, body: await genieMod.cancelGenieSession(data?.interactionId, loadSettings()) };
  } catch (err) {
    return { status: 200, body: { ok: true, note: err instanceof Error ? err.message : String(err) } };
  }
}
async function handleGenieLaunchWeb() {
  try {
    return { status: 200, body: genieMod.launchProjectGenieBrowser(loadSettings()) };
  } catch (err) {
    return { status: 400, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
  }
}

export const ROUTES = [
  { method: 'GET', path: '/api/studio/overview', handler: handleStudioOverview },
  { method: 'GET', path: '/api/studio/settings', handler: handleGetSettings },
  { method: 'POST', path: '/api/studio/settings', handler: handlePostSettings },
  { method: 'GET', path: '/api/studio/recipes', handler: handleStudioRecipes },
  { method: 'GET', path: '/api/drawai/status', handler: handleDrawAiStatus },
  { method: 'GET', path: '/api/drawai/docs', handler: handleDrawAiDocs },
  { method: 'POST', path: '/api/drawai/new', handler: handleDrawAiNew },
  { method: 'GET', path: '/api/drawai/read', handler: handleDrawAiRead },
  { method: 'GET', path: '/api/drawai/preview', binary: true, handler: handleDrawAiPreviewBinary },
  { method: 'POST', path: '/api/drawai/apply', handler: handleDrawAiApply },
  { method: 'POST', path: '/api/drawai/chat', handler: handleDrawAiChat },
  { method: 'POST', path: '/api/drawai/undo', handler: handleDrawAiUndo },
  { method: 'POST', path: '/api/drawai/redo', handler: handleDrawAiRedo },
  { method: 'POST', path: '/api/drawai/export', handler: handleDrawAiExport },
  { method: 'POST', path: '/api/drawai/trace', handler: handleDrawAiTrace },
  { method: 'GET', path: '/api/drawai/job', handler: handleDrawAiJob },
  { method: 'GET', path: '/api/drawai/shots', handler: handleDrawAiShots },
  { method: 'GET', path: '/api/drawai/styles', handler: handleDrawAiStyles },
  { method: 'POST', path: '/api/drawai/motion', handler: handleDrawAiMotion },
  { method: 'POST', path: '/api/drawai/audio', handler: handleDrawAiAudio },
  { method: 'GET', path: '/api/drawai/file', binary: true, handler: handleDrawAiFileBinary },
  { method: 'GET', path: '/api/openmotion/status', handler: handleOpenMotionStatus },
  { method: 'POST', path: '/api/openmotion/ensure', handler: handleOpenMotionEnsure },
  { method: 'GET', path: '/api/paint/state', handler: handlePaintState },
  { method: 'POST', path: '/api/paint/run', handler: handlePaintRun },
  { method: 'POST', path: '/api/paint/control', handler: handlePaintControl },
  { method: 'GET', path: '/api/paint/gallery', handler: handlePaintGallery },
  { method: 'POST', path: '/api/paint/gallery/delete', handler: handlePaintGalleryDelete },
  { method: 'POST', path: '/api/paint/open-folder', handler: handlePaintOpenFolder },
  { method: 'GET', path: '/api/pixel/info', handler: handlePixelInfo },
  { method: 'POST', path: '/api/pixel/quantize', handler: handlePixelQuantize },
  { method: 'POST', path: '/api/pixel/critique', handler: handlePixelCritique },
  { method: 'GET', path: '/api/pixel/gallery', handler: handlePixelGallery },
  { method: 'POST', path: '/api/pixel/gallery/delete', handler: handlePixelGalleryDelete },
  { method: 'GET', path: '/api/aseprite/status', handler: handleAsepriteStatus },
  { method: 'POST', path: '/api/aseprite/build', handler: handleAsepriteBuild },
  { method: 'POST', path: '/api/aseprite/export', handler: handleAsepriteExport },
  { method: 'GET', path: '/api/gif-factory/status', handler: handleGifFactoryStatus },
  { method: 'GET', path: '/api/gif-factory/templates', handler: handleGifFactoryTemplates },
  { method: 'POST', path: '/api/gif-factory/render', handler: handleGifFactoryRender },
  { method: 'GET', path: '/api/gemini-web/status', handler: handleGeminiStatus },
  { method: 'POST', path: '/api/gemini-web/kernel/start', handler: handleGeminiStart },
  { method: 'POST', path: '/api/gemini-web/kernel/restart', handler: handleGeminiRestart },
  { method: 'POST', path: '/api/gemini-web/kernel/check', handler: handleGeminiCheck },
  { method: 'POST', path: '/api/gemini-web/kernel/install', handler: handleGeminiInstall },
  { method: 'POST', path: '/api/gemini-web/login', handler: handleGeminiLoginOpen },
  { method: 'POST', path: '/api/gemini-web/login/confirm', handler: handleGeminiLoginConfirm },
  { method: 'POST', path: '/api/gemini-web/login/cancel', handler: handleGeminiLoginCancel },
  { method: 'POST', path: '/api/gemini-web/import/system', handler: handleGeminiImportSystem },
  { method: 'POST', path: '/api/gemini-web/logout', handler: handleGeminiLogout },
  { method: 'POST', path: '/api/gemini-web/keepalive/now', handler: handleGeminiKeepAlive },
  { method: 'POST', path: '/api/gemini-web/keepalive/start', handler: handleGeminiKeepAliveStart },
  { method: 'POST', path: '/api/gemini-web/keepalive/stop', handler: handleGeminiKeepAliveStop },
  { method: 'GET', path: '/api/gemini-web/keepalive/status', handler: handleGeminiKeepAliveStatus },
  { method: 'POST', path: '/api/gemini-web/test', handler: handleGeminiTest },
  { method: 'POST', path: '/api/gemini-web/config', handler: handleGeminiConfig },
  { method: 'POST', path: '/api/gemini-web/generate', handler: handleGeminiGenerate },
  { method: 'GET', path: '/api/flow/state', handler: handleFlowState },
  { method: 'POST', path: '/api/flow/queue/add', handler: handleFlowQueueAdd },
  { method: 'POST', path: '/api/flow/queue/status', handler: handleFlowQueueStatus },
  { method: 'POST', path: '/api/flow/queue/delete', handler: handleFlowQueueDelete },
  { method: 'POST', path: '/api/flow/quota', handler: handleFlowQuota },
  { method: 'POST', path: '/api/flow/launch-browser', handler: handleFlowLaunchBrowser },
  { method: 'POST', path: '/api/flow/run-direct', handler: handleFlowRunDirect },
  { method: 'GET', path: '/api/comfyui/workflows', handler: handleComfyWorkflows },
  { method: 'GET', path: '/api/comfyui/references', handler: handleComfyReferences },
  { method: 'GET', path: '/api/comfyui/workflow-file', handler: handleComfyWorkflowFile },
  { method: 'POST', path: '/api/comfyui/queue', handler: handleComfyQueue },
  { method: 'GET', path: '/api/code-anim/catalog', handler: handleCodeAnimCatalog },
  { method: 'GET', path: '/api/code-anim/detail', handler: handleCodeAnimDetail },
  { method: 'POST', path: '/api/code-anim/compose', handler: handleCodeAnimCompose },
  { method: 'GET', path: '/api/code-anim/file', binary: true, handler: handleCodeAnimFileBinary },
  { method: 'GET', path: '/api/code-anim/fy-doctor', handler: handleCodeAnimFyDoctor },
  { method: 'GET', path: '/api/code-anim/audit', handler: handleCodeAnimAudit },
  { method: 'GET', path: '/api/studio/guide', handler: handleStudioGuide },
  { method: 'GET', path: '/api/aseprite-js/files', handler: handleAsepriteJsFiles },
  { method: 'POST', path: '/api/aseprite-js/save', handler: handleAsepriteJsSave },
  { method: 'GET', path: '/api/aseprite-js/file', binary: true, handler: handleAsepriteJsFileBinary },
  { method: 'GET', path: '/api/image-merge/sources', handler: handleImageMergeSources },
  { method: 'POST', path: '/api/image-merge/search', maxBodyBytes: 28 * 1024 * 1024, handler: handleImageMergeSearch },
  { method: 'POST', path: '/api/image-merge/reverse', maxBodyBytes: 28 * 1024 * 1024, handler: handleImageMergeReverse },
  { method: 'POST', path: '/api/image-merge/anime', handler: handleImageMergeAnime },
  { method: 'POST', path: '/api/image-merge/photo', handler: handleImageMergePhoto },
  { method: 'GET', path: '/api/image-merge/file', binary: true, handler: handleImageMergeFileBinary },
  { method: 'POST', path: '/api/studio/upload', maxBodyBytes: 280 * 1024 * 1024, handler: handleUploadFile },
  { method: 'POST', path: '/api/supergravity/call', handler: handleSupergravityCall },
  { method: 'GET', path: '/api/supergravity/status', handler: handleSupergravityStatus },
  { method: 'POST', path: '/api/supergravity/doctor', handler: handleSupergravityDoctor },
  { method: 'GET', path: '/api/stitch/status', handler: handleStitchStatus },
  { method: 'POST', path: '/api/stitch/call', handler: handleStitchCall },
  { method: 'POST', path: '/api/stitch/download', handler: handleStitchDownload },
  { method: 'GET', path: '/api/genie/status', handler: handleGenieStatus },
  { method: 'POST', path: '/api/genie/session', handler: handleGenieSession },
  { method: 'POST', path: '/api/genie/cancel', handler: handleGenieCancel },
  { method: 'POST', path: '/api/genie/launch-web', handler: handleGenieLaunchWeb },
];

function buildBinaryHeaders(out) {
  const buf = Buffer.isBuffer(out?.body) ? out.body : Buffer.from(out?.body || '');
  const contentType = String(out?.contentType || 'application/octet-stream');
  const headers = {
    'Content-Type': contentType,
    'Content-Length': buf.length,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=60',
  };
  if (contentType.toLowerCase().includes('image/svg+xml')) {
    headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'";
  }
  return { buf, headers };
}

function handleBinarySafe(resolver, paramVal) {
  const checked = resolver(paramVal);
  if (!checked.ok) {
    return { status: checked.status || 403, contentType: 'application/json; charset=utf-8', body: Buffer.from(JSON.stringify({ ok: false, error: checked.error })) };
  }
  return { status: 200, contentType: checked.contentType, body: fs.readFileSync(checked.filePath) };
}

export function createStudioServer(options = {}) {
  const token =
    options.token ??
    process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN ??
    process.env.ANTIGRAVITY_SIDECAR_AUTH_TOKEN ??
    process.env.ANTIGRAVITY_SIDECAR_WEB_TOKEN ??
    '';

  const uiHtmlPath = path.join(__dirname, 'ui.html');

  function isAuthorized(req, urlObj) {
    if (!token) return true;
    const h = typeof req.headers['x-sidecar-token'] === 'string' ? req.headers['x-sidecar-token'].trim() : '';
    const q = urlObj.searchParams.get('token')?.trim() || '';
    return h === token || q === token;
  }

  function sendJson(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Sidecar-Token');

    const method = (req.method || 'GET').toUpperCase();
    if (method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = urlObj.pathname;

    if (method === 'GET' && pathname === '/preload.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(readPreloadJs());
      return;
    }

    if (method === 'GET' && (pathname === '/' || pathname === '/ui.html')) {
      let html = fs.readFileSync(uiHtmlPath, 'utf8');
      const reqToken = urlObj.searchParams.get('token')?.trim() || '';
      const injectedToken = token && reqToken === token ? token : '';
      if (injectedToken) {
        const safeLiteral = JSON.stringify(injectedToken).replace(/</g, '\\u003c');
        html = html.replace('</head>', `<script>window.__AGY_SIDECAR_TOKEN__=${safeLiteral};</script></head>`);
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (method === 'GET' && pathname === '/vendor/genai/index.mjs') {
      if (!fs.existsSync(VENDOR_GENAI_WEB_FILE)) { sendJson(res, 404, { error: '@google/genai web bundle missing' }); return; }
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'private, max-age=3600' });
      res.end(fs.readFileSync(VENDOR_GENAI_WEB_FILE));
      return;
    }

    if (method === 'GET' && pathname.startsWith('/vendor/dsh-aseprite/')) {
      const fname = pathname.slice('/vendor/dsh-aseprite/'.length);
      if (!VENDOR_ASEPRITE_FILES.has(fname)) { sendJson(res, 404, { error: 'Not Found' }); return; }
      const target = path.join(VENDOR_ASEPRITE_DIR, fname);
      if (!fs.existsSync(target)) { sendJson(res, 404, { error: 'Vendor file missing' }); return; }
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(fs.readFileSync(target));
      return;
    }

    if (method === 'GET' && (pathname === '/api/paint/file' || pathname === '/api/pixel/file' || pathname === '/api/gemini-web/media')) {
      if (!isAuthorized(req, urlObj)) { sendJson(res, 401, { error: 'unauthorized' }); return; }
      const out = pathname === '/api/paint/file'
        ? handleBinarySafe(resolveSafePaintFile, urlObj.searchParams.get('name') || '')
        : pathname === '/api/pixel/file'
          ? handleBinarySafe(resolveSafePixelFile, urlObj.searchParams.get('name') || '')
          : handleBinarySafe(resolveSafeGeminiMediaFile, urlObj.searchParams.get('file') || '');
      const { buf, headers } = buildBinaryHeaders(out);
      res.writeHead(out.status, headers);
      res.end(buf);
      return;
    }

    if (method !== 'GET' && !isAuthorized(req, urlObj)) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }

    const route = ROUTES.find((r) => r.method === method && r.path === pathname);
    if (!route) { sendJson(res, 404, { error: 'Not Found' }); return; }
    if (route.binary && !isAuthorized(req, urlObj)) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }

    try {
      const data = {};
      if (urlObj.searchParams.size > 0) {
        for (const [k, v] of urlObj.searchParams.entries()) {
          if (k.toLowerCase() !== 'token') data[k] = v;
        }
      }
      if (method !== 'GET') Object.assign(data, await readJsonBody(req, route.maxBodyBytes || 2 * 1024 * 1024));
      const result = await route.handler(data);
      if (route.binary) {
        const { buf, headers } = buildBinaryHeaders(result);
        res.writeHead(result.status || 200, headers);
        res.end(buf);
        return;
      }
      sendJson(res, result.status || 200, result.body);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  return server;
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  const hasSidecarEnv = Boolean(
    process.env.ANTIGRAVITY_LS_ADDRESS &&
      process.env.ANTIGRAVITY_CSRF_TOKEN &&
      process.env.ANTIGRAVITY_SIDECAR_WEB_PORT,
  );

  if (hasSidecarEnv) {
    const { SidecarApp, Response } = await import('sidecar_sdk');
    const uiHtmlPath = path.join(__dirname, 'ui.html');
    const app = new SidecarApp();
    const renderPage = () => new Response(fs.readFileSync(uiHtmlPath, 'utf8'), { contentType: 'text/html; charset=utf-8' });
    app.page('/', renderPage);
    app.page('/ui.html', renderPage);

    app.api(
      '/vendor/genai/index.mjs',
      async () => {
        if (!fs.existsSync(VENDOR_GENAI_WEB_FILE)) return new Response('Not Found', { status: 404, contentType: 'text/plain; charset=utf-8' });
        return new Response(fs.readFileSync(VENDOR_GENAI_WEB_FILE), { status: 200, contentType: 'application/javascript; charset=utf-8' });
      },
      'GET',
    );

    for (const vFile of VENDOR_ASEPRITE_FILES) {
      app.api(
        `/vendor/dsh-aseprite/${vFile}`,
        async () => {
          const target = path.join(VENDOR_ASEPRITE_DIR, vFile);
          if (!fs.existsSync(target)) return new Response('Not Found', { status: 404, contentType: 'text/plain; charset=utf-8' });
          return new Response(fs.readFileSync(target), { status: 200, contentType: 'application/javascript; charset=utf-8' });
        },
        'GET',
      );
    }

    for (const [routePath, resolver, paramKey] of [
      ['/api/paint/file', resolveSafePaintFile, 'name'],
      ['/api/pixel/file', resolveSafePixelFile, 'name'],
      ['/api/gemini-web/media', resolveSafeGeminiMediaFile, 'file'],
    ]) {
      app.api(
        routePath,
        async (data) => {
          const out = handleBinarySafe(resolver, data?.[paramKey] || '');
          const { buf, headers } = buildBinaryHeaders(out);
          return new Response(buf, { status: out.status, contentType: out.contentType, headers });
        },
        'GET',
      );
    }

    for (const route of ROUTES) {
      app.api(
        route.path,
        async (data) => {
          try {
            const result = await route.handler(data);
            if (route.binary) {
              const { buf, headers } = buildBinaryHeaders(result);
              return new Response(buf, {
                status: result.status || 200,
                contentType: result.contentType,
                headers,
              });
            }
            if ((result.status || 200) !== 200) {
              return new Response(JSON.stringify(result.body), {
                status: result.status,
                contentType: 'application/json; charset=utf-8',
              });
            }
            return result.body;
          } catch (err) {
            return new Response(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }), {
              status: 500,
              contentType: 'application/json; charset=utf-8',
            });
          }
        },
        route.method,
      );
    }

    await app.run();
  } else {
    const port = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || process.env.PORT || 8798);
    const server = createStudioServer();
    server.listen(port, '127.0.0.1', () => {
      console.log(`[art-studio-sidecar] listening on 127.0.0.1:${server.address().port}`);
    });
  }
}
