import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expandTilde, getDataRoot, getDefaultPicRoot, loadSettings, PLUGIN_ROOT, resolveExecutableOnPath } from './settings-store.mjs';

const execFileAsync = promisify(execFile);

const DEFAULT_REPO_DIR = path.join(PLUGIN_ROOT, 'vendor', 'gif-factory');

export const GIF_FACTORY_MOTIONS = [
  'nod', 'jump', 'sway', 'startle', 'tremble', 'ponder', 'breathe', 'stomp',
  'rush', 'peek', 'pulse', 'pop', 'offer', 'lean', 'droop', 'dance',
];

export const GIF_FACTORY_ICONS = [
  'none', 'spark', 'heart', 'tear', 'check', 'question', 'alert', 'sleep',
  'steam', 'note', 'cross', 'bubble', 'dots', 'bolt', 'arrow', 'petal',
];

export function resolveGifFactoryPaths(customSettings = null) {
  const s = customSettings || loadSettings();
  const cfgArt = s.artStudio || {};
  const repoDir = path.resolve(expandTilde(cfgArt.gifFactoryDir || DEFAULT_REPO_DIR));
  const scriptsDir = path.join(repoDir, 'scripts');
  const catalogPath = path.join(repoDir, 'styles', 'catalog.json');
  const exportPackScript = path.join(scriptsDir, 'export_pack.py');
  const exportPixelActionsScript = path.join(scriptsDir, 'export_pixel_actions.py');
  const exportKeyframesScript = path.join(scriptsDir, 'export_keyframes.py');
  const reviewGifScript = path.join(scriptsDir, 'review_gif.py');
  const outputDir = path.resolve(expandTilde(cfgArt.pixelOutputDir || path.join(getDefaultPicRoot(), 'pixel')));

  const pyCandidates = [
    cfgArt.pixelPythonPath ? expandTilde(cfgArt.pixelPythonPath) : '',
    cfgArt.paintPythonPath ? expandTilde(cfgArt.paintPythonPath) : '',
    process.env.ART_STUDIO_PYTHON ? expandTilde(process.env.ART_STUDIO_PYTHON) : '',
    path.join(getDataRoot(), 'venv', 'Scripts', 'python.exe'),
    path.join(getDataRoot(), 'venv', 'bin', 'python'),
    path.join(PLUGIN_ROOT, '.venv', 'Scripts', 'python.exe'),
    path.join(PLUGIN_ROOT, '.venv', 'bin', 'python'),
    resolveExecutableOnPath('python'),
    resolveExecutableOnPath('python3'),
  ].filter(Boolean);
  const pythonExe = pyCandidates.find((p) => fs.existsSync(p)) || (process.platform === 'win32' ? 'python' : 'python3');

  const fontCandidates = [
    cfgArt.gifFactoryFont ? expandTilde(cfgArt.gifFactoryFont) : '',
    'C:\\Windows\\Fonts\\msyhbd.ttc',
    'C:\\Windows\\Fonts\\msyh.ttc',
    'C:\\Windows\\Fonts\\simhei.ttf',
    'C:\\Windows\\Fonts\\arial.ttf',
    '/System/Library/Fonts/PingFang.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  ].filter(Boolean);
  const fontPath = fontCandidates.find((p) => fs.existsSync(p)) || fontCandidates[0] || '';

  return {
    repoDir,
    repoExists: fs.existsSync(repoDir),
    catalogPath,
    catalogExists: fs.existsSync(catalogPath),
    exportPackScript,
    exportPixelActionsScript,
    exportKeyframesScript,
    reviewGifScript,
    scriptsReady: fs.existsSync(exportPackScript) && fs.existsSync(reviewGifScript),
    pythonExe,
    fontPath,
    outputDir,
  };
}

export async function getGifFactoryStatus(customSettings = null) {
  const paths = resolveGifFactoryPaths(customSettings);
  let pillowOk = false;
  let pythonVersion = null;
  let error = null;

  try {
    const { stdout } = await execFileAsync(
      paths.pythonExe,
      ['-c', 'import sys, PIL; print(sys.version.split()[0] + "|" + PIL.__version__)'],
      { timeout: 10000, windowsHide: true },
    );
    const [pyVer, pilVer] = (stdout || '').trim().split('|');
    pythonVersion = pyVer ? `Python ${pyVer} / Pillow ${pilVer || '?'}` : null;
    pillowOk = Boolean(pilVer);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  return {
    ok: paths.repoExists && paths.scriptsReady && pillowOk,
    pillowOk,
    pythonVersion,
    error,
    motions: GIF_FACTORY_MOTIONS,
    icons: GIF_FACTORY_ICONS,
    ...paths,
  };
}

export function listGifFactoryTemplates(customSettings = null) {
  const paths = resolveGifFactoryPaths(customSettings);
  let styles = [];
  if (paths.catalogExists) {
    try {
      const raw = JSON.parse(fs.readFileSync(paths.catalogPath, 'utf8'));
      if (Array.isArray(raw)) {
        styles = raw.map((item) => ({
          id: item.id,
          name: item.name,
          category: item.category,
          use: item.use,
          guide: item.guide,
          caseCount: Array.isArray(item.cases) ? item.cases.length : 0,
        }));
      }
    } catch {}
  }
  return {
    ok: true,
    repoDir: paths.repoDir,
    styles,
    motions: GIF_FACTORY_MOTIONS,
    icons: GIF_FACTORY_ICONS,
  };
}

async function runPyScript(pythonExe, scriptPath, args, cwd, timeoutMs = 120000) {
  const { stdout, stderr } = await execFileAsync(pythonExe, [scriptPath, ...args], {
    cwd,
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  });
  return { stdout: (stdout || '').trim(), stderr: (stderr || '').trim() };
}

export async function runGifFactoryRender(opts = {}, customSettings = null) {
  const paths = resolveGifFactoryPaths(customSettings);
  if (!paths.scriptsReady) {
    throw new Error(`gif-factory scripts not found under ${paths.repoDir}`);
  }

  const mode = String(opts.mode || 'pack');
  const outDir = path.resolve(expandTilde(opts.outDir || path.join(paths.outputDir, 'gif_factory_out')));
  fs.mkdirSync(outDir, { recursive: true });

  if (mode === 'review') {
    const gifPath = path.resolve(expandTilde(String(opts.gif || opts.src || '').trim()));
    if (!gifPath || !fs.existsSync(gifPath)) {
      throw new Error(`GIF not found for review: ${opts.gif || opts.src || '(empty)'}`);
    }
    const reviewOut = opts.outDir ? outDir : path.join(path.dirname(gifPath), `${path.parse(gifPath).name}_review`);
    const cli = await runPyScript(paths.pythonExe, paths.reviewGifScript, ['extract', gifPath, reviewOut], paths.repoDir);
    const auditPath = path.join(reviewOut, 'audit.json');
    const audit = fs.existsSync(auditPath) ? JSON.parse(fs.readFileSync(auditPath, 'utf8')) : null;
    return { ok: true, mode, reviewOut, audit, cli };
  }

  if (mode === 'pixel_actions' || mode === 'keyframes') {
    const manifestPath = path.resolve(expandTilde(String(opts.manifest || '').trim()));
    if (!manifestPath || !fs.existsSync(manifestPath)) {
      throw new Error(`Manifest not found: ${opts.manifest || '(empty)'}`);
    }
    const script = mode === 'pixel_actions' ? paths.exportPixelActionsScript : paths.exportKeyframesScript;
    const args = [manifestPath, outDir, '--font', paths.fontPath];
    const cli = await runPyScript(paths.pythonExe, script, args, paths.repoDir);
    return { ok: true, mode, outDir, cli };
  }

  // mode === 'pack': single image or sprite sheet -> export_pack.py
  const src = path.resolve(expandTilde(String(opts.src || '').trim()));
  if (!src || !fs.existsSync(src)) {
    throw new Error(`Source image not found: ${opts.src || '(empty)'}`);
  }
  const tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), 'agy_giffac_'));
  try {
    const atlasCopy = path.join(tmpWork, `atlas${path.extname(src) || '.png'}`);
    fs.copyFileSync(src, atlasCopy);
    const cols = Math.max(1, Number(opts.cols) || 1);
    const rows = Math.max(1, Number(opts.rows) || 1);
    const cellCol = Math.max(0, Number(opts.cellCol) || 0);
    const cellRow = Math.max(0, Number(opts.cellRow) || 0);
    const name = String(opts.name || path.parse(src).name || 'sticker').replace(/[^\p{L}\p{N}_-]+/gu, '_');
    const motion = GIF_FACTORY_MOTIONS.includes(opts.motion) ? opts.motion : 'bounce' === opts.motion ? 'jump' : 'nod';
    const icon = GIF_FACTORY_ICONS.includes(opts.icon) ? opts.icon : 'spark';
    const renderStyle = opts.renderStyle === 'pixel' ? 'pixel' : 'hd';

    const groupName = opts.folder || 'gifs';
    const textVal = (opts.text != null && String(opts.text).trim()) ? String(opts.text).trim() : name;
    const manifest = {
      title: opts.title || name,
      count: 1,
      render_style: renderStyle,
      groups: [
        {
          name: groupName,
          atlas: path.basename(atlasCopy),
          grid: [cols, rows],
          ink: opts.ink || '#181A22',
          tint: opts.tint || '#FF2A55',
          entries: [
            {
              cell: [cellCol, cellRow],
              text: textVal,
              motion,
              icon,
              ...(opts.seed != null ? { seed: Number(opts.seed) } : {}),
            },
          ],
        },
      ],
    };
    const manifestPath = path.join(tmpWork, 'manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

    const packArgs = [
      manifestPath,
      outDir,
      '--font', paths.fontPath,
      '--render-style', renderStyle,
      '--jobs', '1',
    ];
    const cli = await runPyScript(paths.pythonExe, paths.exportPackScript, packArgs, paths.repoDir);
    const groupOutDir = path.join(outDir, 'GIF合集', `01-${groupName}`);
    let gifFile = null;
    if (fs.existsSync(groupOutDir)) {
      const found = fs.readdirSync(groupOutDir).find((f) => f.toLowerCase().endsWith('.gif'));
      if (found) gifFile = path.join(groupOutDir, found);
    }
    let audit = null;
    if (gifFile && fs.existsSync(gifFile)) {
      const reviewDir = path.join(outDir, '_review', name);
      await runPyScript(paths.pythonExe, paths.reviewGifScript, ['extract', gifFile, reviewDir], paths.repoDir).catch(() => {});
      const auditPath = path.join(reviewDir, 'audit.json');
      if (fs.existsSync(auditPath)) audit = JSON.parse(fs.readFileSync(auditPath, 'utf8'));
    }
    return {
      ok: Boolean(gifFile && fs.existsSync(gifFile)),
      mode,
      outDir,
      gifFile,
      renderStyle,
      motion,
      icon,
      audit,
      cli,
    };
  } finally {
    try { fs.rmSync(tmpWork, { recursive: true, force: true }); } catch {}
  }
}
