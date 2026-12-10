import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getGeminiWebStatus } from './gemini-web-manager.mjs';
import { expandTilde, getDefaultPicRoot, loadSettings, resolveEnvKeyStatus, resolveGeminiWebEndpoint } from './settings-store.mjs';

async function probeHttpJson(url, timeoutMs = 3000) {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return {
      reachable: true,
      ok: res.ok,
      status: res.status,
      latencyMs: Date.now() - started,
      json,
    };
  } catch (err) {
    return {
      reachable: false,
      ok: false,
      latencyMs: Date.now() - started,
      error: err?.name === 'AbortError' ? `timeout (${timeoutMs}ms)` : err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function testConnections(category = 'all', customSettings = null) {
  const s = customSettings || loadSettings();
  const target = String(category || 'all');
  const results = {};

  if (target === 'all' || target === 'comfyui') {
    const base = String(s.comfyui.serverUrl || 'http://127.0.0.1:8188').replace(/\/+$/, '');
    const httpProbe = await probeHttpJson(`${base}/system_stats`, 2500);
    const dirChecks = (s.comfyui.installDirs || []).map((d) => ({
      path: d,
      exists: fs.existsSync(expandTilde(d)),
    }));
    const skillsDir = expandTilde(s.comfyui.skillsDir || '');
    const comfyImageSkillDir = expandTilde(s.comfyui.comfyImageSkillDir || '');
    let skillPackCount = 0;
    try {
      if (skillsDir && fs.existsSync(skillsDir)) {
        skillPackCount = fs
          .readdirSync(skillsDir, { withFileTypes: true })
          .filter((d) => d.isDirectory() && fs.existsSync(path.join(skillsDir, d.name, 'SKILL.md')))
          .length;
      }
    } catch {}
    results.comfyui = {
      serverUrl: base,
      hasApiKeyEnv: resolveEnvKeyStatus(s.comfyui.apiKeyEnv),
      httpProbe,
      installDirs: dirChecks,
      skillsDir,
      skillsDirExists: Boolean(skillsDir && fs.existsSync(skillsDir)),
      skillPackCount,
      comfyImageSkillDir,
      comfyImageSkillDirExists: Boolean(comfyImageSkillDir && fs.existsSync(comfyImageSkillDir)),
      ok: httpProbe.ok || dirChecks.some((d) => d.exists),
    };
  }

  if (target === 'all' || target === 'geminiMedia') {
    const ep = resolveGeminiWebEndpoint(s);
    const webStatus = await getGeminiWebStatus(s, { includeUpdateCheck: false, includeVideoQuota: false }).catch((err) => ({
      ok: false,
      endpoint: ep,
      kernel: { reachable: false, error: err.message },
      cookies: { total: 0, enabled: 0, hasOsid: false, has1psidts: false, items: [] },
      config: null,
      proxyUrl: null,
    }));
    const webBase = ep.baseUrl;
    const kernelKeyPresent = Boolean(ep.apiKey);
    const officialApiKeyPresent = resolveEnvKeyStatus(s.geminiMedia.officialApiKeyEnv);
    results.geminiMedia = {
      webBaseUrl: webBase,
      webKernelOnline: Boolean(webStatus.kernel?.reachable),
      webProbe: webStatus.kernel,
      hasKernelEnvKey: kernelKeyPresent,
      hasAdminToken: Boolean(ep.adminToken),
      binPath: ep.binPath,
      binInstalled: Boolean(webStatus.endpoint?.binExists),
      kernelVersion: webStatus.kernel?.version || null,
      cookiesTotal: webStatus.cookies?.total ?? 0,
      cookiesEnabled: webStatus.cookies?.enabled ?? 0,
      hasOsid: Boolean(webStatus.cookies?.hasOsid),
      has1psidts: Boolean(webStatus.cookies?.has1psidts),
      imageUpscale: webStatus.config?.image_upscale ?? null,
      proxyUrl: webStatus.proxyUrl || null,
      officialApiKeyEnv: s.geminiMedia.officialApiKeyEnv,
      hasOfficialApiKey: officialApiKeyPresent,
      ok: Boolean(webStatus.kernel?.reachable) || officialApiKeyPresent || kernelKeyPresent,
    };
  }

  return results;
}

export function listComfyWorkflows(customSettings = null) {
  const s = customSettings || loadSettings();
  const candidates = [];
  if (s.comfyui.workflowsDir) {
    candidates.push(expandTilde(s.comfyui.workflowsDir));
  }
  for (const dir of s.comfyui.installDirs || []) {
    const base = expandTilde(dir);
    candidates.push(path.join(base, 'user', 'default', 'workflows'));
    candidates.push(path.join(base, 'workflows'));
    candidates.push(path.join(base, 'ComfyUI', 'user', 'default', 'workflows'));
    candidates.push(path.join(base, 'ComfyUI', 'workflows'));
  }
  if (s.comfyui.skillsDir) {
    const dshWorkflows = path.resolve(expandTilde(s.comfyui.skillsDir), '..', 'workflows');
    candidates.push(dshWorkflows);
  }

  const found = [];
  const seen = new Set();

  function walk(dir, depth = 0) {
    if (depth > 2 || !fs.existsSync(dir)) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (found.length >= 200) break;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.json')) {
        if (!seen.has(full)) {
          seen.add(full);
          const stat = fs.statSync(full);
          found.push({
            name: ent.name,
            path: full,
            sizeBytes: stat.size,
            updatedAt: stat.mtime.toISOString(),
          });
        }
      }
    }
  }

  for (const c of candidates) walk(c, 0);
  return { searchDirs: candidates, count: found.length, workflows: found };
}

