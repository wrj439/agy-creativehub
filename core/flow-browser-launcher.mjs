import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDataRoot, loadSettings } from './settings-store.mjs';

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

export function launchFlowBrowser(target = 'flow') {
  const s = loadSettings();
  const url =
    target === 'flow_music' || target === 'music'
      ? s.googleFlow.flowMusicWebUrl || 'https://flow.music.google'
      : s.googleFlow.flowWebUrl || 'https://labs.google/fx/tools/flow';

  const exe = findBrowserExecutable();
  if (!exe) {
    throw new Error('No Chrome or Edge executable found on this Windows machine.');
  }

  const profileDir = path.join(getDataRoot(), 'flow-browser-profile');
  fs.mkdirSync(profileDir, { recursive: true });

  const child = spawn(
    exe,
    [
      `--user-data-dir=${profileDir}`,
      `--app=${url}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
    {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    },
  );
  child.unref();

  return {
    ok: true,
    target,
    url,
    browserExecutable: exe,
    profileDir,
    pid: child.pid || null,
  };
}
