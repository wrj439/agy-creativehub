import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expandTilde, getDefaultPicRoot, loadSettings, readGeminiWebKernelEnv, resolveGeminiWebEndpoint } from './settings-store.mjs';

const execFileAsync = promisify(execFile);

export const KERNEL_REPO = 'zexadev/gemini-web2api-go';
export const KERNEL_FALLBACK_VERSION = 'v4.32.0';
export const LOGIN_URL = 'https://gemini.google.com/app';

export const GEMINI_WEB_MODELS = [
  { id: 'gemini-4-hydrogen', role: 'chat', note: 'Gemini 4 Hydrogen flagship' },
  { id: 'gemini-4-hydrogen-thinking', role: 'chat', note: 'Gemini 4 Hydrogen reasoning' },
  { id: 'gemini-4-neon', role: 'chat', note: 'Gemini 4 Neon (gemini-3.1-pro alias in v4.31+)' },
  { id: 'gemini-4-neon-thinking', role: 'chat', note: 'Gemini 4 Neon reasoning' },
  { id: 'gemini-3.1-pro', role: 'chat', note: 'Mapped to gemini-4-neon in v4.31+' },
  { id: 'gemini-4-carbon', role: 'chat', note: 'Gemini 4 Carbon (4 Argon)' },
  { id: 'gemini-image', role: 'image', note: 'Nano Banana / multimodal img2img + 2K upscale' },
  { id: 'gemini-video', role: 'video', note: 'Veo async video (/v1/videos + /extend)' },
  { id: 'gemini-music', role: 'music', note: 'Lyria music generation' },
  { id: 'gemini-canvas', role: 'canvas', note: 'Gemini Canvas interactive/code artifact generation' },
];

export const KEEPALIVE_WATCH = [
  '__Secure-1PSID',
  '__Secure-1PSIDTS',
  '__Secure-1PSIDRTS',
  '__Secure-3PSIDTS',
  '__Secure-1PSIDCC',
  'SIDCC',
  'OSID',
];

export function rotationFingerprint(cookiesOrHeader) {
  if (Array.isArray(cookiesOrHeader)) {
    const hit = cookiesOrHeader.find((c) => c && c.name === '__Secure-1PSIDTS');
    return hit ? String(hit.value || '') : '';
  }
  const str = String(cookiesOrHeader || '');
  const m = str.match(/(?:^|;\s*)__Secure-1PSIDTS=([^;]+)/);
  return m ? m[1] : '';
}

const activeKeepAliveTimers = new Map();
const persistentKeepAliveBrowsers = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getSettingsOrLoad(customSettings) {
  return customSettings || loadSettings();
}

function isPidAlive(pid) {
  const num = Number(pid || 0);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpFile = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpFile, filePath);
}

function getLoginStateFile(ep) {
  return path.join(ep.stateDir, 'agy-login-state.json');
}

function getKeepAliveStateFile(ep) {
  return path.join(ep.stateDir, 'agy-keepalive-state.json');
}

export function readLoginState(customSettings = null) {
  const ep = resolveGeminiWebEndpoint(customSettings);
  const st = readJsonSafe(getLoginStateFile(ep), null) || { phase: 'idle' };
  if (st.phase === 'waiting_login' && st.pid && !isPidAlive(st.pid)) {
    const cleaned = {
      phase: 'idle',
      pid: null,
      port: null,
      message: 'Login browser window is no longer running.',
      updatedAt: new Date().toISOString(),
    };
    try {
      writeJsonSafe(getLoginStateFile(ep), cleaned);
    } catch {}
    return cleaned;
  }
  return st;
}

function writeLoginState(ep, patch) {
  const next = {
    ...(readJsonSafe(getLoginStateFile(ep), {}) || {}),
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  writeJsonSafe(getLoginStateFile(ep), next);
  return next;
}

export function readKeepAliveState(customSettings = null) {
  const ep = resolveGeminiWebEndpoint(customSettings);
  return (
    readJsonSafe(getKeepAliveStateFile(ep), null) || {
      running: false,
      managedBy: 'none',
      pushes: 0,
      lastTickAt: null,
      lastRotateAt: null,
      lastStatus: 'idle',
      lastError: null,
    }
  );
}

function writeKeepAliveState(ep, patch) {
  const prev = readJsonSafe(getKeepAliveStateFile(ep), {}) || {};
  const next = {
    ...prev,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  writeJsonSafe(getKeepAliveStateFile(ep), next);
  return next;
}

export function normalizeProxyUrl(raw) {
  const val = String(raw || '').trim();
  if (!val || /^(none|direct|off)$/i.test(val)) return '';
  if (/[\s\r\n\0]/.test(val)) return '';
  let candidate = val;
  if (!/^[a-z0-9+.-]+:\/\//i.test(candidate)) {
    if (candidate.includes('=')) {
      const parts = candidate.split(';').map((x) => x.trim()).filter(Boolean);
      const map = {};
      for (const p of parts) {
        const idx = p.indexOf('=');
        if (idx > 0) map[p.slice(0, idx).toLowerCase()] = p.slice(idx + 1).trim();
      }
      if (map.https) candidate = `http://${map.https}`;
      else if (map.http) candidate = `http://${map.http}`;
      else if (map.socks) candidate = `socks5://${map.socks}`;
      else return '';
    } else {
      candidate = `http://${candidate}`;
    }
  }
  try {
    const parsed = new URL(candidate);
    if (!['http:', 'https:', 'socks4:', 'socks5:', 'socks5h:'].includes(parsed.protocol)) {
      return '';
    }
    if (!parsed.hostname) return '';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export async function resolveProxyUrl(customSettings = null) {
  const s = getSettingsOrLoad(customSettings);
  const explicitRaw = String(s.geminiMedia?.proxyUrl || '').trim();
  if (explicitRaw) {
    if (/^(none|direct|off)$/i.test(explicitRaw)) return '';
    const norm = normalizeProxyUrl(explicitRaw);
    if (norm) return norm;
  }

  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync(
        'reg.exe',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
        { encoding: 'utf8', windowsHide: true, timeout: 2500 },
      );
      const enableMatch = /^\s*ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/im.exec(stdout);
      const enabled = enableMatch ? parseInt(enableMatch[1], 16) !== 0 : false;
      if (enabled) {
        const srvMatch = /^\s*ProxyServer\s+REG_SZ\s+(.+?)\s*$/im.exec(stdout);
        const norm = normalizeProxyUrl(srvMatch?.[1] || '');
        if (norm) return norm;
      }
    } catch {}
  }

  for (const key of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) {
    const norm = normalizeProxyUrl(process.env[key]);
    if (norm) return norm;
  }
  return '';
}

function findCurlExe() {
  if (process.platform === 'win32') {
    const sysCurl = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe');
    if (fs.existsSync(sysCurl)) return sysCurl;
    return 'curl.exe';
  }
  return 'curl';
}

export async function curlFetchText(url, { proxyUrl = '', headers = {}, timeoutSec = 20 } = {}) {
  const safeProxy = normalizeProxyUrl(proxyUrl);
  const args = [
    '-sSL',
    '--connect-timeout',
    '10',
    '--max-time',
    String(Math.max(5, Number(timeoutSec) || 20)),
    '-w',
    '\n__HTTP_CODE__:%{http_code}',
  ];
  if (safeProxy) args.push('-x', safeProxy);
  for (const [k, v] of Object.entries(headers || {})) {
    if (!k || v == null || /[\r\n]/.test(String(k)) || /[\r\n]/.test(String(v))) continue;
    args.push('-H', `${k}: ${v}`);
  }
  args.push(String(url));

  try {
    const { stdout } = await execFileAsync(findCurlExe(), args, {
      encoding: 'utf8',
      maxBuffer: 12 * 1024 * 1024,
      windowsHide: true,
      timeout: (Math.max(5, Number(timeoutSec) || 20) + 5) * 1000,
    });
    const m = /\r?\n__HTTP_CODE__:(\d+)\s*$/.exec(stdout);
    const statusCode = m ? Number(m[1]) : 0;
    const body = m ? stdout.slice(0, m.index) : stdout;
    return {
      ok: statusCode >= 200 && statusCode < 300,
      statusCode,
      body,
      error: statusCode >= 200 && statusCode < 300 ? null : `HTTP ${statusCode}`,
    };
  } catch (err) {
    if (!safeProxy && err?.code === 'ENOENT') {
      try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout((timeoutSec || 20) * 1000) });
        const body = await res.text();
        return { ok: res.ok, statusCode: res.status, body, error: res.ok ? null : `HTTP ${res.status}` };
      } catch (fetchErr) {
        return { ok: false, statusCode: 0, body: '', error: fetchErr.message };
      }
    }
    return { ok: false, statusCode: 0, body: '', error: err?.message || 'curl failed' };
  }
}

export async function curlDownloadFile(url, destPath, { proxyUrl = '', timeoutSec = 180 } = {}) {
  const safeProxy = normalizeProxyUrl(proxyUrl);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const args = [
    '-sSL',
    '-f',
    '--connect-timeout',
    '15',
    '--max-time',
    String(Math.max(15, Number(timeoutSec) || 180)),
  ];
  if (safeProxy) args.push('-x', safeProxy);
  args.push('-o', destPath, String(url));

  await execFileAsync(findCurlExe(), args, {
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    timeout: (Math.max(15, Number(timeoutSec) || 180) + 10) * 1000,
  });
  if (!fs.existsSync(destPath) || fs.statSync(destPath).size === 0) {
    throw new Error(`Downloaded file is missing or empty: ${destPath}`);
  }
  return destPath;
}

