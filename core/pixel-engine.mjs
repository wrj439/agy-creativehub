import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPythonJson } from './python-runner.mjs';
import { expandTilde, getDataRoot, getDefaultPicRoot, loadSettings, resolveExecutableOnPath } from './settings-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IMG_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

export function resolvePixelPaths(customSettings = null) {
  const s = customSettings || loadSettings();
  const cfgArt = s.artStudio || {};

  const pixelKitPath = path.resolve(__dirname, '..', 'skills', 'handwritten-pixel-art', 'assets', 'pixel_kit.py');
  const pngNodePath = path.resolve(__dirname, '..', 'skills', 'handwritten-pixel-art', 'assets', 'png_node.mjs');
  const opsScript = path.resolve(__dirname, '..', 'python', 'pixel_ops.py');

  const outputDir = path.resolve(expandTilde(cfgArt.pixelOutputDir || path.join(getDefaultPicRoot(), 'pixel')));

  const pyCandidates = [
    cfgArt.pixelPythonPath ? expandTilde(cfgArt.pixelPythonPath) : '',
    cfgArt.paintPythonPath ? expandTilde(cfgArt.paintPythonPath) : '',
    process.env.ART_STUDIO_PYTHON ? expandTilde(process.env.ART_STUDIO_PYTHON) : '',
    path.join(getDataRoot(), 'venv', 'Scripts', 'python.exe'),
    path.join(getDataRoot(), 'venv', 'bin', 'python'),
    path.join(__dirname, '..', '.venv', 'Scripts', 'python.exe'),
    path.join(__dirname, '..', '.venv', 'bin', 'python'),
    resolveExecutableOnPath('python'),
    resolveExecutableOnPath('python3'),
  ].filter(Boolean);
  const pythonExe = pyCandidates.find((p) => fs.existsSync(p)) || (process.platform === 'win32' ? 'python' : 'python3');

  return {
    outputDir,
    pixelKitPath,
    pixelKitExists: fs.existsSync(pixelKitPath),
    pngNodePath,
    pngNodeExists: fs.existsSync(pngNodePath),
    opsScript,
    opsScriptExists: fs.existsSync(opsScript),
    pythonExe,
    pythonExists: pythonExe.includes('\\') || pythonExe.includes('/') ? fs.existsSync(pythonExe) : true,
  };
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export async function runPixelQuantize(opts = {}, customSettings = null) {
  const paths = resolvePixelPaths(customSettings);
  const src = path.resolve(expandTilde(String(opts.src || '').trim()));
  if (!opts.src || !fs.existsSync(src)) {
    throw new Error(`Source image not found: ${opts.src || '(empty)'}`);
  }
  fs.mkdirSync(paths.outputDir, { recursive: true });
  const baseName = path.parse(src).name.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40) || 'pixel';
  const out = opts.out
    ? path.resolve(expandTilde(opts.out))
    : path.join(paths.outputDir, `${baseName}_px${Number(opts.gridSize) || 128}_${stamp()}.png`);

  return runPythonJson(
    paths.opsScript,
    {
      action: 'quantize',
      pixelKitPath: paths.pixelKitPath,
      src,
      out,
      gridSize: Number(opts.gridSize) || 128,
      colors: Number(opts.colors) || 44,
      scale: Number(opts.scale) || 4,
      dither: Boolean(opts.dither),
      levels: Number(opts.levels) || 32,
      autoCrop: Boolean(opts.autoCrop),
    },
    { pythonExe: paths.pythonExe, timeoutMs: 120000 },
  );
}

export async function runPixelCritique(opts = {}, customSettings = null) {
  const paths = resolvePixelPaths(customSettings);
  const src = path.resolve(expandTilde(String(opts.src || '').trim()));
  if (!opts.src || !fs.existsSync(src)) {
    throw new Error(`Image not found: ${opts.src || '(empty)'}`);
  }
  return runPythonJson(
    paths.opsScript,
    {
      action: 'critique',
      pixelKitPath: paths.pixelKitPath,
      src,
      scale: Number(opts.scale) || 0,
    },
    { pythonExe: paths.pythonExe, timeoutMs: 60000 },
  );
}

export async function runPixelBlueprint(opts = {}, customSettings = null) {
  const paths = resolvePixelPaths(customSettings);
  const src = path.resolve(expandTilde(String(opts.src || '').trim()));
  if (!opts.src || !fs.existsSync(src)) {
    throw new Error(`Source image not found: ${opts.src || '(empty)'}`);
  }
  fs.mkdirSync(paths.outputDir, { recursive: true });
  const baseName = path.parse(src).name.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40) || 'sprite';
  const out = opts.out
    ? path.resolve(expandTilde(opts.out))
    : path.join(paths.outputDir, `${baseName}_bp_${stamp()}.png`);
  return runPythonJson(
    paths.opsScript,
    {
      action: 'blueprint',
      src,
      out,
      ops: Array.isArray(opts.ops) && opts.ops.length ? opts.ops : ['key_bg', 'trim', 'outline'],
      gridSize: Number(opts.gridSize) || 0,
      scale: Number(opts.scale) || 1,
      outlineColor: opts.outlineColor || '#FFFFFF',
      outlineConnectivity: Number(opts.outlineConnectivity) || 4,
      palette: opts.palette || '',
      customPalette: Array.isArray(opts.customPalette) ? opts.customPalette : [],
      colors: Number(opts.colors) || 24,
      trimPad: Number(opts.trimPad) || 0,
      keyTolerance: Number(opts.keyTolerance) || 28,
    },
    { pythonExe: paths.pythonExe, timeoutMs: 120000 },
  );
}

