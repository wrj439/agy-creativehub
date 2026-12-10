import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandTilde, getDataRoot, getDefaultPicRoot, loadSettings, resolveExecutableOnPath } from './settings-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const IMG_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg']);
const PREVIEW_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml; charset=utf-8',
};

const LIVE = new Map();

export function resolvePaintScript() {
  return path.resolve(__dirname, '..', 'vendor', 'dsh-paint', 'lib', 'paint.py');
}

export function resolvePaintPaths(customSettings = null) {
  const s = customSettings || loadSettings();
  const cfgArt = s.artStudio || {};
  const dataDir = path.resolve(expandTilde(cfgArt.paintDataDir || path.join(getDataRoot(), 'paint')));
  const dshConfigFile = path.join(dataDir, 'config.json');
  let dshCfg = {};
  try {
    if (fs.existsSync(dshConfigFile)) {
      dshCfg = JSON.parse(fs.readFileSync(dshConfigFile, 'utf8'));
    }
  } catch {}
  const outputDir = path.resolve(
    expandTilde(cfgArt.paintOutputDir || dshCfg?.modules?.paint?.outputDir || path.join(getDefaultPicRoot(), 'vector')),
  );
  const galleryDir = path.resolve(expandTilde(dshCfg?.galleryDir || outputDir));
  const progressFile = path.join(dataDir, 'paint-progress.json');
  const controlFile = path.join(dataDir, 'paint-control.json');
  const defaultSize = Number(cfgArt.paintDefaultSize || dshCfg?.modules?.paint?.defaultSize || 2048);

  const pythonCandidates = [
    cfgArt.paintPythonPath ? expandTilde(cfgArt.paintPythonPath) : '',
    dshCfg?.modules?.paint?.pythonPath ? expandTilde(dshCfg.modules.paint.pythonPath) : '',
    process.env.ART_STUDIO_PYTHON ? expandTilde(process.env.ART_STUDIO_PYTHON) : '',
    path.join(getDataRoot(), 'venv', 'Scripts', 'python.exe'),
    path.join(getDataRoot(), 'venv', 'bin', 'python'),
    path.join(__dirname, '..', '.venv', 'Scripts', 'python.exe'),
    path.join(__dirname, '..', '.venv', 'bin', 'python'),
    resolveExecutableOnPath('python'),
    resolveExecutableOnPath('python3'),
  ].filter(Boolean);

  let pythonExe = '';
  for (const p of pythonCandidates) {
    if (fs.existsSync(p)) {
      pythonExe = p;
      break;
    }
  }
  if (!pythonExe) {
    pythonExe = process.platform === 'win32' ? 'python' : 'python3';
  }

  return {
    dataDir,
    dshConfigFile,
    outputDir,
    galleryDir,
    progressFile,
    controlFile,
    defaultSize,
    pythonExe,
    pythonExists: pythonExe.includes('\\') || pythonExe.includes('/') ? fs.existsSync(pythonExe) : true,
    scriptPath: resolvePaintScript(),
    scriptExists: fs.existsSync(resolvePaintScript()),
  };
}

function readJsonSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

export function getPaintState(customSettings = null) {
  const paths = resolvePaintPaths(customSettings);
  const progress = readJsonSafe(paths.progressFile);
  let ageMs = 0;
  try {
    if (fs.existsSync(paths.progressFile)) {
      ageMs = Date.now() - fs.statSync(paths.progressFile).mtimeMs;
    }
  } catch {}
  const total = Number(progress?.total) || 0;
  const done = Number(progress?.done) || 0;
  const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : 0;
  const alive = LIVE.has('paint');
  const running = Boolean(progress?.running);
  const stale = running && !alive && ageMs > 45000;

  return {
    ok: true,
    paths,
    live: LIVE.get('paint') || null,
    present: Boolean(progress),
    task: progress
      ? {
          label: progress.label || '矢量重绘',
          running,
          paused: Boolean(progress.paused),
          stopped: Boolean(progress.stopped),
          done,
          total,
          pct,
          elapsed: progress.elapsed ?? 0,
          eta: progress.eta ?? 0,
          note: progress.note || '',
          updated: progress.updated || '',
          error: progress.error ? String(progress.error) : null,
          ageMs,
          alive,
          stale,
        }
      : null,
  };
}

