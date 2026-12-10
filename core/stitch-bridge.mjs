import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expandTilde, getDataRoot, getDefaultPicRoot, loadSettings } from './settings-store.mjs';

const STITCH_MCP_URL = 'https://stitch.googleapis.com/mcp';

function readSecretFromJson(keyName) {
  try {
    const p = path.join(getDataRoot(), 'secrets.json');
    if (!fs.existsSync(p)) return '';
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    return typeof data?.[keyName] === 'string' ? data[keyName].trim() : '';
  } catch {}
  return '';
}

export function resolveStitchApiKey(customSettings = null) {
  const s = customSettings || loadSettings();
  const envName = String(s.stitch?.apiKeyEnv || 'STITCH_API_KEY').trim();
  if (envName && process.env[envName]?.trim()) {
    return { key: process.env[envName].trim(), source: `env:${envName}` };
  }
  const fromSecrets = readSecretFromJson(envName || 'STITCH_API_KEY');
  if (fromSecrets) {
    return { key: fromSecrets, source: 'secrets.json' };
  }
  if (s.stitch?.apiKey?.trim()) {
    return { key: s.stitch.apiKey.trim(), source: 'settings' };
  }
  return { key: '', source: 'none' };
}

export async function callStitchMcp(method, params = {}, customSettings = null, timeoutMs = 120000) {
  const s = customSettings || loadSettings();
  const { key, source } = resolveStitchApiKey(s);
  if (!key) {
    throw new Error('未配置 Stitch API Key（请设置环境变量 STITCH_API_KEY 或在 ~/.art-studio/secrets.json 配置）');
  }
  const url = String(s.stitch?.mcpUrl || STITCH_MCP_URL).trim();
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'X-Goog-Api-Key': key,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method,
      params,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await resp.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Stitch MCP HTTP ${resp.status} non-JSON: ${text.slice(0, 300)}`);
  }
  if (!resp.ok || parsed?.error) {
    const msg = parsed?.error?.message || JSON.stringify(parsed?.error || parsed).slice(0, 300);
    throw new Error(`Stitch MCP error (${resp.status}): ${msg}`);
  }
  return { keySource: source, result: parsed?.result };
}

function extractMcpToolPayload(rpcResult) {
  if (!rpcResult) return null;
  if (rpcResult.structuredContent !== undefined) return rpcResult.structuredContent;
  const content = Array.isArray(rpcResult.content) ? rpcResult.content : [];
  const texts = content.filter((c) => c && typeof c.text === 'string').map((c) => c.text);
  if (texts.length === 1) {
    try {
      return JSON.parse(texts[0]);
    } catch {
      return texts[0];
    }
  }
  return texts.length ? texts.join('\n') : rpcResult;
}

export async function callStitchTool(toolName, args = {}, customSettings = null, timeoutMs = 300000) {
  const name = String(toolName || '').trim();
  if (!name) throw new Error('toolName is required');
  const { keySource, result } = await callStitchMcp(
    'tools/call',
    { name, arguments: args && typeof args === 'object' ? args : {} },
    customSettings,
    timeoutMs,
  );
  const isError = Boolean(result?.isError);
  const data = extractMcpToolPayload(result);
  if (isError) {
    throw new Error(typeof data === 'string' ? data : JSON.stringify(data).slice(0, 400));
  }
  return { ok: true, tool: name, keySource, data, raw: result };
}

export async function getStitchStatus(customSettings = null) {
  const s = customSettings || loadSettings();
  const { key, source } = resolveStitchApiKey(s);
  const outDir = path.resolve(expandTilde(s.stitch?.outputDir || path.join(getDefaultPicRoot(), 'stitch')));
  if (!key) {
    return {
      ok: false,
      configured: false,
      keySource: source,
      mcpUrl: s.stitch?.mcpUrl || STITCH_MCP_URL,
      webUrl: 'https://stitch.withgoogle.com',
      outputDir: outDir,
      toolsCount: 0,
      projectsCount: 0,
    };
  }
  try {
    const [toolsRes, projRes] = await Promise.all([
      callStitchMcp('tools/list', {}, s, 15000),
      callStitchTool('list_projects', {}, s, 15000).catch(() => ({ data: { projects: [] } })),
    ]);
    const tools = Array.isArray(toolsRes.result?.tools) ? toolsRes.result.tools.map((t) => t.name) : [];
    const projects = Array.isArray(projRes.data?.projects) ? projRes.data.projects : [];
    return {
      ok: true,
      configured: true,
      reachable: true,
      keySource: source,
      keyPreview: `${key.slice(0, 6)}...${key.slice(-4)}`,
      mcpUrl: s.stitch?.mcpUrl || STITCH_MCP_URL,
      webUrl: 'https://stitch.withgoogle.com',
      outputDir: outDir,
      toolsCount: tools.length,
      tools,
      projectsCount: projects.length,
      projects,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      reachable: false,
      keySource: source,
      mcpUrl: s.stitch?.mcpUrl || STITCH_MCP_URL,
      webUrl: 'https://stitch.withgoogle.com',
      outputDir: outDir,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function downloadStitchScreenFiles({ projectId, screenId, outDir }, customSettings = null) {
  const s = customSettings || loadSettings();
  const pid = String(projectId || '').replace(/^projects\//, '').trim();
  const sid = String(screenId || '').replace(/^screens\//, '').trim();
  if (!pid || !sid) throw new Error('projectId and screenId are required');

  const screenRes = await callStitchTool('get_screen', { name: `projects/${pid}/screens/${sid}` }, s, 30000);
  const screen = screenRes.data || {};
  const destDir = path.resolve(expandTilde(outDir || s.stitch?.outputDir || path.join(getDefaultPicRoot(), 'stitch')), `${pid}_${sid}`);
  fs.mkdirSync(destDir, { recursive: true });

  const savedFiles = [];
  let htmlPath = null;
  let screenshotPath = null;

  const tryDownload = async (fileObj, defaultName) => {
    if (!fileObj) return null;
    if (fileObj.downloadUrl) {
      const r = await fetch(fileObj.downloadUrl, { signal: AbortSignal.timeout(30000) });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        const out = path.join(destDir, defaultName);
        fs.writeFileSync(out, buf);
        savedFiles.push(out);
        return out;
      }
    }
    if (fileObj.name) {
      const dl = await callStitchTool('download_file', { name: fileObj.name }, s, 30000).catch(() => null);
      const raw = dl?.data;
      if (typeof raw === 'string' && raw) {
        const out = path.join(destDir, defaultName);
        fs.writeFileSync(out, raw, 'utf8');
        savedFiles.push(out);
        return out;
      }
      if (raw?.contentBase64) {
        const out = path.join(destDir, defaultName);
        fs.writeFileSync(out, Buffer.from(raw.contentBase64, 'base64'));
        savedFiles.push(out);
        return out;
      }
    }
    return null;
  };

  if (screen.htmlCode) {
    htmlPath = await tryDownload(screen.htmlCode, 'screen.html');
  }
  if (screen.screenshot) {
    screenshotPath = await tryDownload(screen.screenshot, 'screenshot.png');
  }

  return {
    ok: true,
    projectId: pid,
    screenId: sid,
    outputDir: destDir,
    htmlPath,
    screenshotPath,
    savedFiles,
    screen,
  };
}