export async function runPixelGifToSheet(opts = {}, customSettings = null) {
  const paths = resolvePixelPaths(customSettings);
  const src = path.resolve(expandTilde(String(opts.src || '').trim()));
  if (!opts.src || !fs.existsSync(src)) {
    throw new Error(`GIF not found: ${opts.src || '(empty)'}`);
  }
  fs.mkdirSync(paths.outputDir, { recursive: true });
  const baseName = path.parse(src).name.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40) || 'sheet';
  const out = opts.out
    ? path.resolve(expandTilde(opts.out))
    : path.join(paths.outputDir, `${baseName}_sheet_${stamp()}.png`);
  return runPythonJson(
    paths.opsScript,
    { action: 'gif_to_sheet', src, out },
    { pythonExe: paths.pythonExe, timeoutMs: 60000 },
  );
}

export async function runPixelSheetToGif(opts = {}, customSettings = null) {
  const paths = resolvePixelPaths(customSettings);
  fs.mkdirSync(paths.outputDir, { recursive: true });
  const out = opts.out
    ? path.resolve(expandTilde(opts.out))
    : path.join(paths.outputDir, `anim_${stamp()}.gif`);
  return runPythonJson(
    paths.opsScript,
    {
      action: 'sheet_to_gif',
      src: opts.src ? path.resolve(expandTilde(String(opts.src))) : '',
      frames: Array.isArray(opts.frames) ? opts.frames.map((f) => path.resolve(expandTilde(String(f)))) : [],
      out,
      frameWidth: Number(opts.frameWidth) || 0,
      frameCount: Number(opts.frameCount) || 0,
      scale: Number(opts.scale) || 4,
      durationMs: Number(opts.durationMs) || 100,
      durations: Array.isArray(opts.durations) ? opts.durations : undefined,
      outlineColor: opts.outlineColor || '',
      onionSkinOut: opts.onionSkinOut ? path.resolve(expandTilde(String(opts.onionSkinOut))) : '',
    },
    { pythonExe: paths.pythonExe, timeoutMs: 120000 },
  );
}

export function listPixelGallery(customSettings = null) {
  const paths = resolvePixelPaths(customSettings);
  if (!fs.existsSync(paths.outputDir)) {
    return { ok: true, dir: paths.outputDir, count: 0, files: [] };
  }
  const files = fs
    .readdirSync(paths.outputDir, { withFileTypes: true })
    .filter((e) => e.isFile() && IMG_EXT.has(path.extname(e.name).toLowerCase()))
    .map((e) => {
      const full = path.join(paths.outputDir, e.name);
      const st = fs.statSync(full);
      return { name: e.name, path: full, size: st.size, mtime: st.mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  return { ok: true, dir: paths.outputDir, count: files.length, files };
}

export function resolveSafePixelFile(name, customSettings = null) {
  const raw = String(name || '').trim();
  if (!raw || raw.includes('\0') || raw.includes('/') || raw.includes('\\') || raw === '..' || raw === '.') {
    return { ok: false, status: 403, error: 'Invalid pixel gallery filename' };
  }
  const paths = resolvePixelPaths(customSettings);
  const base = fs.existsSync(paths.outputDir) ? fs.realpathSync(paths.outputDir) : path.resolve(paths.outputDir);
  const target = path.resolve(base, raw);
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  if (!norm(target).startsWith(norm(base) + path.sep)) {
    return { ok: false, status: 403, error: 'Path escapes pixel gallery directory' };
  }
  const ext = path.extname(target).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : (ext === '.jpg' || ext === '.jpeg') ? 'image/jpeg' : '';
  if (!mime) return { ok: false, status: 403, error: 'Unsupported extension' };
  if (!fs.existsSync(target)) return { ok: false, status: 404, error: 'File not found' };
  const realTarget = fs.realpathSync(target);
  if (!norm(realTarget).startsWith(norm(base) + path.sep)) {
    return { ok: false, status: 403, error: 'Symlink escapes pixel directory' };
  }
  const st = fs.statSync(realTarget);
  if (!st.isFile()) return { ok: false, status: 403, error: 'Not a file' };
  return { ok: true, filePath: realTarget, contentType: mime, size: st.size };
}

export function deletePixelGalleryFiles(names, customSettings = null) {
  const list = Array.isArray(names) ? names : names ? [names] : [];
  const removed = [];
  const rejected = [];
  for (const n of list) {
    const chk = resolveSafePixelFile(n, customSettings);
    if (!chk.ok) {
      rejected.push(String(n));
      continue;
    }
    try {
      fs.unlinkSync(chk.filePath);
      removed.push(path.basename(chk.filePath));
    } catch {
      rejected.push(String(n));
    }
  }
  return { ok: removed.length > 0, removed, rejected, ...listPixelGallery(customSettings) };
}