export function compareSemver(a, b) {
  const norm = (s) =>
    String(s || '0.0.0')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const pa = norm(a);
  const pb = norm(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export async function checkKernelLatestVersion(customSettings = null) {
  const proxyUrl = await resolveProxyUrl(customSettings);

  const atomRes = await curlFetchText(`https://github.com/${KERNEL_REPO}/releases.atom`, {
    proxyUrl,
    headers: { 'User-Agent': 'Antigravity-Suite/1.1' },
    timeoutSec: 15,
  });
  if (atomRes.ok && atomRes.body) {
    const tagMatch =
      /releases\/tag\/(v?\d+\.\d+\.\d+[^"'<\s]*)/.exec(atomRes.body) ||
      /RepositoryRelease\/\d+\/(v?\d+\.\d+\.\d+[^<\s]*)/.exec(atomRes.body);
    if (tagMatch?.[1]) {
      const tag = tagMatch[1].startsWith('v') ? tagMatch[1] : `v${tagMatch[1]}`;
      return { ok: true, tag, latestVersion: tag, source: 'github_atom', proxyUsed: Boolean(proxyUrl) };
    }
  }

  const apiRes = await curlFetchText(`https://api.github.com/repos/${KERNEL_REPO}/releases/latest`, {
    proxyUrl,
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Antigravity-Suite/1.1',
    },
    timeoutSec: 15,
  });
  if (apiRes.ok && apiRes.body) {
    try {
      const data = JSON.parse(apiRes.body);
      if (data?.tag_name) {
        return {
          ok: true,
          tag: data.tag_name,
          latestVersion: data.tag_name,
          assets: Array.isArray(data.assets)
            ? data.assets.map((a) => ({ name: a.name, url: a.browser_download_url, size: a.size }))
            : [],
          source: 'github_api',
          proxyUsed: Boolean(proxyUrl),
        };
      }
    } catch {}
  }

  return {
    ok: false,
    tag: KERNEL_FALLBACK_VERSION,
    latestVersion: KERNEL_FALLBACK_VERSION,
    source: 'fallback',
    proxyUsed: Boolean(proxyUrl),
    warning: atomRes.error || apiRes.error || 'GitHub release lookup failed; using fallback version',
  };
}

async function resolveWindowsAssetUrl(tag, proxyUrl) {
  const apiRes = await curlFetchText(`https://api.github.com/repos/${KERNEL_REPO}/releases/tags/${encodeURIComponent(tag)}`, {
    proxyUrl,
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Antigravity-Suite/1.1' },
    timeoutSec: 15,
  });
  if (apiRes.ok && apiRes.body) {
    try {
      const rel = JSON.parse(apiRes.body);
      const assets = Array.isArray(rel?.assets) ? rel.assets : [];
      const winAsset =
        assets.find((a) => /windows.*(amd64|x86_64|x64).*\.(zip|exe)$/i.test(String(a.name || ''))) ||
        assets.find((a) => /win.*\.(zip|exe)$/i.test(String(a.name || '')));
      if (winAsset?.browser_download_url) {
        return { url: winAsset.browser_download_url, name: winAsset.name };
      }
    } catch {}
  }

  const expandedRes = await curlFetchText(
    `https://github.com/${KERNEL_REPO}/releases/expanded_assets/${encodeURIComponent(tag)}`,
    { proxyUrl, headers: { 'User-Agent': 'Antigravity-Suite/1.1' }, timeoutSec: 15 },
  );
  if (expandedRes.ok && expandedRes.body) {
    const hrefRe = /href="(\/[^"]*\/releases\/download\/[^"]+)"/gi;
    let match;
    while ((match = hrefRe.exec(expandedRes.body)) !== null) {
      const relHref = match[1];
      if (/windows.*(amd64|x86_64|x64).*\.(zip|exe)$/i.test(relHref)) {
        return { url: `https://github.com${relHref}`, name: path.posix.basename(relHref) };
      }
    }
  }

  const fallbackName = `gemini-web2api-go_${tag.replace(/^v/i, '')}_windows_amd64.zip`;
  return {
    url: `https://github.com/${KERNEL_REPO}/releases/download/${encodeURIComponent(tag)}/${fallbackName}`,
    name: fallbackName,
  };
}

function findLargestExe(dirPath) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  let best = null;
  for (const ent of entries) {
    const full = path.join(dirPath, ent.name);
    if (ent.isDirectory()) {
      const nested = findLargestExe(full);
      if (nested && (!best || nested.size > best.size)) best = nested;
    } else if (ent.isFile() && /\.exe$/i.test(ent.name)) {
      const st = fs.statSync(full);
      const priority = /gemini-web2api-go\.exe$/i.test(ent.name) ? 10 : 0;
      const score = st.size + priority * 1e9;
      if (!best || score > best.score) best = { path: full, size: st.size, score };
    }
  }
  return best;
}

export async function probeKernelHealth(baseUrl, timeoutMs = 2500) {
  const cleanBase = String(baseUrl || 'http://127.0.0.1:8083').replace(/\/+$/, '');
  const started = Date.now();
  try {
    const res = await fetch(`${cleanBase}/`, { signal: AbortSignal.timeout(timeoutMs) });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return {
      reachable: true,
      ok: res.ok && json?.status === 'ok',
      statusCode: res.status,
      version: json?.version ? `v${String(json.version).replace(/^v/i, '')}` : null,
      models: Array.isArray(json?.models) ? json.models : [],
      latencyMs: Date.now() - started,
      error: res.ok ? null : `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      reachable: false,
      ok: false,
      statusCode: 0,
      version: null,
      models: [],
      latencyMs: Date.now() - started,
      error: err?.name === 'TimeoutError' || err?.name === 'AbortError' ? `timeout (${timeoutMs}ms)` : err.message,
    };
  }
}

export function ensureKernelEnvFile(ep) {
  const existing = readGeminiWebKernelEnv(ep.kernelEnvPath);
  let created = !fs.existsSync(ep.kernelEnvPath);
  const merged = { ...existing };
  if (!merged.PORT) {
    merged.PORT = String(ep.port || 8083);
    created = true;
  }
  if (!merged.API_KEY) {
    merged.API_KEY = crypto.randomBytes(24).toString('hex');
    created = true;
  }
  if (!merged.ADMIN_TOKEN) {
    merged.ADMIN_TOKEN = crypto.randomBytes(24).toString('hex');
    created = true;
  }
  if (!fs.existsSync(ep.kernelEnvPath) || created) {
    fs.mkdirSync(path.dirname(ep.kernelEnvPath), { recursive: true });
    const lines = Object.entries(merged).map(([k, v]) => `${k}=${v}`);
    fs.writeFileSync(ep.kernelEnvPath, lines.join('\n') + '\n', { encoding: 'utf8', mode: 0o600 });
  }
  return {
    envPath: ep.kernelEnvPath,
    port: Number(merged.PORT) || ep.port || 8083,
    hasApiKey: Boolean(merged.API_KEY),
    hasAdminToken: Boolean(merged.ADMIN_TOKEN),
    created,
  };
}

async function stopKernelOnPort(port) {
  if (process.platform !== 'win32') return { stopped: 0 };
  const numPort = Number(port) || 8083;
  try {
    const psCmd = [
      `$conns = Get-NetTCPConnection -LocalPort ${numPort} -State Listen -ErrorAction SilentlyContinue;`,
      `$pids = $conns | Select-Object -ExpandProperty OwningProcess -Unique;`,
      `$killed = @();`,
      `foreach ($p in $pids) {`,
      `  $proc = Get-Process -Id $p -ErrorAction SilentlyContinue;`,
      `  if ($proc -and $proc.ProcessName -like 'gemini-web2api-go*') {`,
      `    Stop-Process -Id $p -Force -ErrorAction SilentlyContinue;`,
      `    $killed += $p;`,
      `  }`,
      `}`,
      `ConvertTo-Json @($killed) -Compress`,
    ].join(' ');
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psCmd], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 6000,
    });
    const parsed = JSON.parse(String(stdout || '[]').trim() || '[]');
    const arr = Array.isArray(parsed) ? parsed : [parsed].filter(Boolean);
    return { stopped: arr.length, pids: arr };
  } catch {
    return { stopped: 0, pids: [] };
  }
}

export async function startKernel(customSettings = null, { waitMs = 12000 } = {}) {
  const s = getSettingsOrLoad(customSettings);
  let ep = resolveGeminiWebEndpoint(s);
  const existing = await probeKernelHealth(ep.baseUrl, 2000);
  if (existing.reachable) {
    return {
      ok: true,
      action: 'adopted',
      online: true,
      baseUrl: ep.baseUrl,
      port: ep.port,
      version: existing.version,
      modelsCount: existing.models.length,
    };
  }
  if (!fs.existsSync(ep.binPath)) {
    return {
      ok: false,
      needsInstall: true,
      online: false,
      binPath: ep.binPath,
      error: `Kernel binary not found at ${ep.binPath}. Run install_kernel first.`,
    };
  }

  ensureKernelEnvFile(ep);
  ep = resolveGeminiWebEndpoint(s);
  const proxyUrl = await resolveProxyUrl(s);
  const logFile = path.join(ep.stateDir, 'kernel.log');
  fs.mkdirSync(ep.stateDir, { recursive: true });
  const logFd = fs.openSync(logFile, 'a');

  const childEnv = {
    ...process.env,
    PORT: String(ep.port),
    API_KEY: ep.apiKey,
    ADMIN_TOKEN: ep.adminToken,
    DB_PATH: ep.dbPath,
    ENV_FILE: ep.kernelEnvPath,
    GIN_MODE: 'release',
    NO_PROXY: '127.0.0.1,localhost',
    ...(proxyUrl ? { HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl } : {}),
  };

  const spawnArgs = [
    '--port', String(ep.port),
    '--db', ep.dbPath,
    ...(ep.adminToken ? ['--admin-token', ep.adminToken] : []),
    ...(ep.apiKey ? ['--api-key', ep.apiKey] : []),
    ...(proxyUrl ? ['--proxy', proxyUrl] : []),
  ];

  let spawnedPid = null;
  try {
    const child = spawn(ep.binPath, spawnArgs, {
      cwd: ep.stateDir,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', logFd, logFd],
      env: childEnv,
    });
    spawnedPid = child.pid || null;
    child.unref();
  } finally {
    try {
      fs.closeSync(logFd);
    } catch {}
  }

  const deadline = Date.now() + Math.max(3000, waitMs);
  while (Date.now() < deadline) {
    await sleep(350);
    const probe = await probeKernelHealth(ep.baseUrl, 1500);
    if (probe.reachable) {
      return {
        ok: true,
        action: 'started',
        pid: spawnedPid,
        online: true,
        baseUrl: ep.baseUrl,
        port: ep.port,
        version: probe.version,
        modelsCount: probe.models.length,
      };
    }
  }

  return {
    ok: false,
    action: 'started_timeout',
    pid: spawnedPid,
    online: false,
    baseUrl: ep.baseUrl,
    logFile,
    error: `Kernel did not become reachable at ${ep.baseUrl} within ${waitMs}ms`,
  };
}

export async function restartKernel(customSettings = null) {
  const s = getSettingsOrLoad(customSettings);
  const ep = resolveGeminiWebEndpoint(s);
  const stopped = await stopKernelOnPort(ep.port);
  if (stopped.stopped > 0) await sleep(600);
  const started = await startKernel(s);
  return { ...started, restarted: true, stoppedPids: stopped.pids || [] };
}

export async function installOrUpdateKernel(customSettings = null, { version = '', force = false } = {}) {
  const s = getSettingsOrLoad(customSettings);
  const ep = resolveGeminiWebEndpoint(s);
  const proxyUrl = await resolveProxyUrl(s);
  const releaseInfo = version
    ? { tag: version.startsWith('v') ? version : `v${version}`, source: 'explicit' }
    : await checkKernelLatestVersion(s);
  const targetTag = releaseInfo.tag || KERNEL_FALLBACK_VERSION;

  const running = await probeKernelHealth(ep.baseUrl, 1500);
  if (!force && fs.existsSync(ep.binPath) && running.reachable && running.version) {
    if (compareSemver(running.version, targetTag) >= 0) {
      return {
        ok: true,
        action: 'up_to_date',
        currentVersion: running.version,
        latestVersion: targetTag,
        binPath: ep.binPath,
      };
    }
  }

  const asset = await resolveWindowsAssetUrl(targetTag, proxyUrl);
  const binDir = path.dirname(ep.binPath);
  const stagingDir = path.join(binDir, `.staging-${Date.now()}`);
  fs.mkdirSync(stagingDir, { recursive: true });

  try {
    const dlPath = path.join(stagingDir, asset.name);
    await curlDownloadFile(asset.url, dlPath, { proxyUrl, timeoutSec: 240 });

    let candidateExe = dlPath;
    if (/\.zip$/i.test(asset.name)) {
      const extractDir = path.join(stagingDir, 'extracted');
      fs.mkdirSync(extractDir, { recursive: true });
      try {
        await execFileAsync('tar.exe', ['-xf', dlPath, '-C', extractDir], {
          windowsHide: true,
          timeout: 60000,
        });
      } catch {
        await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${dlPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`],
          { windowsHide: true, timeout: 60000 },
        );
      }
      const found = findLargestExe(extractDir);
      if (!found) {
        throw new Error(`No .exe binary found inside downloaded archive ${asset.name}`);
      }
      candidateExe = found.path;
    }

    const st = fs.statSync(candidateExe);
    if (st.size < 1024 * 1024) {
      throw new Error(`Downloaded binary appears too small (${st.size} bytes): ${candidateExe}`);
    }

    const wasOnline = running.reachable;
    if (wasOnline) {
      await stopKernelOnPort(ep.port);
      await sleep(700);
    }

    fs.mkdirSync(binDir, { recursive: true });
    try {
      fs.copyFileSync(candidateExe, ep.binPath);
    } catch (copyErr) {
      if (copyErr?.code === 'EBUSY' || copyErr?.code === 'EPERM') {
        throw new Error(
          `Target binary ${ep.binPath} is locked by another process (${copyErr.code}). Close the external process holding it and retry.`,
        );
      }
      throw copyErr;
    }

    const startRes = wasOnline ? await startKernel(s) : null;
    return {
      ok: true,
      action: 'installed',
      version: targetTag,
      source: releaseInfo.source || 'github',
      binPath: ep.binPath,
      bytes: st.size,
      restarted: Boolean(startRes?.ok),
      online: Boolean(startRes?.online),
    };
  } finally {
    try {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    } catch {}
  }
}

