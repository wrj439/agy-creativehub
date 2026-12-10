import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PLUGIN_ROOT = path.resolve(__dirname, '..');

export function expandTilde(p) {
  const s = String(p || '').trim();
  if (!s) return '';
  if (s === '~') return os.homedir();
  if (s.startsWith('~/') || s.startsWith('~\\')) {
    return path.join(os.homedir(), s.slice(2));
  }
  return s;
}

export function getDataRoot() {
  const raw = process.env.AGY_ART_STUDIO_DATA || process.env.PORTABLE_DATA_DIR || '';
  return raw ? path.resolve(expandTilde(raw)) : path.join(os.homedir(), '.art-studio');
}

export function getDefaultPicRoot() {
  const raw = process.env.AGY_ART_STUDIO_OUTPUT_DIR || '';
  return raw ? path.resolve(expandTilde(raw)) : path.join(os.homedir(), 'Pictures', 'art-studio');
}

export function resolveExecutableOnPath(cmdName, extraCandidates = []) {
  for (const cand of extraCandidates) {
    if (!cand) continue;
    const resolved = path.resolve(expandTilde(cand));
    if (fs.existsSync(resolved)) return resolved;
  }
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  const pathDirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    for (const ext of exts) {
      const full = path.join(dir, `${cmdName}${ext}`);
      try {
        if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
      } catch {}
    }
  }
  return '';
}

const DATA_ROOT = getDataRoot();
const PIC_ROOT = getDefaultPicRoot();

export const DEFAULT_SETTINGS = {
  comfyui: {
    serverUrl: 'http://127.0.0.1:8188',
    apiKeyEnv: 'COMFYUI_API_KEY',
    mediaBaseUrl: '',
    outputDir: path.join(PIC_ROOT, 'comfyui'),
    installDirs: [],
    workflowsDir: '',
    skillsDir: '',
    comfyImageSkillDir: '',
  },
  geminiMedia: {
    webBaseUrl: 'http://127.0.0.1:8083',
    kernelEnvPath: path.join(DATA_ROOT, 'gemini-web', 'kernel.env'),
    kernelBinPath: '',
    browserPath: '',
    proxyUrl: '',
    autoStartKernel: false,
    upscaleImages: false,
    keepAliveEnabled: false,
    keepAliveIntervalMinutes: 0.25,
    outputDir: path.join(PIC_ROOT, 'gemini'),
    musicModel: 'gemini-music',
    videoModel: 'gemini-video',
    imageModel: 'gemini-image',
    canvasModel: 'gemini-canvas',
    officialApiKeyEnv: 'GEMINI_API_KEY',
    officialVideoModel: 'gemini-omni-1.2-flash',
    officialTtsModel: 'gemini-3.8-flash-tts',
  },
  googleFlow: {
    proxyBaseUrl: '',
    proxyApiKeyEnv: 'FLOW_API_KEY',
    flowWebUrl: 'https://labs.google/fx/tools/flow',
    flowMusicWebUrl: 'https://flow.music.google',
    outputDir: path.join(PIC_ROOT, 'gemini'),
    monthlyVideoCredits: 10000,
    dailyRefreshCredits: 50,
    monthlyMusicCredits: 30000,
    defaultVideoModel: 'veo-fast',
    defaultMusicModel: 'flow-music',
  },
  artStudio: {
    openmotionRoot: '',
    openmotionDataDir: path.join(DATA_ROOT, 'openmotion-data'),
    openmotionPort: 4173,
    ffmpegPath: '',
    ffprobePath: '',
    paintDataDir: path.join(DATA_ROOT, 'paint'),
    paintPythonPath: '',
    paintOutputDir: path.join(PIC_ROOT, 'vector'),
    paintDefaultSize: 2048,
    pixelOutputDir: path.join(PIC_ROOT, 'pixel'),
    pixelPythonPath: '',
    gifFactoryDir: path.join(PLUGIN_ROOT, 'vendor', 'gif-factory'),
    codeAnimDir: path.join(PLUGIN_ROOT, 'vendor', 'code-anim-styles'),
    fyCodeAnimSkillDir: path.join(PLUGIN_ROOT, 'skills', 'fy-code-animation'),
  },
  drawai: {
    root: path.join(PLUGIN_ROOT, 'vendor', 'dsh-drawai'),
    repoRoot: path.join(PLUGIN_ROOT, 'vendor', 'dsh-drawai'),
    workspaceDir: path.join(PIC_ROOT, 'drawai'),
    defaultTemplate: 'architecture',
    exportScale: 2,
    defaultLayout: 'dagre-tb',
  },
  stitch: {
    apiKeyEnv: 'STITCH_API_KEY',
    mcpUrl: 'https://stitch.googleapis.com/mcp',
    webUrl: 'https://stitch.withgoogle.com',
    outputDir: path.join(PIC_ROOT, 'stitch'),
  },
  genie: {
    apiKeyEnv: 'GENIE_API_KEY',
    webUrl: 'https://labs.google/fx/projectgenie',
    model: 'models/genie-4',
    defaultTransport: 'webrtc',
  },
};

