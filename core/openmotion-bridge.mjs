import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expandTilde, getDataRoot, loadSettings, PLUGIN_ROOT, resolveExecutableOnPath } from './settings-store.mjs';

export function resolveOpenMotionConfig(customSettings = null) {
  const s = customSettings || loadSettings();
  const art = s.artStudio || {};
  const rootCandidates = [
    art.openmotionRoot ? expandTilde(art.openmotionRoot) : '',
    process.env.OPENMOTION_ROOT ? expandTilde(process.env.OPENMOTION_ROOT) : '',
    path.join(PLUGIN_ROOT, 'vendor', 'openmotion'),
    path.join(getDataRoot(), 'openmotion'),
    path.join(os.homedir(), 'openmotion'),
  ].filter(Boolean);
  const rootDir = path.resolve(
    rootCandidates.find((d) => fs.existsSync(path.join(d, 'mcp.ts'))) || rootCandidates[0] || path.join(PLUGIN_ROOT, 'vendor', 'openmotion'),
  );
  const dataDir = path.resolve(expandTilde(art.openmotionDataDir || path.join(getDataRoot(), 'openmotion-data')));
  const ffmpegPath =
    (art.ffmpegPath ? expandTilde(art.ffmpegPath) : '') ||
    resolveExecutableOnPath('ffmpeg', [path.join(getDataRoot(), 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')]) ||
    '';
  const ffprobePath =
    (art.ffprobePath ? expandTilde(art.ffprobePath) : '') ||
    resolveExecutableOnPath('ffprobe', [path.join(getDataRoot(), 'bin', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe')]) ||
    '';
  const previewJsonPath = path.join(dataDir, 'preview.json');

  let port = Number(art.openmotionPort || 4173);
  try {
    if (fs.existsSync(previewJsonPath)) {
      const pj = JSON.parse(fs.readFileSync(previewJsonPath, 'utf8'));
      if (Number.isInteger(pj?.port) && pj.port >= 1024 && pj.port <= 65535) {
        port = pj.port;
      }
    }
  } catch {}

  const mcpEntry = path.join(rootDir, 'mcp.ts');
  const previewEntry = path.join(rootDir, 'preview.ts');
  const nodeExe = process.execPath || 'C:\\Program Files\\nodejs\\node.exe';

  return {
    rootDir,
    rootExists: fs.existsSync(rootDir),
    mcpEntry,
    mcpExists: fs.existsSync(mcpEntry),
    previewEntry,
    previewExists: fs.existsSync(previewEntry),
    dataDir,
    dataExists: fs.existsSync(dataDir),
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    ffmpegPath,
    ffmpegExists: Boolean(ffmpegPath && fs.existsSync(ffmpegPath)),
    ffprobePath,
    ffprobeExists: Boolean(ffprobePath && fs.existsSync(ffprobePath)),
    nodeExe,
  };
}

function scanProjectsReadOnly(dataDir) {
  const out = { videoProjects: [], designProjects: [], gameProjects: [] };
  if (!fs.existsSync(dataDir)) return out;

  const projectRoot = path.join(dataDir, 'project');
  if (fs.existsSync(projectRoot)) {
    try {
      const metaPath = path.join(projectRoot, 'project.json');
      if (fs.existsSync(metaPath)) {
        const j = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        out.videoProjects.push({ id: j.id || 'project', title: j.title || 'Default Project', updatedAt: j.updatedAt || null });
      }
    } catch {}
  }

  const phase1Dir = path.join(dataDir, 'phase1', 'projects');
  if (fs.existsSync(phase1Dir)) {
    try {
      for (const ent of fs.readdirSync(phase1Dir, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const meta = path.join(phase1Dir, ent.name, 'project.json');
        let title = ent.name;
        let updatedAt = null;
        try {
          if (fs.existsSync(meta)) {
            const j = JSON.parse(fs.readFileSync(meta, 'utf8'));
            title = j.title || title;
            updatedAt = j.updatedAt || null;
          }
        } catch {}
        out.videoProjects.push({ id: ent.name, title, updatedAt });
      }
    } catch {}
  }

  for (const [sub, key] of [
    ['design', 'designProjects'],
    ['games', 'gameProjects'],
  ]) {
    const dir = path.join(dataDir, sub);
    if (!fs.existsSync(dir)) continue;
    try {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        out[key].push({ id: ent.name, path: path.join(dir, ent.name) });
      }
    } catch {}
  }

  return out;
}

export async function getOpenMotionStatus(customSettings = null) {
  const cfg = resolveOpenMotionConfig(customSettings);
  let online = false;
  let health = null;
  let probeError = null;
  try {
    const resp = await fetch(`${cfg.baseUrl}/api/health`, { signal: AbortSignal.timeout(2000) });
    if (resp.ok) {
      health = await resp.json();
      online = health?.service === 'motion-preview';
    } else {
      probeError = `HTTP ${resp.status}`;
    }
  } catch (err) {
    probeError = err instanceof Error ? err.message : String(err);
  }

  const projects = scanProjectsReadOnly(cfg.dataDir);
  return {
    ok: true,
    online,
    baseUrl: cfg.baseUrl,
    studioUrl: health?.studioUrl || `${cfg.baseUrl}/`,
    rootDir: cfg.rootDir,
    rootExists: cfg.rootExists,
    mcpExists: cfg.mcpExists,
    dataDir: cfg.dataDir,
    dataExists: cfg.dataExists,
    ffmpegPath: cfg.ffmpegPath,
    ffmpegExists: cfg.ffmpegExists,
    ffprobePath: cfg.ffprobePath,
    ffprobeExists: cfg.ffprobeExists,
    health,
    probeError,
    projects,
    mcpToolsCount: health?.mcp?.tools?.length || 34,
  };
}

export async function ensureOpenMotionService(customSettings = null) {
  const status = await getOpenMotionStatus(customSettings);
  if (status.online) {
    return { ok: true, alreadyRunning: true, ...status };
  }
  const cfg = resolveOpenMotionConfig(customSettings);
  if (!cfg.rootExists || !cfg.previewExists) {
    throw new Error(`OpenMotion root or preview.ts missing: ${cfg.previewEntry}`);
  }
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const logPath = path.join(cfg.dataDir, 'studio-agy-launch.log');
  const logFd = fs.openSync(logPath, 'a');
  try {
    const child = spawn(cfg.nodeExe, ['--experimental-strip-types', cfg.previewEntry], {
      cwd: cfg.rootDir,
      detached: true,
      stdio: ['ignore', logFd, logFd],
      windowsHide: true,
      env: {
        ...process.env,
        PORT: String(cfg.port),
        MOTION_DATA_DIR: cfg.dataDir,
        ...(cfg.ffmpegExists ? { FFMPEG_PATH: cfg.ffmpegPath, HYPERFRAMES_FFMPEG_PATH: cfg.ffmpegPath } : {}),
        ...(cfg.ffprobeExists ? { FFPROBE_PATH: cfg.ffprobePath, HYPERFRAMES_FFPROBE_PATH: cfg.ffprobePath } : {}),
      },
    });
    child.unref();
  } finally {
    fs.closeSync(logFd);
  }

  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const st = await getOpenMotionStatus(customSettings);
    if (st.online) {
      return { ok: true, alreadyRunning: false, launched: true, ...st };
    }
  }
  return {
    ok: false,
    alreadyRunning: false,
    launched: true,
    error: 'Launched OpenMotion preview.ts in background; check studio-agy-launch.log if not yet ready.',
    ...(await getOpenMotionStatus(customSettings)),
  };
}