export async function ensureKernelReady(customSettings = null) {
  const s = getSettingsOrLoad(customSettings);
  let ep = resolveGeminiWebEndpoint(s);
  let probe = await probeKernelHealth(ep.baseUrl, 2000);
  if (!probe.reachable) {
    if (s.geminiMedia?.autoStartKernel !== false && fs.existsSync(ep.binPath)) {
      const started = await startKernel(s);
      if (!started.ok) {
        throw new Error(started.error || `Failed to start gemini-web kernel at ${ep.baseUrl}`);
      }
      ep = resolveGeminiWebEndpoint(s);
      probe = await probeKernelHealth(ep.baseUrl, 2000);
    } else {
      throw new Error(
        `gemini-web kernel at ${ep.baseUrl} is offline${fs.existsSync(ep.binPath) ? ' (autoStartKernel=false)' : ' (binary missing; run gemini_web_control install_kernel)'}.`,
      );
    }
  }
  if (!ep.apiKey) {
    throw new Error(`Missing API_KEY in ${ep.kernelEnvPath}.`);
  }
  return { ready: true, ep, probe };
}

export async function kernelAdminRequest(ep, apiPath, { method = 'GET', body = undefined, timeoutMs = 15000 } = {}) {
  if (!ep?.adminToken) {
    return { ok: false, status: 401, data: null, error: `Missing ADMIN_TOKEN in ${ep?.kernelEnvPath || 'kernel.env'}` };
  }
  const cleanBase = String(ep.baseUrl || 'http://127.0.0.1:8083').replace(/\/+$/, '');
  const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  try {
    const res = await fetch(`${cleanBase}${cleanPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${ep.adminToken}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text.slice(0, 500) };
    }
    return {
      ok: res.ok,
      status: res.status,
      data,
      error: res.ok ? null : data?.error?.message || data?.error || `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err?.name === 'TimeoutError' || err?.name === 'AbortError' ? `timeout (${timeoutMs}ms)` : err.message,
    };
  }
}

function sanitizeCookieItem(item) {
  if (!item || typeof item !== 'object') return null;
  return {
    id: item.id,
    label: item.label || '',
    status: item.status || '',
    health: item.health ?? null,
    fail_count: item.fail_count ?? 0,
    has_1psidts: Boolean(item.has_1psidts),
    has_osid: Boolean(item.has_osid),
    sapisid_tail: item.sapisid_tail || '',
    proxy_id: item.proxy_id ?? null,
    proxy_name: item.proxy_name || '',
    authuser: item.authuser ?? 0,
    last_ok_at: item.last_ok_at || null,
  };
}

export async function getCookiesList(ep) {
  const res = await kernelAdminRequest(ep, '/admin/api/cookies');
  if (!res.ok) {
    return { ok: false, status: res.status, total: 0, enabled: 0, items: [], error: res.error };
  }
  const rawItems = Array.isArray(res.data?.items) ? res.data.items : Array.isArray(res.data) ? res.data : [];
  const items = rawItems.map(sanitizeCookieItem).filter(Boolean);
  const enabled = res.data?.enabled ?? items.filter((c) => c.status === 'active' || c.status === 'enabled' || c.status === 'ok').length;
  return {
    ok: true,
    total: res.data?.total ?? items.length,
    enabled,
    items,
  };
}

export async function checkCookie(ep, id) {
  const res = await kernelAdminRequest(ep, `/admin/api/cookies/${encodeURIComponent(String(id))}/check`, {
    method: 'POST',
  });
  return { ok: res.ok, status: res.status, data: res.data, error: res.error };
}

export async function deleteCookie(ep, id) {
  const res = await kernelAdminRequest(ep, `/admin/api/cookies/${encodeURIComponent(String(id))}`, {
    method: 'DELETE',
  });
  return { ok: res.ok, status: res.status, error: res.error };
}

export async function addOrUpdateCookie(ep, { label = 'antigravity-browser', cookie, note = '', authuser = 0 } = {}) {
  const before = await getCookiesList(ep);
  const sapisidMatch = /(?:^|;\s*)SAPISID=([^;]+)/.exec(String(cookie || ''));
  const incomingTail = sapisidMatch?.[1]?.slice(-6) || '';

  const createRes = await kernelAdminRequest(ep, '/admin/api/cookies', {
    method: 'POST',
    body: { label, cookie, note, authuser },
  });
  if (!createRes.ok) {
    return { ok: false, status: createRes.status, error: createRes.error };
  }
  const newId = createRes.data?.id ?? createRes.data?.item?.id ?? null;

  let removedDuplicates = 0;
  if (newId !== null && before.ok && Array.isArray(before.items)) {
    for (const oldItem of before.items) {
      if (String(oldItem.id) === String(newId)) continue;
      const sameLabel = label && oldItem.label === label;
      const sameAccount = incomingTail && oldItem.sapisid_tail && oldItem.sapisid_tail === incomingTail;
      if (sameLabel || sameAccount) {
        const delRes = await deleteCookie(ep, oldItem.id);
        if (delRes.ok) removedDuplicates++;
      }
    }
  }

  const checkRes = newId !== null ? await checkCookie(ep, newId) : null;
  return {
    ok: true,
    id: newId,
    removedDuplicates,
    check: checkRes,
  };
}

export async function getVideoQuota(ep, hours = 8) {
  const h = Math.max(1, Math.min(72, Number(hours) || 8));
  const res = await kernelAdminRequest(ep, `/admin/api/video-quota?hours=${h}`);
  if (!res.ok) {
    return { ok: false, status: res.status, accounts: [], error: res.error };
  }
  return { ok: true, ...(res.data || {}) };
}

export async function getKernelConfig(ep) {
  const res = await kernelAdminRequest(ep, '/admin/api/config');
  if (!res.ok) {
    return { ok: false, status: res.status, config: null, error: res.error };
  }
  const cfg = res.data?.config || res.data || {};
  return {
    ok: true,
    config: cfg,
    models: res.data?.models || [],
  };
}

export async function updateKernelConfig(ep, partialConfig = {}) {
  const current = await getKernelConfig(ep);
  if (!current.ok || !current.config) {
    return { ok: false, error: current.error || 'Failed to read current RuntimeConfig before PUT' };
  }
  const merged = { ...current.config };
  for (const [k, v] of Object.entries(partialConfig || {})) {
    if (v !== undefined) merged[k] = v;
  }
  const putRes = await kernelAdminRequest(ep, '/admin/api/config', {
    method: 'PUT',
    body: merged,
  });
  return {
    ok: putRes.ok,
    status: putRes.status,
    config: putRes.data?.config || merged,
    error: putRes.error,
  };
}

export async function testKernelChat(ep, { prompt = 'hi', proxyId = '' } = {}) {
  const qs = new URLSearchParams({ prompt: String(prompt || 'hi') });
  if (proxyId) qs.set('proxy_id', String(proxyId));
  const res = await kernelAdminRequest(ep, `/admin/api/test?${qs.toString()}`, { timeoutMs: 45000 });
  return { ok: res.ok, status: res.status, ...(res.data || {}), error: res.error };
}

export function findBrowserExecutable(preferredPath = '') {
  const candidates = [];
  if (preferredPath) {
    const resolved = path.resolve(expandTilde(preferredPath));
    candidates.push({ path: resolved, kind: /edge/i.test(resolved) ? 'edge' : /brave/i.test(resolved) ? 'brave' : 'chrome' });
  }
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

  candidates.push(
    { path: path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), kind: 'edge' },
    { path: path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), kind: 'edge' },
    { path: path.join(localApp, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), kind: 'edge' },
    { path: path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'), kind: 'chrome' },
    { path: path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'), kind: 'chrome' },
    { path: path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'), kind: 'chrome' },
    { path: path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'), kind: 'brave' },
  );

  for (const c of candidates) {
    try {
      if (c.path && fs.existsSync(c.path)) return c;
    } catch {}
  }
  return null;
}

async function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function getDebugWsEndpoint(port) {
  try {
    const verRes = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
    if (verRes.ok) {
      const ver = await verRes.json();
      if (ver?.webSocketDebuggerUrl) {
        return { active: true, port: Number(port), wsUrl: ver.webSocketDebuggerUrl, browser: ver.Browser || '' };
      }
    }
  } catch {}
  try {
    const listRes = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) });
    if (listRes.ok) {
      const list = await listRes.json();
      const first = Array.isArray(list) ? list.find((t) => t?.webSocketDebuggerUrl) : null;
      if (first?.webSocketDebuggerUrl) {
        return { active: true, port: Number(port), wsUrl: first.webSocketDebuggerUrl, browser: '' };
      }
    }
  } catch {}
  return { active: false, port: Number(port), wsUrl: '', browser: '' };
}

export async function readDevToolsPort(profileDir) {
  const portFile = path.join(profileDir, 'DevToolsActivePort');
  try {
    if (!fs.existsSync(portFile)) return { active: false, port: 0, wsUrl: '' };
    const lines = fs.readFileSync(portFile, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const port = Number(lines[0] || 0);
    if (!Number.isInteger(port) || port <= 0) return { active: false, port: 0, wsUrl: '' };
    const info = await getDebugWsEndpoint(port);
    if (info.active) return info;
    if (lines[1]) {
      return { active: false, port, wsUrl: `ws://127.0.0.1:${port}${lines[1]}` };
    }
  } catch {}
  return { active: false, port: 0, wsUrl: '' };
}

async function listBrowserProfileProcesses(profileDir) {
  if (process.platform !== 'win32') return [];
  const normDir = path.resolve(profileDir).toLowerCase().replace(/\\/g, '/');
  try {
    const psCmd = [
      `Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe' OR Name='brave.exe'"`,
      `| Select-Object ProcessId, Name, CommandLine`,
      `| ConvertTo-Json -Compress`,
    ].join(' ');
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psCmd], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    });
    const raw = JSON.parse(String(stdout || '[]').trim() || '[]');
    const arr = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return arr
      .filter((p) => {
        const cmd = String(p.CommandLine || '').toLowerCase().replace(/\\/g, '/');
        return cmd && cmd.includes(normDir);
      })
      .map((p) => ({
        pid: Number(p.ProcessId),
        name: String(p.Name || ''),
        headless: /--headless/i.test(String(p.CommandLine || '')),
      }));
  } catch {
    return [];
  }
}

async function killHeadlessProfileProcesses(profileDir) {
  const procs = await listBrowserProfileProcesses(profileDir);
  const killed = [];
  for (const p of procs) {
    if (!p.headless) continue;
    try {
      process.kill(p.pid);
      killed.push(p.pid);
    } catch {}
  }
  if (killed.length > 0) await sleep(600);
  return killed;
}

export async function cdpCall(wsUrl, method, params = {}, timeoutMs = 8000) {
  if (typeof WebSocket !== 'function') {
    throw new Error('Global WebSocket is unavailable in this Node runtime');
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const ws = new WebSocket(wsUrl);
    const reqId = Math.floor(Math.random() * 100000) + 1;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        ws.close();
      } catch {}
      reject(new Error(`CDP call timed out: ${method}`));
    }, timeoutMs);

    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {}
      fn(val);
    };

    ws.addEventListener('open', () => {
      try {
        ws.send(JSON.stringify({ id: reqId, method, params }));
      } catch (err) {
        finish(reject, err);
      }
    });

    ws.addEventListener('message', (evt) => {
      try {
        const msg = JSON.parse(String(evt.data || '{}'));
        if (msg.id !== reqId) return;
        if (msg.error) {
          finish(reject, new Error(`CDP error (${method}): ${msg.error.message || JSON.stringify(msg.error)}`));
        } else {
          finish(resolve, msg.result || {});
        }
      } catch {}
    });

    ws.addEventListener('error', (err) => {
      finish(reject, new Error(`CDP socket error: ${err?.message || 'connection failed'}`));
    });
  });
}

