'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MEDIA_EXT_RE = /\.(png|jpe?g|webp|gif|mp4|webm|mp3|wav|m4a|flac|ogg)$/i;

function expandTilde(p) {
  const s = String(p || '').trim();
  if (!s) return '';
  if (s === '~') return os.homedir();
  if (s.startsWith('~/') || s.startsWith('~\\')) return path.join(os.homedir(), s.slice(2));
  return s;
}

function resolveDataRoot() {
  const raw = process.env.AGY_ART_STUDIO_DATA || process.env.PORTABLE_DATA_DIR || '';
  return raw ? path.resolve(expandTilde(raw)) : path.join(os.homedir(), '.art-studio');
}

function resolveOutputDir() {
  if (process.env.AGY_MEDIA_OUTPUT_DIR) {
    return path.resolve(expandTilde(process.env.AGY_MEDIA_OUTPUT_DIR));
  }
  try {
    const settingsPath = process.env.AGY_ART_STUDIO_SETTINGS
      ? path.resolve(expandTilde(process.env.AGY_ART_STUDIO_SETTINGS))
      : path.join(resolveDataRoot(), 'settings.json');
    if (fs.existsSync(settingsPath)) {
      const s = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      const cfgDir = (s && s.geminiMedia && s.geminiMedia.outputDir) || (s && s.comfyui && s.comfyui.outputDir);
      if (cfgDir) return path.resolve(expandTilde(cfgDir));
    }
  } catch {}
  return path.join(os.homedir(), 'Pictures', 'art-studio', 'gemini');
}

function resolveSyncIndexPath() {
  if (process.env.AGY_MEDIA_SYNC_INDEX) {
    return path.resolve(expandTilde(process.env.AGY_MEDIA_SYNC_INDEX));
  }
  return path.join(resolveDataRoot(), 'media-sync-index.json');
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function stampNow() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return (
    String(d.getFullYear()) +
    p(d.getMonth() + 1) +
    p(d.getDate()) +
    '_' +
    p(d.getHours()) +
    p(d.getMinutes()) +
    p(d.getSeconds())
  );
}

function allow() {
  process.stdout.write(JSON.stringify({ decision: 'allow' }));
}

function main() {
  try {
    const raw = fs.readFileSync(0, 'utf8') || '{}';
    const payload = JSON.parse(raw);
    const artifactDir = payload && payload.artifactDirectoryPath ? path.resolve(String(payload.artifactDirectoryPath)) : '';
    if (!artifactDir || !fs.existsSync(artifactDir)) return allow();

    const outputDir = resolveOutputDir();
    const indexPath = resolveSyncIndexPath();
    let index = {};
    try {
      if (fs.existsSync(indexPath)) {
        index = JSON.parse(fs.readFileSync(indexPath, 'utf8')) || {};
      }
    } catch {
      index = {};
    }

    const entries = fs.readdirSync(artifactDir, { withFileTypes: true });
    let changed = false;

    for (const ent of entries) {
      if (!ent.isFile() || !MEDIA_EXT_RE.test(ent.name)) continue;
      const srcPath = path.join(artifactDir, ent.name);
      let stat;
      try {
        stat = fs.statSync(srcPath);
      } catch {
        continue;
      }
      const sig = String(stat.size) + ':' + String(Math.floor(stat.mtimeMs));
      if (index[srcPath] === sig) continue;

      fs.mkdirSync(outputDir, { recursive: true });
      const candidate = path.join(outputDir, ent.name);
      const srcHash = sha256File(srcPath);
      if (fs.existsSync(candidate)) {
        if (sha256File(candidate) !== srcHash) {
          const parsed = path.parse(ent.name);
          const uniquePath = path.join(outputDir, parsed.name + '_' + stampNow() + parsed.ext);
          fs.copyFileSync(srcPath, uniquePath);
        }
      } else {
        fs.copyFileSync(srcPath, candidate);
      }
      index[srcPath] = sig;
      changed = true;
    }

    if (changed) {
      fs.mkdirSync(path.dirname(indexPath), { recursive: true });
      fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n', 'utf8');
    }
  } catch {}
  return allow();
}

main();
