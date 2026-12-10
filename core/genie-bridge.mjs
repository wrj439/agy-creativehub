import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expandTilde, getDataRoot, loadSettings } from './settings-store.mjs';

function readSecretFromJson(keyName) {
  try {
    const p = path.join(getDataRoot(), 'secrets.json');
    if (!fs.existsSync(p)) return '';
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    return typeof data?.[keyName] === 'string' ? data[keyName].trim() : '';
  } catch {}
  return '';
}

export function resolveGenieApiKey(customSettings = null) {
  const s = customSettings || loadSettings();
  const candidates = [
    s.genie?.apiKeyEnv || 'GENIE_API_KEY',
    'GOOGLE_API_KEY',
    'GEMINIORIGIN_API_KEY',
    s.geminiMedia?.officialApiKeyEnv || 'GEMINI_API_KEY',
  ];
  for (const name of candidates) {
    if (name && process.env[name]?.trim()) {
      return { key: process.env[name].trim(), source: `env:${name}` };
    }
  }
  for (const name of candidates) {
    const v = readSecretFromJson(name);
    if (v) return { key: v, source: `secrets:${name}` };
  }
  return { key: '', source: 'none' };
}

async function loadGenAiSdk() {
  try {
    return await import('@google/genai');
  } catch {
    return null;
  }
}

export async function getGenieStatus(customSettings = null) {
  const s = customSettings || loadSettings();
  const { key, source } = resolveGenieApiKey(s);
  const sdk = await loadGenAiSdk();
  const sdkInstalled = Boolean(sdk?.GoogleGenAI);
  const projectGenieUrl = s.genie?.webUrl || 'https://labs.google/fx/projectgenie';

  if (!key) {
    return {
      ok: false,
      configured: false,
      sdkInstalled,
      keySource: source,
      modelReady: false,
      projectGenieUrl,
      error: '未找到可用的 Paid-Tier Gemini API Key',
    };
  }

  let modelReady = false;
  let modelInfo = null;
  let error = null;
  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models/genie-4', {
      headers: { 'x-goog-api-key': key },
      signal: AbortSignal.timeout(10000),
    });
    const text = await resp.text();
    if (resp.ok) {
      modelReady = true;
      try {
        modelInfo = JSON.parse(text);
      } catch {}
    } else {
      error = `HTTP ${resp.status}: ${text.slice(0, 200)}`;
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  return {
    ok: modelReady && sdkInstalled,
    configured: true,
    sdkInstalled,
    keySource: source,
    modelReady,
    model: 'models/genie-4',
    displayName: modelInfo?.displayName || 'Genie 4',
    projectGenieUrl,
    spec: {
      resolution: '1280x720 (16:9)',
      fps: 24,
      audio: '48 kHz 16-bit stereo',
      maxDurationSec: 120,
      sweetSpotSec: '45-90s',
      estCostPerSecUsd: 0.101,
    },
    ...(error ? { error } : {}),
  };
}

export async function createGenieSession(customSettings = null) {
  const s = customSettings || loadSettings();
  const { key, source } = resolveGenieApiKey(s);
  if (!key) throw new Error('未找到可用的 Gemini API Key');
  const sdk = await loadGenAiSdk();
  if (!sdk?.GoogleGenAI) {
    throw new Error('缺少 @google/genai SDK，请先在插件目录安装 @google/genai');
  }

  const ai = new sdk.GoogleGenAI({ apiKey: key, apiVersion: 'v1beta' });
  const interaction = await ai.interactions.create(
    { model: 'models/genie-4', api_version: 'v1beta' },
    { timeout_ms: 30_000 },
  );

  try {
    const tokenResp = await ai.interactions.authTokens.create(
      interaction.id,
      { api_version: 'v1beta' },
      { timeout_ms: 30_000 },
    );
    return {
      ok: true,
      interactionId: interaction.id,
      authToken: tokenResp.auth_token,
      keySource: source,
      model: 'models/genie-4',
    };
  } catch (err) {
    await ai.interactions.cancel(interaction.id, { api_version: 'v1beta' }, { timeout_ms: 15_000 }).catch(() => {});
    throw err;
  }
}

export async function cancelGenieSession(interactionId, customSettings = null) {
  const id = String(interactionId || '').trim();
  if (!id) throw new Error('interactionId is required');
  const { key } = resolveGenieApiKey(customSettings);
  if (!key) throw new Error('未找到可用的 Gemini API Key');
  const sdk = await loadGenAiSdk();
  if (!sdk?.GoogleGenAI) throw new Error('缺少 @google/genai SDK');
  const ai = new sdk.GoogleGenAI({ apiKey: key, apiVersion: 'v1beta' });
  await ai.interactions.cancel(id, { api_version: 'v1beta' }, { timeout_ms: 15_000 });
  return { ok: true, interactionId: id, canceled: true };
}

function findBrowserExecutable() {
  const candidates = [
    path.join(process.env['PROGRAMFILES'] || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['LOCALAPPDATA'] || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env['PROGRAMFILES'] || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function launchProjectGenieBrowser(customSettings = null) {
  const s = customSettings || loadSettings();
  const url = s.genie?.webUrl || 'https://labs.google/fx/projectgenie';
  const exe = findBrowserExecutable();
  if (!exe) throw new Error('No Chrome or Edge executable found on this Windows machine.');
  const profileDir = path.join(getDataRoot(), 'genie-browser-profile');
  fs.mkdirSync(profileDir, { recursive: true });
  const child = spawn(
    exe,
    [`--user-data-dir=${profileDir}`, `--app=${url}`, '--no-first-run', '--no-default-browser-check'],
    { detached: true, stdio: 'ignore', windowsHide: false },
  );
  child.unref();
  return { ok: true, url, browserExecutable: exe, profileDir, pid: child.pid || null };
}