function buildGoogleCookieBundle(rawCookies) {
  const domainRank = (dom) => {
    const d = String(dom || '').toLowerCase();
    if (d === 'gemini.google.com') return 4;
    if (d === '.google.com') return 3;
    if (d === 'google.com') return 2;
    return 1;
  };
  const chosen = new Map();
  for (const c of rawCookies || []) {
    const dom = String(c.domain || c.host_key || '').toLowerCase();
    if (!/(^|\.)google\.com$/.test(dom)) continue;
    const name = String(c.name || '').trim();
    const val = String(c.value || '').trim();
    if (!name || !val) continue;
    const prev = chosen.get(name);
    if (!prev || domainRank(dom) > prev.rank || (domainRank(dom) === prev.rank && val.length > prev.value.length)) {
      chosen.set(name, { name, value: val, domain: dom, rank: domainRank(dom) });
    }
  }

  const pairs = [];
  for (const entry of chosen.values()) {
    pairs.push(`${entry.name}=${entry.value}`);
  }
  const cookieHeader = pairs.join('; ');
  const hasSid = chosen.has('SID') || chosen.has('__Secure-1PSID') || chosen.has('__Secure-3PSID');
  const hasSapisid = chosen.has('SAPISID') || chosen.has('__Secure-3PAPISID');
  const has1psid = chosen.has('__Secure-1PSID');
  const has1psidts = chosen.has('__Secure-1PSIDTS');
  const hasOsid = chosen.has('OSID') || chosen.has('__Secure-OSID');
  const sapisidVal = chosen.get('SAPISID')?.value || chosen.get('__Secure-3PAPISID')?.value || '';
  const missing = [];
  if (!hasSid) missing.push('SID/__Secure-1PSID');
  if (!hasSapisid) missing.push('SAPISID');

  const keySlice = ['SID', '__Secure-1PSID', '__Secure-1PSIDTS', 'OSID', 'SAPISID']
    .map((k) => `${k}=${chosen.get(k)?.value || ''}`)
    .join('|');
  const digestHash = cookieHeader ? crypto.createHash('sha256').update(keySlice).digest('hex').slice(0, 16) : '';

  return {
    cookieHeader,
    cookieCount: chosen.size,
    hasSid,
    hasSapisid,
    has1psid,
    has1psidts,
    hasOsid,
    sapisidTail: sapisidVal ? sapisidVal.slice(-6) : '',
    digestHash,
    missing,
  };
}

export async function cdpGetCookies(port) {
  const endpoint = await getDebugWsEndpoint(port);
  if (!endpoint.active || !endpoint.wsUrl) {
    throw new Error(`No active CDP endpoint on 127.0.0.1:${port}`);
  }
  let res;
  try {
    res = await cdpCall(endpoint.wsUrl, 'Storage.getCookies', {});
  } catch {
    res = await cdpCall(endpoint.wsUrl, 'Network.getAllCookies', {});
  }
  const cookies = Array.isArray(res?.cookies) ? res.cookies : [];
  return {
    ...buildGoogleCookieBundle(cookies),
    wsUrl: endpoint.wsUrl,
    port: Number(port),
  };
}

export async function openLoginBrowser(customSettings = null, { cleanMode } = {}) {
  const s = getSettingsOrLoad(customSettings);
  const ep = resolveGeminiWebEndpoint(s);
  const browser = findBrowserExecutable(s.geminiMedia?.browserPath || '');
  if (!browser) {
    return {
      ok: false,
      phase: 'failed',
      error: 'No Edge/Chrome/Brave executable found. Set settings.geminiMedia.browserPath manually.',
    };
  }

  fs.mkdirSync(ep.profileDir, { recursive: true });
  await stopKeepAliveDaemon(s).catch(() => {});
  await killHeadlessProfileProcesses(ep.profileDir);

  const remaining = await listBrowserProfileProcesses(ep.profileDir);
  if (remaining.length === 0) {
    for (const lockName of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
      try {
        fs.rmSync(path.join(ep.profileDir, lockName), { force: true });
      } catch {}
    }
  } else {
    const dt = await readDevToolsPort(ep.profileDir);
    if (dt.active) {
      const st = writeLoginState(ep, {
        phase: 'waiting_login',
        pid: remaining[0].pid,
        port: dt.port,
        cleanMode: false,
        browserPath: browser.path,
        kind: browser.kind,
        message: 'Browser window is already open on browser-profile. Complete login and confirm.',
      });
      return { ok: true, reused: true, ...st };
    }
  }

  const useCleanMode = cleanMode === true || (cleanMode === undefined && Boolean(s.geminiMedia?.cleanEdgeLogin));
  const port = useCleanMode ? null : await findFreePort();
  const proxyUrl = await resolveProxyUrl(s);
  const args = [
    `--user-data-dir=${ep.profileDir}`,
    ...(port ? [`--remote-debugging-port=${port}`] : []),
    '--no-first-run',
    '--no-default-browser-check',
    '--new-window',
  ];
  if (proxyUrl && /^https?:/i.test(proxyUrl)) {
    args.push(`--proxy-server=${proxyUrl}`);
  }
  args.push(LOGIN_URL);

  const child = spawn(browser.path, args, {
    detached: true,
    windowsHide: false,
    stdio: 'ignore',
  });
  child.unref();

  if (useCleanMode) {
    const state = writeLoginState(ep, {
      phase: 'waiting_login',
      pid: child.pid || null,
      port: null,
      cleanMode: true,
      browserPath: browser.path,
      kind: browser.kind,
      message: '已启动无调试参数洁净窗口（防 Google 风控）。请登录 Google 并打开 gemini.google.com 后【关闭该浏览器窗口】，再点击“确认提取 Cookie”完成第二阶段读取。',
    });
    return { ok: true, cleanMode: true, ...state };
  }

  let ready = false;
  const deadline = Date.now() + 9000;
  while (Date.now() < deadline) {
    await sleep(300);
    const epInfo = await getDebugWsEndpoint(port);
    if (epInfo.active) {
      ready = true;
      break;
    }
  }

  const state = writeLoginState(ep, {
    phase: ready ? 'waiting_login' : 'failed',
    pid: child.pid || null,
    port: ready ? port : null,
    cleanMode: false,
    browserPath: browser.path,
    kind: browser.kind,
    message: ready
      ? '请在弹出的浏览器中登录 Google 并打开 gemini.google.com，完成后点击“确认提取 Cookie”。'
      : '浏览器已启动，但远程调试端口未就绪。如已打开现有浏览器窗口请先关闭后重试。',
  });

  return { ok: ready, ...state };
}

export async function confirmLoginBrowser(customSettings = null, { label = 'antigravity-browser', closeWindow = true } = {}) {
  const s = getSettingsOrLoad(customSettings);
  const ep = resolveGeminiWebEndpoint(s);
  const state = readLoginState(s);
  let debugPort = Number(state?.port || 0);
  if (!debugPort) {
    const dt = await readDevToolsPort(ep.profileDir);
    if (dt.active) debugPort = dt.port;
  }

  let bundle;
  if (debugPort) {
    try {
      bundle = await cdpGetCookies(debugPort);
    } catch (err) {
      return { ok: false, phase: state?.phase || 'waiting_login', error: err.message };
    }
  } else {
    const runningProcs = await listBrowserProfileProcesses(ep.profileDir);
    if (runningProcs.length > 0) {
      return {
        ok: false,
        phase: 'waiting_login',
        error: '检测到洁净登录浏览器仍在运行。请先完成 Google 登录并【关闭该浏览器窗口】，再点击确认以启动第二阶段无头 Cookie 提取。',
      };
    }
    if (!fs.existsSync(ep.profileDir)) {
      return { ok: false, phase: 'idle', error: 'No active login browser CDP port or profile found. Call login_open first.' };
    }
    const browser = findBrowserExecutable(s.geminiMedia?.browserPath || '');
    if (!browser) {
      return { ok: false, phase: 'failed', error: 'No Chromium browser found for stage-2 headless cookie extraction.' };
    }
    const tempPort = await findFreePort();
    const proxyUrl = await resolveProxyUrl(s);
    const args = [
      '--headless=new',
      '--disable-gpu',
      `--user-data-dir=${ep.profileDir}`,
      `--remote-debugging-port=${tempPort}`,
      '--no-first-run',
      '--no-default-browser-check',
      ...(proxyUrl && /^https?:/i.test(proxyUrl) ? [`--proxy-server=${proxyUrl}`] : []),
      LOGIN_URL,
    ];
    const stage2 = spawn(browser.path, args, { detached: false, windowsHide: true, stdio: 'ignore' });
    try {
      let epInfo = { active: false, wsUrl: '' };
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        await sleep(300);
        epInfo = await getDebugWsEndpoint(tempPort);
        if (epInfo.active) break;
      }
      if (!epInfo.active) {
        throw new Error('Stage-2 headless browser CDP did not become ready');
      }
      await sleep(1500);
      bundle = await cdpGetCookies(tempPort);
      try {
        await cdpCall(bundle.wsUrl, 'Browser.close', {}, 2500);
      } catch {}
    } catch (err) {
      return { ok: false, phase: state?.phase || 'waiting_login', error: err.message };
    } finally {
      try {
        stage2.kill();
      } catch {}
    }
  }

  if (bundle.missing.length > 0) {
    return {
      ok: false,
      phase: 'waiting_login',
      missing: bundle.missing,
      has_osid: bundle.hasOsid,
      has_1psidts: bundle.has1psidts,
      error: `尚未检测到完整登录 Cookie（缺少 ${bundle.missing.join(', ')}）。请确认在浏览器中已完成 Google 登录并进入 gemini.google.com。`,
    };
  }

  await ensureKernelReady(s);
  const refreshedEp = resolveGeminiWebEndpoint(s);
  const pushRes = await addOrUpdateCookie(refreshedEp, {
    label,
    cookie: bundle.cookieHeader,
    note: 'antigravity clean-browser CDP login',
  });

  if (closeWindow && debugPort) {
    try {
      await cdpCall(bundle.wsUrl, 'Browser.close', {}, 3000);
      await sleep(500);
    } catch {}
    if (state?.pid && isPidAlive(state.pid)) {
      try {
        process.kill(state.pid);
      } catch {}
    }
  }

  let dbscDaemon = null;
  if (pushRes.ok && closeWindow && s.geminiMedia?.keepAliveEnabled !== false && s.geminiMedia?.keepAliveDaemonAutoStart !== false) {
    await sleep(350);
    dbscDaemon = await startKeepAliveDaemon(s).catch((e) => ({ ok: false, error: e.message }));
  }

  writeLoginState(ep, {
    phase: pushRes.ok ? 'succeeded' : 'failed',
    pid: closeWindow ? null : state?.pid || null,
    port: closeWindow ? null : debugPort,
    cookieId: pushRes.id ?? null,
    has_osid: bundle.hasOsid,
    has_1psidts: bundle.has1psidts,
    sapisid_tail: bundle.sapisidTail,
    message: pushRes.ok
      ? bundle.hasOsid
        ? '已成功提取 Google & Gemini Cookie（含 OSID）并同步到内核。'
        : 'Cookie 已导入内核，但未检测到 OSID（建议在浏览器进入 gemini.google.com/app 后再确认提取一次）。'
      : pushRes.error || '导入内核失败',
  });

  return {
    ok: pushRes.ok,
    phase: pushRes.ok ? 'succeeded' : 'failed',
    cookieId: pushRes.id ?? null,
    cookieCount: bundle.cookieCount,
    has_osid: bundle.hasOsid,
    has_1psidts: bundle.has1psidts,
    sapisid_tail: bundle.sapisidTail,
    osidWarning: bundle.hasOsid ? null : 'OSID missing; navigate directly to https://gemini.google.com/app and confirm again if kernel requests fail.',
    dbscDaemon,
    check: pushRes.check,
    error: pushRes.error || null,
  };
}