export function sendPaintControl(action, customSettings = null) {
  const act = String(action || '').trim().toLowerCase();
  if (!['pause', 'resume', 'stop'].includes(act)) {
    throw new Error('action must be pause, resume, or stop');
  }
  const paths = resolvePaintPaths(customSettings);
  fs.mkdirSync(path.dirname(paths.controlFile), { recursive: true });
  const payload = { action: act, at: Date.now(), iso: new Date().toISOString() };
  fs.writeFileSync(paths.controlFile, JSON.stringify(payload, null, 2), 'utf8');
  return { ok: true, control: payload, controlFile: paths.controlFile };
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function runVectorizeDraw(opts = {}, customSettings = null) {
  const srcPath = path.resolve(expandTilde(String(opts.src || '').trim()));
  if (!opts.src || !fs.existsSync(srcPath)) {
    throw new Error(`Input image not found: ${opts.src || '(empty)'}`);
  }
  const paths = resolvePaintPaths(customSettings);
  if (!paths.scriptExists) {
    throw new Error(`paint.py not found: ${paths.scriptPath}`);
  }
  const outDir = path.resolve(expandTilde(opts.outputDir || paths.outputDir));
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(paths.dataDir, { recursive: true });

  const base = path.join(outDir, `画-${stamp()}`);
  const png = opts.out ? path.resolve(expandTilde(opts.out)) : `${base}.png`;
  const svg = opts.svg ? path.resolve(expandTilde(opts.svg)) : `${base}.svg`;
  const size = Math.max(128, Math.min(8192, Number(opts.size) || paths.defaultSize || 2048));

  const args = [
    paths.scriptPath,
    '--src',
    srcPath,
    '--out',
    png,
    '--svg',
    svg,
    '--size',
    String(size),
    '--label',
    String(opts.label || '矢量重绘'),
    '--prog',
    paths.progressFile,
    '--ctl',
    paths.controlFile,
  ];
  if (opts.trace && Number(opts.trace) > 0) args.push('--trace', String(Number(opts.trace)));
  if (opts.ss && Number(opts.ss) >= 1) args.push('--ss', String(Number(opts.ss)));
  if (opts.speckle !== undefined) args.push('--speckle', String(Number(opts.speckle)));
  if (opts.layerDiff !== undefined) args.push('--layer-diff', String(Number(opts.layerDiff)));
  if (opts.precision !== undefined) args.push('--precision', String(Number(opts.precision)));
  if (opts.corner !== undefined) args.push('--corner', String(Number(opts.corner)));
  if (opts.crop) args.push('--crop');

  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 30 * 60 * 1000;

  return new Promise((resolve, reject) => {
    const child = spawn(paths.pythonExe, ['-X', 'utf8', ...args], {
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
      },
    });
    LIVE.set('paint', { pid: child.pid, startedAt: Date.now(), src: srcPath, size });
    let out = '';
    let err = '';
    let settled = false;
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {}
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.stderr.on('data', (d) => {
      err += d;
    });
    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      LIVE.delete('paint');
      reject(e);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      LIVE.delete('paint');
      const lines = out.trim().split(/\r?\n/).filter(Boolean);
      const lastLine = lines[lines.length - 1] || '';
      let parsed = null;
      try {
        parsed = JSON.parse(lastLine);
      } catch {}
      if (code !== 0 || !parsed) {
        const msg = err.trim() || lastLine || `paint.py exited with code ${code}`;
        reject(new Error(msg));
        return;
      }
      resolve({
        ok: true,
        stopped: Boolean(parsed.stopped),
        shapes: parsed.shapes,
        width: parsed.width,
        height: parsed.height,
        seconds: parsed.seconds,
        png: parsed.png || png,
        svg: parsed.svg || svg,
        size,
        summary: `${parsed.stopped ? '已停止' : '完成'}：${parsed.shapes} 个形状，${parsed.width}×${parsed.height}，耗时 ${parsed.seconds}s`,
      });
    });
  });
}

export function listPaintGallery(customSettings = null) {
  const paths = resolvePaintPaths(customSettings);
  const dir = paths.galleryDir;
  if (!fs.existsSync(dir)) return { ok: true, dir, files: [] };
  const files = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && IMG_EXT.has(path.extname(e.name).toLowerCase()))
    .map((e) => {
      const full = path.join(dir, e.name);
      const st = fs.statSync(full);
      return { name: e.name, path: full, ext: path.extname(e.name).toLowerCase(), size: st.size, mtime: st.mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  return { ok: true, dir, count: files.length, files };
}

export function resolveSafePaintFile(name, customSettings = null) {
  const raw = String(name || '').trim();
  if (!raw || raw.includes('\0') || raw.includes('/') || raw.includes('\\') || raw === '..' || raw === '.') {
    return { ok: false, status: 403, error: 'Invalid paint gallery filename' };
  }
  const paths = resolvePaintPaths(customSettings);
  const base = fs.existsSync(paths.galleryDir) ? fs.realpathSync(paths.galleryDir) : path.resolve(paths.galleryDir);
  const target = path.resolve(base, raw);
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  if (!norm(target).startsWith(norm(base) + path.sep)) {
    return { ok: false, status: 403, error: 'Path escapes paint gallery directory' };
  }
  const ext = path.extname(target).toLowerCase();
  const contentType = PREVIEW_MIME[ext];
  if (!contentType) {
    return { ok: false, status: 403, error: `Unsupported file extension: ${ext || 'none'}` };
  }
  if (!fs.existsSync(target)) {
    return { ok: false, status: 404, error: 'File not found' };
  }
  const realTarget = fs.realpathSync(target);
  if (!norm(realTarget).startsWith(norm(base) + path.sep)) {
    return { ok: false, status: 403, error: 'Symlink escapes paint gallery directory' };
  }
  const st = fs.statSync(realTarget);
  if (!st.isFile()) {
    return { ok: false, status: 403, error: 'Not a file' };
  }
  return { ok: true, filePath: realTarget, contentType, size: st.size };
}

export function deletePaintGalleryFiles(names, customSettings = null) {
  const list = Array.isArray(names) ? names : names ? [names] : [];
  const removed = [];
  const rejected = [];
  for (const n of list) {
    const chk = resolveSafePaintFile(n, customSettings);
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
  return {
    ok: removed.length > 0,
    removed,
    rejected,
    ...listPaintGallery(customSettings),
  };
}