export function getOverview(customSettings = null) {
  const s = customSettings || loadSettings();
  const ep = resolveGeminiWebEndpoint(s);
  return {
    geminiMedia: {
      webBaseUrl: ep.baseUrl,
      port: ep.port,
      binInstalled: fs.existsSync(ep.binPath),
      hasKernelEnvKey: Boolean(ep.apiKey),
      hasAdminToken: Boolean(ep.adminToken),
      hasOfficialApiKey: resolveEnvKeyStatus(s.geminiMedia.officialApiKeyEnv),
      imageModel: s.geminiMedia.imageModel,
      musicModel: s.geminiMedia.musicModel,
      videoModel: s.geminiMedia.videoModel,
      canvasModel: s.geminiMedia.canvasModel,
      upscaleImages: Boolean(s.geminiMedia.upscaleImages),
      autoStartKernel: s.geminiMedia.autoStartKernel !== false,
      officialVideoModel: s.geminiMedia.officialVideoModel,
    },
  };
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function writeDeduplicatedBuffer(destDir, rawName, buf) {
  fs.mkdirSync(destDir, { recursive: true });
  const safeName = path.basename(String(rawName || `comfy_${Date.now()}.bin`)) || `comfy_${Date.now()}.bin`;
  const candidate = path.join(destDir, safeName);
  const incomingHash = sha256Buffer(buf);
  if (fs.existsSync(candidate)) {
    const existingHash = sha256Buffer(fs.readFileSync(candidate));
    if (existingHash === incomingHash) {
      return candidate;
    }
    const parsed = path.parse(safeName);
    const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    const uniquePath = path.join(destDir, `${parsed.name}_${stamp}_${incomingHash.slice(0, 6)}${parsed.ext}`);
    fs.writeFileSync(uniquePath, buf);
    return uniquePath;
  }
  fs.writeFileSync(candidate, buf);
  return candidate;
}

export async function exportComfyPromptOutputs(baseUrl, promptId, outputDir, timeoutMs = 180000) {
  const cleanBase = String(baseUrl || 'http://127.0.0.1:8188').replace(/\/+$/, '');
  const destDir = path.resolve(expandTilde(outputDir || path.join(getDefaultPicRoot(), 'comfyui')));
  if (!promptId) {
    return { ok: false, promptId: '', outputDir: destDir, savedFiles: [], error: 'Missing promptId' };
  }
  const deadline = Date.now() + Math.max(5000, Number(timeoutMs) || 180000);
  while (Date.now() < deadline) {
    try {
      const histRes = await fetch(`${cleanBase}/history/${encodeURIComponent(promptId)}`, {
        signal: AbortSignal.timeout(5000),
      });
      if (histRes.ok) {
        const histJson = await histRes.json();
        const entry = histJson?.[promptId];
        if (entry) {
          if (entry?.status?.status_str === 'error') {
            return {
              ok: false,
              promptId,
              outputDir: destDir,
              savedFiles: [],
              error: JSON.stringify(entry.status.messages || 'ComfyUI execution error'),
            };
          }
          const mediaItems = [];
          for (const nodeOut of Object.values(entry.outputs || {})) {
            if (!nodeOut || typeof nodeOut !== 'object') continue;
            for (const key of ['images', 'gifs', 'videos', 'audio']) {
              if (Array.isArray(nodeOut[key])) {
                for (const item of nodeOut[key]) {
                  if (item && item.filename) mediaItems.push(item);
                }
              }
            }
          }
          if (mediaItems.length > 0 || entry?.status?.completed === true) {
            const savedFiles = [];
            for (const item of mediaItems) {
              const qs = new URLSearchParams({
                filename: item.filename,
                subfolder: item.subfolder || '',
                type: item.type || 'output',
              });
              const viewRes = await fetch(`${cleanBase}/view?${qs.toString()}`, {
                signal: AbortSignal.timeout(30000),
              });
              if (viewRes.ok) {
                const buf = Buffer.from(await viewRes.arrayBuffer());
                savedFiles.push(writeDeduplicatedBuffer(destDir, item.filename, buf));
              }
            }
            return { ok: true, promptId, outputDir: destDir, savedFiles };
          }
        }
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 1500));
  }
  return { ok: false, promptId, outputDir: destDir, savedFiles: [], timedOut: true };
}