export async function cancelLoginBrowser(customSettings = null) {
  const s = getSettingsOrLoad(customSettings);
  const ep = resolveGeminiWebEndpoint(s);
  const state = readLoginState(s);
  if (state?.port) {
    const endpoint = await getDebugWsEndpoint(state.port);
    if (endpoint.active && endpoint.wsUrl) {
      try {
        await cdpCall(endpoint.wsUrl, 'Browser.close', {}, 2500);
        await sleep(400);
      } catch {}
    }
  }
  if (state?.pid && isPidAlive(state.pid)) {
    try {
      process.kill(state.pid);
    } catch {}
  }
  const cleared = writeLoginState(ep, {
    phase: 'idle',
    pid: null,
    port: null,
    message: '已取消登录流程。',
  });
  return { ok: true, ...cleared };
}

async function dpapiUnprotectBase64(b64Key) {
  if (process.platform !== 'win32') return null;
  const psScript = [
    '$ErrorActionPreference = "Stop";',
    'Add-Type -AssemblyName System.Security;',
    `$enc = [Convert]::FromBase64String('${String(b64Key).replace(/[^A-Za-z0-9+/=]/g, '')}');`,
    'if ($enc.Length -le 5) { throw "invalid key" }',
    '$raw = $enc[5..($enc.Length - 1)];',
    '$dec = [System.Security.Cryptography.ProtectedData]::Unprotect($raw, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);',
    '[Convert]::ToBase64String($dec)',
  ].join(' ');
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psCmdEscape(psScript)], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 6000,
  });
  const out = String(stdout || '').trim();
  return out ? Buffer.from(out, 'base64') : null;
}

function psCmdEscape(script) {
  return script;
}

function decryptChromiumCookieValue(encBuf, masterKey) {
  if (!Buffer.isBuffer(encBuf) || encBuf.length < 15) return { value: '', version: 'empty' };
  const prefix = encBuf.subarray(0, 3).toString('ascii');
  if (prefix === 'v20') return { value: '', version: 'v20' };
  if ((prefix === 'v10' || prefix === 'v11') && Buffer.isBuffer(masterKey)) {
    const nonce = encBuf.subarray(3, 15);
    const body = encBuf.subarray(15);
    if (body.length < 16) return { value: '', version: prefix };
    const tag = body.subarray(body.length - 16);
    const cipher = body.subarray(0, body.length - 16);
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey, nonce);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(cipher), decipher.final()]);
      // Chromium >=130 prefixes encrypted cookie plaintext with 32-byte SHA-256 host hash
      const asUtf8 = plain.length > 32 && plain.subarray(0, 32).some((b) => b < 0x20 || b > 0x7e)
        ? plain.subarray(32).toString('utf8')
        : plain.toString('utf8');
      return { value: asUtf8, version: prefix };
    } catch {
      return { value: '', version: `${prefix}_decrypt_failed` };
    }
  }
  return { value: '', version: 'unknown' };
}

export async function importFromSystemBrowser(customSettings = null, { browser = 'auto', label = 'system-browser' } = {}) {
  const s = getSettingsOrLoad(customSettings);
  const ep = resolveGeminiWebEndpoint(s);

  // 1. Check active CDP on browser-profile or common remote debug ports (9222)
  const dt = await readDevToolsPort(ep.profileDir);
  for (const port of [dt.active ? dt.port : 0, 9222].filter((p) => p > 0)) {
    try {
      const bundle = await cdpGetCookies(port);
      if (bundle.missing.length === 0) {
        await ensureKernelReady(s);
        const pushRes = await addOrUpdateCookie(resolveGeminiWebEndpoint(s), {
          label,
          cookie: bundle.cookieHeader,
          note: `imported via CDP :${port}`,
        });
        return {
          ok: pushRes.ok,
          source: `cdp:${port}`,
          cookieId: pushRes.id ?? null,
          has_osid: bundle.hasOsid,
          has_1psidts: bundle.has1psidts,
          sapisid_tail: bundle.sapisidTail,
          check: pushRes.check,
          error: pushRes.error || null,
        };
      }
    } catch {}
  }

  // 2. Try reading local Chrome / Edge SQLite cookies (v10 DPAPI)
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const roots = [
    { name: 'edge', userData: path.join(localApp, 'Microsoft', 'Edge', 'User Data') },
    { name: 'chrome', userData: path.join(localApp, 'Google', 'Chrome', 'User Data') },
  ].filter((r) => browser === 'auto' || r.name === browser);

  let sqliteMod = null;
  try {
    sqliteMod = await import('node:sqlite');
  } catch {}

  let sawV20 = false;
  if (sqliteMod?.DatabaseSync) {
    for (const r of roots) {
      const localStatePath = path.join(r.userData, 'Local State');
      const cookieCandidates = [
        path.join(r.userData, 'Default', 'Network', 'Cookies'),
        path.join(r.userData, 'Default', 'Cookies'),
      ];
      const cookieDb = cookieCandidates.find((p) => fs.existsSync(p));
      if (!fs.existsSync(localStatePath) || !cookieDb) continue;

      let masterKey = null;
      try {
        const ls = JSON.parse(fs.readFileSync(localStatePath, 'utf8'));
        const b64 = ls?.os_crypt?.encrypted_key;
        if (b64) masterKey = await dpapiUnprotectBase64(b64);
      } catch {}

      const tempCopy = path.join(os.tmpdir(), `agy-cookie-import-${process.pid}-${Date.now()}.db`);
      try {
        fs.copyFileSync(cookieDb, tempCopy);
        const db = new sqliteMod.DatabaseSync(tempCopy, { readOnly: true });
        try {
          const rows = db
            .prepare("SELECT host_key, name, value, encrypted_value FROM cookies WHERE host_key LIKE '%google.com'")
            .all();
          const decoded = [];
          for (const row of rows) {
            let val = String(row.value || '').trim();
            if (!val && row.encrypted_value) {
              const dec = decryptChromiumCookieValue(Buffer.from(row.encrypted_value), masterKey);
              if (dec.version === 'v20') sawV20 = true;
              val = dec.value;
            }
            if (val) decoded.push({ domain: row.host_key, name: row.name, value: val });
          }
          const bundle = buildGoogleCookieBundle(decoded);
          if (bundle.missing.length === 0) {
            await ensureKernelReady(s);
            const pushRes = await addOrUpdateCookie(resolveGeminiWebEndpoint(s), {
              label: `${label}-${r.name}`,
              cookie: bundle.cookieHeader,
              note: `imported from ${r.name} profile`,
            });
            return {
              ok: pushRes.ok,
              source: `${r.name}_sqlite`,
              cookieId: pushRes.id ?? null,
              has_osid: bundle.hasOsid,
              has_1psidts: bundle.has1psidts,
              sapisid_tail: bundle.sapisidTail,
              check: pushRes.check,
              error: pushRes.error || null,
            };
          }
        } finally {
          db.close();
        }
      } catch {
      } finally {
        try {
          fs.rmSync(tempCopy, { force: true });
        } catch {}
      }
    }
  }

  return {
    ok: false,
    v20Blocked: sawV20,
    error: sawV20
      ? '系统浏览器启用了 Chromium App-Bound Encryption (v20) 硬件绑定加密，无法离线解密。请点击「打开登录窗口」通过干净浏览器免粘贴一键登录。'
      : '未能从系统浏览器读取完整 Google 登录 Cookie。请点击「打开登录窗口」完成免粘贴一键登录。',
  };
}

export async function getKeepAliveDaemonStatus(customSettings = null) {
  const s = getSettingsOrLoad(customSettings);
  const ep = resolveGeminiWebEndpoint(s);
  const owned = persistentKeepAliveBrowsers.get(ep.profileDir);
  if (owned && isPidAlive(owned.pid)) {
    const epInfo = await getDebugWsEndpoint(owned.port).catch(() => ({ active: false }));
    if (epInfo.active) {
      return {
        ok: true,
        active: true,
        managedBy: 'antigravity_dbsc_daemon',
        pid: owned.pid,
        port: owned.port,
        wsUrl: epInfo.wsUrl || owned.wsUrl,
        startedAt: owned.startedAt,
        keepAliveState: readKeepAliveState(s),
      };
    }
  } else if (owned && !isPidAlive(owned.pid)) {
    persistentKeepAliveBrowsers.delete(ep.profileDir);
  }
  const dt = await readDevToolsPort(ep.profileDir);
  return {
    ok: true,
    active: Boolean(dt.active),
    managedBy: dt.active ? 'external_dsh' : 'none',
    pid: null,
    port: dt.active ? dt.port : null,
    wsUrl: dt.active ? dt.wsUrl || null : null,
    startedAt: null,
    keepAliveState: readKeepAliveState(s),
  };
}

export async function startKeepAliveDaemon(customSettings = null) {
  const s = getSettingsOrLoad(customSettings);
  const ep = resolveGeminiWebEndpoint(s);
  const loginSt = readLoginState(s);
  if (loginSt.phase === 'waiting_login') {
    return { ok: false, skipped: true, reason: 'waiting_login', error: 'Login browser window is open; complete login first.' };
  }
  const existing = await getKeepAliveDaemonStatus(s);
  if (existing.active) {
    startKeepAliveLoop(s);
    return { ok: true, alreadyRunning: true, ...existing };
  }
  if (!fs.existsSync(ep.profileDir)) {
    return { ok: false, reason: 'no_profile', error: 'Browser profile directory missing; log in first.' };
  }
  const runningProcs = await listBrowserProfileProcesses(ep.profileDir);
  if (runningProcs.length > 0) {
    return { ok: false, reason: 'profile_in_use', error: 'Browser profile already in use by another process.' };
  }
  const browser = findBrowserExecutable(s.geminiMedia?.browserPath || '');
  if (!browser) {
    return { ok: false, error: 'No Edge/Chrome/Brave executable found for DBSC keepalive daemon.' };
  }
  const port = await findFreePort();
  const proxyUrl = await resolveProxyUrl(s);
  const args = [
    '--headless=new',
    '--disable-gpu',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${ep.profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
  ];
  if (proxyUrl && /^https?:/i.test(proxyUrl)) args.push(`--proxy-server=${proxyUrl}`);
  args.push(LOGIN_URL);

  const child = spawn(browser.path, args, {
    detached: false,
    windowsHide: true,
    stdio: 'ignore',
  });
  let epInfo = { active: false, wsUrl: '' };
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    await sleep(350);
    epInfo = await getDebugWsEndpoint(port);
    if (epInfo.active) break;
  }
  if (!epInfo.active) {
    try { child.kill(); } catch {}
    return { ok: false, error: 'Persistent DBSC keepalive browser CDP did not become ready.' };
  }

  const startedAt = new Date().toISOString();
  persistentKeepAliveBrowsers.set(ep.profileDir, {
    child,
    pid: child.pid || null,
    port,
    wsUrl: epInfo.wsUrl,
    startedAt,
    profileDir: ep.profileDir,
  });
  child.on('exit', () => {
    const cur = persistentKeepAliveBrowsers.get(ep.profileDir);
    if (cur && cur.pid === child.pid) {
      persistentKeepAliveBrowsers.delete(ep.profileDir);
      writeKeepAliveState(ep, { running: false, daemonPid: null, daemonPort: null, lastStatus: 'daemon_exited' });
    }
  });

  await sleep(1800);
  const prevKa = readKeepAliveState(s);
  let pushed = false;
  let bundle = { missing: [], hasOsid: false, has1psidts: false, digestHash: '', cookieHeader: '' };
  try {
    bundle = await cdpGetCookies(port);
    const kernelProbe = await probeKernelHealth(ep.baseUrl, 1500);
    if (kernelProbe.reachable && bundle.missing.length === 0) {
      const list = await getCookiesList(ep);
      const needsPush = !list.ok || list.enabled === 0 || (prevKa.lastDigestHash && prevKa.lastDigestHash !== bundle.digestHash);
      if (needsPush) {
        const res = await addOrUpdateCookie(ep, {
          label: 'antigravity-keepalive',
          cookie: bundle.cookieHeader,
          note: 'persistent DBSC daemon start sync',
        });
        pushed = Boolean(res.ok);
      }
    }
  } catch {}

  const fp = rotationFingerprint(bundle.cookieHeader);
  const nextKa = writeKeepAliveState(ep, {
    running: true,
    managedBy: 'antigravity_dbsc_daemon',
    daemonPid: child.pid || null,
    daemonPort: port,
    activePort: port,
    startedAt,
    lastTickAt: new Date().toISOString(),
    lastRotateAt: pushed ? new Date().toISOString() : prevKa.lastRotateAt || null,
    lastFingerprint: fp ? fp.slice(0, 12) : prevKa.lastFingerprint || '',
    pushes: (prevKa.pushes || 0) + (pushed ? 1 : 0),
    lastDigestHash: bundle.digestHash || prevKa.lastDigestHash || '',
    lastStatus: 'dbsc_active',
    lastError: null,
  });
  startKeepAliveLoop(s);
  return {
    ok: true,
    active: true,
    pushed,
    pid: child.pid || null,
    port,
    has_osid: bundle.hasOsid,
    has_1psidts: bundle.has1psidts,
    ...nextKa,
  };
}