export function getSettingsPath(overridePath) {
  if (overridePath) return path.resolve(expandTilde(overridePath));
  if (process.env.AGY_ART_STUDIO_SETTINGS) {
    return path.resolve(expandTilde(process.env.AGY_ART_STUDIO_SETTINGS));
  }
  return path.join(getDataRoot(), 'settings.json');
}

function deepMerge(target, source) {
  const out = Array.isArray(target) ? [...target] : { ...target };
  if (!source || typeof source !== 'object' || Array.isArray(source)) return out;
  for (const [k, v] of Object.entries(source)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = deepMerge(out[k], v);
    } else if (v !== undefined) {
      out[k] = Array.isArray(v) ? [...v] : v;
    }
  }
  return out;
}

export function loadSettings(overridePath) {
  const filePath = getSettingsPath(overridePath);
  let raw = {};
  try {
    if (fs.existsSync(filePath)) {
      raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch {}
  return deepMerge(DEFAULT_SETTINGS, raw);
}

export function saveSettings(patch, overridePath) {
  const filePath = getSettingsPath(overridePath);
  const current = loadSettings(overridePath);
  const merged = deepMerge(current, patch || {});
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  return { path: filePath, settings: merged };
}

export function readGeminiWebKernelEnv(kernelEnvPath) {
  const resolved = expandTilde(kernelEnvPath || DEFAULT_SETTINGS.geminiMedia.kernelEnvPath);
  const out = {};
  try {
    if (!resolved || !fs.existsSync(resolved)) return out;
    const text = fs.readFileSync(resolved, 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/.exec(line);
      if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '').trim();
    }
  } catch {}
  return out;
}

export function readGeminiWebKernelKey(kernelEnvPath) {
  return readGeminiWebKernelEnv(kernelEnvPath).API_KEY || '';
}

export function resolveGeminiWebEndpoint(customSettings = null) {
  const s = customSettings || loadSettings();
  const gm = s.geminiMedia || DEFAULT_SETTINGS.geminiMedia;
  const kernelEnvPath = path.resolve(expandTilde(gm.kernelEnvPath || DEFAULT_SETTINGS.geminiMedia.kernelEnvPath));
  const env = readGeminiWebKernelEnv(kernelEnvPath);
  const stateDir = path.dirname(kernelEnvPath);
  const exeName = process.platform === 'win32' ? 'gemini-web2api-go.exe' : 'gemini-web2api-go';
  const configuredBin = gm.kernelBinPath ? path.resolve(expandTilde(gm.kernelBinPath)) : '';
  const binPath = configuredBin || path.join(stateDir, 'bin', exeName);
  const configuredBase = String(gm.webBaseUrl || '').trim().replace(/\/+$/, '');
  const envPort = Number(env.PORT || 0);
  const isDefaultLocal = !configuredBase || configuredBase === 'http://127.0.0.1:8083' || configuredBase === 'http://localhost:8083';
  const baseUrl = isDefaultLocal && envPort > 0 ? `http://127.0.0.1:${envPort}` : (configuredBase || 'http://127.0.0.1:8083');
  let port = envPort;
  if (!port) {
    try {
      port = Number(new URL(baseUrl).port || 8083);
    } catch {
      port = 8083;
    }
  }
  return {
    baseUrl,
    port,
    kernelEnvPath,
    stateDir,
    binPath,
    dbPath: path.join(stateDir, 'kernel.db'),
    profileDir: path.join(stateDir, 'browser-profile'),
    apiKey: env.API_KEY || '',
    adminToken: env.ADMIN_TOKEN || '',
    env,
  };
}

export function resolveEnvKeyStatus(envName) {
  const name = String(envName || '').trim();
  if (!name) return false;
  return Boolean(process.env[name]?.trim());
}