export async function stopKeepAliveDaemon(customSettings = null) {
  const s = getSettingsOrLoad(customSettings);
  const ep = resolveGeminiWebEndpoint(s);
  stopKeepAliveLoop(ep.stateDir);
  const entry = persistentKeepAliveBrowsers.get(ep.profileDir);
  if (entry) {
    persistentKeepAliveBrowsers.delete(ep.profileDir);
    if (entry.wsUrl) {
      try {
        await cdpCall(entry.wsUrl, 'Browser.close', {}, 2500);
        await sleep(300);
      } catch {}
    }
    if (entry.pid && isPidAlive(entry.pid)) {
      try { process.kill(entry.pid); } catch {}
    }
  }
  await killHeadlessProfileProcesses(ep.profileDir).catch(() => {});
  const nextKa = writeKeepAliveState(ep, {
    running: false,
    daemonPid: null,
    daemonPort: null,
    activePort: null,
    lastStatus: 'stopped',
  });
  return { ok: true, active: false, ...nextKa };
}

export async function runKeepAliveTick(customSettings = null) {
  const s = getSettingsOrLoad(customSettings);
  const ep = resolveGeminiWebEndpoint(s);
  const loginSt = readLoginState(s);
  if (loginSt.phase === 'waiting_login') {
    return { ok: true, skipped: true, reason: 'waiting_login' };
  }

  const prevKa = readKeepAliveState(s);
  const dt = await readDevToolsPort(ep.profileDir);
  if (dt.active) {
    const owned = persistentKeepAliveBrowsers.get(ep.profileDir);
    const managerTag = owned && isPidAlive(owned.pid) ? 'antigravity_dbsc_daemon' : 'external_dsh';
    try {
      const bundle = await cdpGetCookies(dt.port);
      const fp = rotationFingerprint(bundle.cookieHeader);
      const fpHead = fp ? fp.slice(0, 12) : '';
      const kernelProbe = await probeKernelHealth(ep.baseUrl, 1500);
      let pushed = false;
      if (kernelProbe.reachable && bundle.missing.length === 0) {
        const list = await getCookiesList(ep);
        const fpRotated = Boolean(fpHead && prevKa.lastFingerprint && prevKa.lastFingerprint !== fpHead);
        const needsPush =
          !list.ok ||
          list.enabled === 0 ||
          fpRotated ||
          (prevKa.lastDigestHash && prevKa.lastDigestHash !== bundle.digestHash) ||
          list.items.some((i) => i.fail_count > 0 || !i.has_osid);
        if (needsPush) {
          const res = await addOrUpdateCookie(ep, {
            label: 'antigravity-keepalive',
            cookie: bundle.cookieHeader,
            note: `keepalive refresh (${managerTag})`,
          });
          pushed = Boolean(res.ok);
        }
      }
      const nextKa = writeKeepAliveState(ep, {
        running: true,
        managedBy: managerTag,
        daemonPid: owned?.pid || prevKa.daemonPid || null,
        daemonPort: owned?.port || prevKa.daemonPort || null,
        activePort: dt.port,
        lastTickAt: new Date().toISOString(),
        lastRotateAt: pushed ? new Date().toISOString() : prevKa.lastRotateAt || null,
        lastFingerprint: fpHead || prevKa.lastFingerprint || '',
        pushes: (prevKa.pushes || 0) + (pushed ? 1 : 0),
        lastDigestHash: bundle.digestHash || prevKa.lastDigestHash || '',
        lastStatus: bundle.missing.length === 0 ? (managerTag === 'antigravity_dbsc_daemon' ? 'dbsc_active' : 'ok') : 'cookies_incomplete',
        lastError: null,
      });
      return { ok: true, pushed, has_osid: bundle.hasOsid, has_1psidts: bundle.has1psidts, ...nextKa };
    } catch (err) {
      const nextKa = writeKeepAliveState(ep, {
        running: false,
        managedBy: managerTag,
        lastTickAt: new Date().toISOString(),
        lastStatus: 'error',
        lastError: err.message,
      });
      return { ok: false, error: err.message, ...nextKa };
    }
  }

  const runningProcs = await listBrowserProfileProcesses(ep.profileDir);
  if (runningProcs.length > 0) {
    return { ok: true, skipped: true, reason: 'profile_in_use' };
  }
  if (!fs.existsSync(ep.profileDir)) {
    const nextKa = writeKeepAliveState(ep, {
      running: false,
      managedBy: 'none',
      lastTickAt: new Date().toISOString(),
      lastStatus: 'no_profile',
      lastError: null,
    });
    return { ok: true, skipped: true, reason: 'no_profile', ...nextKa };
  }

  const browser = findBrowserExecutable(s.geminiMedia?.browserPath || '');
  if (!browser) {
    return { ok: false, error: 'No Chromium browser found for standalone headless keepalive' };
  }

  const port = await findFreePort();
  const proxyUrl = await resolveProxyUrl(s);
  const args = [
    '--headless=new',
    '--disable-gpu',
    `--user-data-dir=${ep.profileDir}`,
    `--remote-debugging-port=${port}`,
    '--no-first-run',
    '--no-default-browser-check',
  ];
  if (proxyUrl && /^https?:/i.test(proxyUrl)) args.push(`--proxy-server=${proxyUrl}`);
  args.push(LOGIN_URL);

  const child = spawn(browser.path, args, {
    detached: false,
    windowsHide: true,
    stdio: 'ignore',
  });

  try {
    let epInfo = { active: false, wsUrl: '' };
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      await sleep(350);
      epInfo = await getDebugWsEndpoint(port);
      if (epInfo.active) break;
    }
    if (!epInfo.active) {
      throw new Error('Standalone headless keepalive browser CDP did not become ready');
    }
    await sleep(2500);
    const bundle = await cdpGetCookies(port);
    let pushed = false;
    if (bundle.missing.length === 0) {
      const kernelProbe = await probeKernelHealth(ep.baseUrl, 1500);
      if (kernelProbe.reachable && (!prevKa.lastDigestHash || prevKa.lastDigestHash !== bundle.digestHash)) {
        const res = await addOrUpdateCookie(ep, {
          label: 'antigravity-keepalive',
          cookie: bundle.cookieHeader,
          note: 'standalone headless keepalive',
        });
        pushed = Boolean(res.ok);
      }
    }
    try {
      await cdpCall(bundle.wsUrl, 'Browser.close', {}, 2500);
    } catch {}

    const nextKa = writeKeepAliveState(ep, {
      running: false,
      managedBy: 'antigravity_headless',
      lastTickAt: new Date().toISOString(),
      lastRotateAt: pushed ? new Date().toISOString() : prevKa.lastRotateAt || null,
      pushes: (prevKa.pushes || 0) + (pushed ? 1 : 0),
      lastDigestHash: bundle.digestHash || prevKa.lastDigestHash || '',
      lastStatus: bundle.missing.length === 0 ? 'ok' : 'cookies_incomplete',
      lastError: null,
    });
    return { ok: true, pushed, has_osid: bundle.hasOsid, has_1psidts: bundle.has1psidts, ...nextKa };
  } catch (err) {
    const nextKa = writeKeepAliveState(ep, {
      running: false,
      managedBy: 'antigravity_headless',
      lastTickAt: new Date().toISOString(),
      lastStatus: 'error',
      lastError: err.message,
    });
    return { ok: false, error: err.message, ...nextKa };
  } finally {
    try {
      child.kill();
    } catch {}
  }
}

export function startKeepAliveLoop(customSettings = null) {
  const s = getSettingsOrLoad(customSettings);
  const ep = resolveGeminiWebEndpoint(s);
  stopKeepAliveLoop(ep.stateDir);
  if (s.geminiMedia?.keepAliveEnabled === false) return { started: false, reason: 'disabled' };
  const minutes = Math.max(0.25, Number(s.geminiMedia?.keepAliveIntervalMinutes) || 20);
  const intervalMs = Math.max(15000, Math.round(minutes * 60 * 1000));
  const handle = setInterval(() => {
    runKeepAliveTick().catch(() => {});
  }, intervalMs);
  handle.unref?.();
  activeKeepAliveTimers.set(ep.stateDir, handle);
  return { started: true, intervalMinutes: minutes };
}

export function stopKeepAliveLoop(stateDir = '') {
  if (stateDir) {
    const h = activeKeepAliveTimers.get(stateDir);
    if (h) {
      clearInterval(h);
      activeKeepAliveTimers.delete(stateDir);
    }
    return;
  }
  for (const h of activeKeepAliveTimers.values()) clearInterval(h);
  activeKeepAliveTimers.clear();
}

export async function getGeminiWebStatus(
  customSettings = null,
  { includeUpdateCheck = false, includeVideoQuota = true } = {},
) {
  const s = getSettingsOrLoad(customSettings);
  const ep = resolveGeminiWebEndpoint(s);
  const [proxyUrl, kernel, devTools] = await Promise.all([
    resolveProxyUrl(s),
    probeKernelHealth(ep.baseUrl, 2200),
    readDevToolsPort(ep.profileDir),
  ]);

  let cookies = { ok: false, total: 0, enabled: 0, items: [] };
  let config = null;
  let videoQuota = null;

  if (kernel.reachable && ep.adminToken) {
    const tasks = [getCookiesList(ep), getKernelConfig(ep)];
    if (includeVideoQuota) tasks.push(getVideoQuota(ep, 8));
    const [cookieRes, cfgRes, vqRes] = await Promise.all(tasks);
    cookies = cookieRes;
    config = cfgRes?.ok ? cfgRes.config : null;
    videoQuota = vqRes || null;
  }

  let updateCheck = null;
  if (includeUpdateCheck) {
    updateCheck = await checkKernelLatestVersion(s);
    if (kernel.version && updateCheck.latestVersion) {
      updateCheck.updateAvailable = compareSemver(updateCheck.latestVersion, kernel.version) > 0;
    }
  }

  const loginState = readLoginState(s);
  const keepAliveState = readKeepAliveState(s);
  const hasOsid = cookies.items.some((c) => c.has_osid);
  const has1psidts = cookies.items.some((c) => c.has_1psidts);

  return {
    ok: kernel.reachable,
    endpoint: {
      baseUrl: ep.baseUrl,
      port: ep.port,
      binPath: ep.binPath,
      binExists: fs.existsSync(ep.binPath),
      kernelEnvPath: ep.kernelEnvPath,
      profileDir: ep.profileDir,
      hasApiKey: Boolean(ep.apiKey),
      hasAdminToken: Boolean(ep.adminToken),
    },
    proxyUrl: proxyUrl || null,
    kernel,
    cookies: {
      ...cookies,
      hasOsid,
      has1psidts,
    },
    config,
    videoQuota,
    devTools: { active: devTools.active, port: devTools.port || null },
    loginState,
    keepAliveState,
    modelsCatalog: GEMINI_WEB_MODELS,
    ...(updateCheck ? { updateCheck } : {}),
  };
}

export function normalizeBaseMime(rawMime) {
  return String(rawMime || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

export function detectMediaMagic(buf, declaredMime = '') {
  const base = normalizeBaseMime(declaredMime);
  if (Buffer.isBuffer(buf) && buf.length >= 12) {
    if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return { mimeType: 'audio/mpeg', ext: '.mp3' };
    if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return { mimeType: 'audio/mpeg', ext: '.mp3' };
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WAVE') {
      return { mimeType: 'audio/wav', ext: '.wav' };
    }
    if (buf.subarray(0, 4).toString('ascii') === 'OggS') return { mimeType: 'audio/ogg', ext: '.ogg' };
    if (buf.subarray(0, 4).toString('ascii') === 'fLaC') return { mimeType: 'audio/flac', ext: '.flac' };
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
      return { mimeType: base === 'audio/webm' ? 'audio/webm' : 'video/webm', ext: '.webm' };
    }
    if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
      if (base.startsWith('audio/')) return { mimeType: base, ext: '.m4a' };
      return { mimeType: base.startsWith('video/') ? base : 'video/mp4', ext: '.mp4' };
    }
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { mimeType: 'image/png', ext: '.png' };
    }
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { mimeType: 'image/jpeg', ext: '.jpg' };
    }
    if (buf.subarray(0, 4).toString('ascii') === 'GIF8') {
      return { mimeType: 'image/gif', ext: '.gif' };
    }
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
      return { mimeType: 'image/webp', ext: '.webp' };
    }
  }
  const extMap = {
    'audio/mpeg': '.mp3',
    'audio/mp3': '.mp3',
    'audio/wav': '.wav',
    'audio/x-wav': '.wav',
    'audio/ogg': '.ogg',
    'audio/flac': '.flac',
    'audio/mp4': '.m4a',
    'audio/aac': '.aac',
    'audio/webm': '.webm',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/gif': '.gif',
    'image/webp': '.webp',
  };
  return {
    mimeType: base || 'application/octet-stream',
    ext: extMap[base] || '',
  };
}

export function alignExtension(destPath, targetExt) {
  if (!targetExt) return destPath;
  const curExt = path.extname(destPath);
  if (curExt.toLowerCase() === targetExt.toLowerCase()) return destPath;
  return curExt ? `${destPath.slice(0, destPath.length - curExt.length)}${targetExt}` : `${destPath}${targetExt}`;
}

export function formatMediaStamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function resolveOutputFilePath(rawOutPath, defaultDir, prefix, defaultExt) {
  const baseDir = path.resolve(expandTilde(defaultDir || path.join(getDefaultPicRoot(), 'gemini')));
  const cleaned = String(rawOutPath || '').trim();
  if (!cleaned) {
    return path.join(baseDir, `${prefix}_${formatMediaStamp()}${defaultExt}`);
  }
  if (!path.isAbsolute(cleaned) && !cleaned.includes('/') && !cleaned.includes('\\')) {
    return path.join(baseDir, cleaned);
  }
  return path.resolve(expandTilde(cleaned));
}

function indexedOutPath(targetPath, index, total) {
  if (total <= 1) return targetPath;
  const parsed = path.parse(targetPath);
  return path.join(parsed.dir, `${parsed.name}-${index + 1}${parsed.ext}`);
}

export async function materializeImageDataUri(imgPathOrUrl) {
  const raw = String(imgPathOrUrl || '').trim();
  if (!raw) throw new Error('Empty image reference');
  if (/^data:image\/[a-zA-Z0-9.+_-]+;base64,/i.test(raw)) return raw;
  if (/^https?:\/\//i.test(raw)) return raw;

  const resolved = path.resolve(expandTilde(raw));
  if (!fs.existsSync(resolved)) {
    throw new Error(`Reference image file not found: ${resolved}`);
  }
  const st = fs.statSync(resolved);
  if (!st.isFile()) throw new Error(`Reference image is not a file: ${resolved}`);
  if (st.size > 20 * 1024 * 1024) {
    throw new Error(`Reference image exceeds 20MB limit (${st.size} bytes): ${resolved}`);
  }
  const buf = fs.readFileSync(resolved);
  const extFallback = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
  }[path.extname(resolved).toLowerCase()] || 'image/png';
  const detected = detectMediaMagic(buf, extFallback);
  const mime = detected.mimeType.startsWith('image/') ? detected.mimeType : extFallback;
  return `data:${mime};base64,${buf.toString('base64')}`;
}

function collectPartTextAndMedia(val, extraUrls) {
  if (typeof val === 'string') return val;
  if (!Array.isArray(val)) return '';
  const chunks = [];
  for (const part of val) {
    if (!part || typeof part !== 'object') continue;
    if (typeof part.text === 'string') chunks.push(part.text);
    const imgUrl = part.image_url?.url || part.url || '';
    if (typeof imgUrl === 'string' && imgUrl) {
      if (imgUrl.startsWith('data:')) chunks.push(`\n${imgUrl}\n`);
      else extraUrls.push(imgUrl);
    }
    if (typeof part.b64_json === 'string' && part.b64_json) {
      chunks.push(`\ndata:image/png;base64,${part.b64_json}\n`);
    }
  }
  return chunks.join('');
}

async function readChatResponsePayload(resp) {
  const ctype = String(resp.headers.get('content-type') || '').toLowerCase();
  const extraUrls = [];

  if (!ctype.includes('text/event-stream') || !resp.body) {
    const raw = await resp.text();
    const data = JSON.parse(raw);
    if (data?.error) {
      throw new Error(`gemini-web error: ${data.error.message || JSON.stringify(data.error)}`);
    }
    const msg = data?.choices?.[0]?.message || {};
    const content = collectPartTextAndMedia(msg.content, extraUrls);
    return {
      content,
      reasoning: String(msg.reasoning_content || ''),
      extraUrls,
    };
  }

  const decoder = new TextDecoder();
  const reader = resp.body.getReader();
  let buffer = '';
  let content = '';
  let reasoning = '';

  const consumeLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let evt;
    try {
      evt = JSON.parse(payload);
    } catch {
      return;
    }
    if (evt?.error) {
      throw new Error(`gemini-web stream error: ${evt.error.message || JSON.stringify(evt.error)}`);
    }
    const choice = evt?.choices?.[0];
    if (!choice) return;
    const delta = choice.delta || {};
    if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content;
    if (delta.content) content += collectPartTextAndMedia(delta.content, extraUrls);
    else if (choice.message?.content) content += collectPartTextAndMedia(choice.message.content, extraUrls);
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let idx = buffer.indexOf('\n');
      while (idx >= 0) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        idx = buffer.indexOf('\n');
        consumeLine(line);
      }
      if (done) {
        if (buffer.trim()) consumeLine(buffer);
        break;
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
  return { content, reasoning, extraUrls };
}

async function callGeminiWebChatCore({ ep, model, messages, timeoutMs = 180000 }) {
  const cleanBase = String(ep.baseUrl || 'http://127.0.0.1:8083').replace(/\/+$/, '');
  const resp = await fetch(`${cleanBase}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${ep.apiKey}`,
    },
    body: JSON.stringify({ model, messages, stream: true }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!resp.ok) {
    const rawErr = await resp.text().catch(() => '');
    throw new Error(`gemini-web HTTP ${resp.status}: ${rawErr.slice(0, 350)}`);
  }

  const { content, reasoning, extraUrls } = await readChatResponsePayload(resp);
  const parsedDataUris = [];
  const dataUriRe = /data:([a-zA-Z0-9.+/-]+(?:;[^;,]+)*);base64,([A-Za-z0-9+/=\r\n]+)/g;
  const cleanContent = content.replace(dataUriRe, (_full, rawMime, b64Raw) => {
    const buf = Buffer.from(String(b64Raw).replace(/[\r\n\s]/g, ''), 'base64');
    const detected = detectMediaMagic(buf, rawMime);
    parsedDataUris.push({
      mimeType: detected.mimeType,
      ext: detected.ext,
      buffer: buf,
      byteLength: buf.length,
    });
    return `[media: ${detected.mimeType}, ${buf.length} bytes]`;
  });

  const absUrls = cleanContent.match(/https?:\/\/[^\s)"'>]+/g) || [];
  const relMedia = (cleanContent.match(/\/media\/[^\s)"'>]+/g) || []).map((rel) => `${cleanBase}${rel}`);
  const urls = Array.from(
    new Set([
      ...extraUrls.map((u) => (u.startsWith('/media/') ? `${cleanBase}${u}` : u)),
      ...absUrls,
      ...relMedia,
    ]),
  );

  return { model, webBaseUrl: cleanBase, reasoning, cleanContent, urls, parsedDataUris };
}

async function fetchMediaBuffersFromUrls(urls, webBaseUrl, apiKey, timeoutMs = 60000) {
  const out = [];
  for (const url of urls || []) {
    try {
      const headers = {};
      if (webBaseUrl && apiKey && url.startsWith(webBaseUrl)) {
        headers.authorization = `Bearer ${apiKey}`;
      }
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) continue;
      const detected = detectMediaMagic(buf, res.headers.get('content-type') || '');
      out.push({ url, buffer: buf, mimeType: detected.mimeType, ext: detected.ext, byteLength: buf.length });
    } catch {}
  }
  return out;
}

export async function generateGeminiImage(
  customSettings = null,
  { prompt, referenceImages = [], aspectRatio = '', outPath = '', outFile = '', upscale = undefined, model = '', timeoutMs = 180000 } = {},
) {
  const s = getSettingsOrLoad(customSettings);
  const { ep } = await ensureKernelReady(s);
  const targetModel = model || s.geminiMedia?.imageModel || 'gemini-image';

  let upscaleApplied = null;
  if (typeof upscale === 'boolean' && ep.adminToken) {
    try {
      const curCfg = await getKernelConfig(ep);
      if (curCfg.ok && curCfg.config && Boolean(curCfg.config.image_upscale) !== upscale) {
        const upd = await updateKernelConfig(ep, { image_upscale: upscale });
        if (upd.ok) upscaleApplied = upscale;
      } else if (curCfg.ok) {
        upscaleApplied = upscale;
      }
    } catch {}
  }

  let finalPrompt = String(prompt || '').trim();
  if (!finalPrompt) throw new Error('prompt is required');
  if (aspectRatio && !finalPrompt.includes(String(aspectRatio))) {
    finalPrompt = `${finalPrompt} (aspect ratio ${aspectRatio})`;
  }

  const refs = Array.isArray(referenceImages) ? referenceImages.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 6) : [];
  let userContent = finalPrompt;
  if (refs.length > 0) {
    const resolvedUris = [];
    for (const r of refs) {
      resolvedUris.push(await materializeImageDataUri(r));
    }
    userContent = [
      { type: 'text', text: finalPrompt },
      ...resolvedUris.map((url) => ({ type: 'image_url', image_url: { url } })),
    ];
  }

  const chatRes = await callGeminiWebChatCore({
    ep,
    model: targetModel,
    messages: [{ role: 'user', content: userContent }],
    timeoutMs: Number(timeoutMs) || 180000,
  });

  let mediaItems = chatRes.parsedDataUris.filter((d) => d.mimeType.startsWith('image/'));
  if (mediaItems.length === 0 && chatRes.parsedDataUris.length > 0) {
    mediaItems = chatRes.parsedDataUris;
  }
  if (mediaItems.length === 0 && chatRes.urls.length > 0) {
    mediaItems = await fetchMediaBuffersFromUrls(chatRes.urls, chatRes.webBaseUrl, ep.apiKey);
  }

  const baseTarget = resolveOutputFilePath(outPath || outFile, s.geminiMedia?.outputDir, 'gemini_img', '.png');
  const savedFiles = [];
  let totalBytes = 0;
  for (let i = 0; i < mediaItems.length; i++) {
    const item = mediaItems[i];
    const dest = alignExtension(indexedOutPath(baseTarget, i, mediaItems.length), item.ext || '.png');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, item.buffer);
    savedFiles.push(dest);
    totalBytes += item.buffer.length;
  }

  return {
    ok: savedFiles.length > 0,
    channel: 'gemini_web',
    model: targetModel,
    savedPath: savedFiles[0] || null,
    savedFiles,
    count: savedFiles.length,
    mimeType: mediaItems[0]?.mimeType || null,
    byteLength: totalBytes,
    upscaleApplied,
    referenceCount: refs.length,
    urls: chatRes.urls,
    reasoning: chatRes.reasoning.slice(0, 1000),
    content: chatRes.cleanContent.slice(0, 2000),
  };
}

export async function generateGeminiVideoAsync(
  customSettings = null,
  {
    prompt,
    aspectRatio = '16:9',
    firstFrame = '',
    extendFromVideoId = '',
    outPath = '',
    outFile = '',
    model = '',
    timeoutMs = 300000,
    pollIntervalMs = 3000,
  } = {},
) {
  const started = Date.now();
  const s = getSettingsOrLoad(customSettings);
  const { ep } = await ensureKernelReady(s);
  const targetModel = model || s.geminiMedia?.videoModel || 'gemini-video';
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) throw new Error('prompt is required');

  const normalizedAspect = String(aspectRatio || '16:9').trim() === '9:16' ? '9:16' : '16:9';
  const size = normalizedAspect === '9:16' ? '720x1280' : '1280x720';
  const parentId = String(extendFromVideoId || '').trim();
  const isExtend = Boolean(parentId);
  const inputRef = firstFrame ? await materializeImageDataUri(firstFrame) : '';
  const targetOut = resolveOutputFilePath(outPath || outFile, s.geminiMedia?.outputDir, 'veo', '.mp4');

  const createUrl = isExtend
    ? `${ep.baseUrl}/v1/videos/${encodeURIComponent(parentId)}/extend`
    : `${ep.baseUrl}/v1/videos`;
  const reqBody = isExtend
    ? { prompt: cleanPrompt, ...(inputRef ? { input_reference: inputRef } : {}) }
    : {
        model: targetModel,
        prompt: cleanPrompt,
        aspect_ratio: normalizedAspect,
        size,
        ...(inputRef ? { input_reference: inputRef } : {}),
      };

  const createRes = await fetch(createUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${ep.apiKey}`,
    },
    body: JSON.stringify(reqBody),
    signal: AbortSignal.timeout(30000),
  });

  if (createRes.status === 429) {
    const errText = await createRes.text().catch(() => '');
    let errJson = null;
    try {
      errJson = JSON.parse(errText);
    } catch {}
    const quota = ep.adminToken ? await getVideoQuota(ep, 8).catch(() => null) : null;
    return {
      ok: false,
      channel: 'gemini_web',
      status: 429,
      errorCode: errJson?.error?.code || 'video_quota_exhausted',
      retryAfter: errJson?.error?.retry_after ?? Number(createRes.headers.get('retry-after') || 0) ?? null,
      quota,
      error: errJson?.error?.message || errText.slice(0, 300) || 'Video generation quota exhausted (HTTP 429)',
    };
  }

  if (createRes.status === 404) {
    if (isExtend) {
      return {
        ok: false,
        channel: 'gemini_web',
        status: 404,
        errorCode: 'extend_not_found',
        error: `POST /v1/videos/${parentId}/extend returned 404 (requires gemini-web2api-go >= v4.29 and temporary_chat=false on parent).`,
      };
    }
    const fallbackPrompt = normalizedAspect === '9:16' ? `${cleanPrompt} (vertical 9:16 portrait video)` : cleanPrompt;
    const chatRes = await callGeminiWebChatCore({
      ep,
      model: targetModel,
      messages: [{ role: 'user', content: fallbackPrompt }],
      timeoutMs: Number(timeoutMs) || 300000,
    });
    let mediaItems = chatRes.parsedDataUris.filter((d) => d.mimeType.startsWith('video/'));
    if (mediaItems.length === 0) mediaItems = chatRes.parsedDataUris;
    if (mediaItems.length === 0 && chatRes.urls.length > 0) {
      mediaItems = await fetchMediaBuffersFromUrls(chatRes.urls, chatRes.webBaseUrl, ep.apiKey);
    }
    let savedPath = null;
    let byteLength = 0;
    if (mediaItems[0]) {
      savedPath = alignExtension(targetOut, mediaItems[0].ext || '.mp4');
      fs.mkdirSync(path.dirname(savedPath), { recursive: true });
      fs.writeFileSync(savedPath, mediaItems[0].buffer);
      byteLength = mediaItems[0].buffer.length;
    }
    return {
      ok: Boolean(savedPath),
      channel: 'gemini_web_chat_fallback',
      mode: 'chat_fallback',
      model: targetModel,
      aspectRatio: normalizedAspect,
      savedPath,
      byteLength,
      mimeType: mediaItems[0]?.mimeType || null,
      urls: chatRes.urls,
      content: chatRes.cleanContent.slice(0, 2000),
      elapsedMs: Date.now() - started,
    };
  }

  if (!createRes.ok) {
    const rawErr = await createRes.text().catch(() => '');
    return {
      ok: false,
      channel: 'gemini_web',
      status: createRes.status,
      error: `POST ${isExtend ? '/v1/videos/{id}/extend' : '/v1/videos'} HTTP ${createRes.status}: ${rawErr.slice(0, 350)}`,
    };
  }

  const created = await createRes.json();
  const videoId = created?.id;
  if (!videoId) {
    return { ok: false, channel: 'gemini_web', error: 'Kernel returned no video job id' };
  }

  const deadline = started + (Number(timeoutMs) || 300000);
  const pollMs = Math.max(100, Number(pollIntervalMs) || 3000);
  let job = created;

  while (!['completed', 'failed', 'cancelled'].includes(String(job?.status || '').toLowerCase())) {
    if (Date.now() >= deadline) {
      return {
        ok: false,
        channel: 'gemini_web',
        videoId,
        status: job?.status || 'timeout',
        error: `Video job ${videoId} timed out after ${timeoutMs}ms`,
      };
    }
    await sleep(pollMs);
    const pollRes = await fetch(`${ep.baseUrl}/v1/videos/${encodeURIComponent(videoId)}`, {
      headers: { authorization: `Bearer ${ep.apiKey}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!pollRes.ok) {
      const txt = await pollRes.text().catch(() => '');
      return { ok: false, channel: 'gemini_web', videoId, status: pollRes.status, error: `Poll HTTP ${pollRes.status}: ${txt.slice(0, 250)}` };
    }
    job = await pollRes.json();
  }

  if (String(job.status || '').toLowerCase() !== 'completed') {
    return {
      ok: false,
      channel: 'gemini_web',
      videoId,
      status: job.status,
      account: job.account || null,
      error: job.error?.message || job.error || `Video generation ended with status=${job.status}`,
    };
  }

  const dlRes = await fetch(`${ep.baseUrl}/v1/videos/${encodeURIComponent(videoId)}/content`, {
    headers: { authorization: `Bearer ${ep.apiKey}` },
    signal: AbortSignal.timeout(120000),
  });
  if (!dlRes.ok) {
    const txt = await dlRes.text().catch(() => '');
    return { ok: false, channel: 'gemini_web', videoId, status: dlRes.status, error: `Download HTTP ${dlRes.status}: ${txt.slice(0, 250)}` };
  }

  const buf = Buffer.from(await dlRes.arrayBuffer());
  const detected = detectMediaMagic(buf, dlRes.headers.get('content-type') || 'video/mp4');
  const finalPath = alignExtension(targetOut, detected.ext || '.mp4');
  fs.mkdirSync(path.dirname(finalPath), { recursive: true });
  fs.writeFileSync(finalPath, buf);

  return {
    ok: true,
    channel: 'gemini_web',
    mode: isExtend ? 'extend' : 'create',
    model: targetModel,
    videoId,
    remixedFromVideoId: job.remixed_from_video_id || (isExtend ? parentId : null),
    status: 'completed',
    account: job.account || null,
    durationSeconds: job.seconds ?? null,
    size: job.size || size,
    aspectRatio: normalizedAspect,
    savedPath: finalPath,
    mimeType: detected.mimeType || 'video/mp4',
    byteLength: buf.length,
    elapsedMs: Date.now() - started,
  };
}

export async function generateGeminiMusic(
  customSettings = null,
  { prompt, lyrics = '', instrumental = false, outPath = '', outFile = '', model = '', timeoutMs = 180000 } = {},
) {
  const s = getSettingsOrLoad(customSettings);
  const { ep } = await ensureKernelReady(s);
  const targetModel = model || s.geminiMedia?.musicModel || 'gemini-music';
  let finalPrompt = String(prompt || '').trim();
  if (!finalPrompt) throw new Error('prompt is required');
  if (instrumental) finalPrompt += '\n[Instrumental only, no vocals]';
  if (String(lyrics || '').trim()) finalPrompt += `\n\nLyrics:\n${String(lyrics).trim()}`;

  const chatRes = await callGeminiWebChatCore({
    ep,
    model: targetModel,
    messages: [{ role: 'user', content: finalPrompt }],
    timeoutMs: Number(timeoutMs) || 180000,
  });

  let mediaItems = chatRes.parsedDataUris.filter((d) => d.mimeType.startsWith('audio/'));
  if (mediaItems.length === 0) mediaItems = chatRes.parsedDataUris;
  if (mediaItems.length === 0 && chatRes.urls.length > 0) {
    mediaItems = await fetchMediaBuffersFromUrls(chatRes.urls, chatRes.webBaseUrl, ep.apiKey);
  }

  const targetOut = resolveOutputFilePath(outPath || outFile, s.geminiMedia?.outputDir, 'lyria', '.mp3');
  let savedPath = null;
  let byteLength = 0;
  let mimeType = null;
  if (mediaItems[0]) {
    savedPath = alignExtension(targetOut, mediaItems[0].ext || '.mp3');
    fs.mkdirSync(path.dirname(savedPath), { recursive: true });
    fs.writeFileSync(savedPath, mediaItems[0].buffer);
    byteLength = mediaItems[0].buffer.length;
    mimeType = mediaItems[0].mimeType;
  }

  return {
    ok: Boolean(savedPath || chatRes.urls.length),
    channel: 'gemini_web',
    model: targetModel,
    mimeType,
    byteLength,
    savedPath,
    urls: chatRes.urls,
    reasoning: chatRes.reasoning.slice(0, 1000),
    content: chatRes.cleanContent.slice(0, 2000),
  };
}

export async function generateGeminiCanvas(
  customSettings = null,
  { prompt, outPath = '', outFile = '', model = '', timeoutMs = 180000 } = {},
) {
  const s = getSettingsOrLoad(customSettings);
  const { ep } = await ensureKernelReady(s);
  const targetModel = model || s.geminiMedia?.canvasModel || 'gemini-canvas';
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) throw new Error('prompt is required');

  const chatRes = await callGeminiWebChatCore({
    ep,
    model: targetModel,
    messages: [{ role: 'user', content: cleanPrompt }],
    timeoutMs: Number(timeoutMs) || 180000,
  });

  const text = chatRes.cleanContent || '';
  const fencedHtml = /```html\s*([\s\S]*?)```/i.exec(text)?.[1];
  const isHtml = Boolean(fencedHtml) || /^\s*<!doctype\s+html/i.test(text) || /<html[\s>]/i.test(text);
  const format = isHtml ? 'html' : 'markdown';
  const bodyToWrite = fencedHtml ? fencedHtml.trim() : text;

  let savedPath = null;
  if (outPath || outFile || isHtml) {
    const targetOut = resolveOutputFilePath(outPath || outFile, s.geminiMedia?.outputDir, 'canvas', isHtml ? '.html' : '.md');
    fs.mkdirSync(path.dirname(targetOut), { recursive: true });
    fs.writeFileSync(targetOut, bodyToWrite, 'utf8');
    savedPath = targetOut;
  }

  return {
    ok: Boolean(text.trim()),
    channel: 'gemini_web',
    model: targetModel,
    format,
    savedPath,
    text,
    urls: chatRes.urls,
    reasoning: chatRes.reasoning.slice(0, 1000),
  };
}
