import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expandTilde, getDataRoot, getDefaultPicRoot, loadSettings, PLUGIN_ROOT } from './settings-store.mjs';

export const MERGE_CLI = path.join(PLUGIN_ROOT, 'vendor', 'image-tools', 'image-merge', 'scripts', 'merge.mjs');
export const IMGSEARCH_CLI =
  process.env.IMGSEARCH_CLI || path.join(PLUGIN_ROOT, 'vendor', 'image-tools', 'image-search', 'scripts', 'imgsearch.mjs');
export const BOORU_SECRET_PATH =
  process.env.BOORU_SECRETS || path.join(getDataRoot(), 'secrets', 'booru.json');
export const DEFAULT_CHAR_REF_ROOT = path.join(getDefaultPicRoot(), 'char_ref');
export const DEFAULT_PHOTO_ROOT = path.join(getDefaultPicRoot(), 'search');
export const REVERSE_ENGINES = ['saucenao', 'e621', 'danbooru', 'bing'];

const REVERSE_UA = 'agy-art-studio-image-search/1.0';
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

function safeReadJson(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeProxyUrl(rawProxy) {
  const raw = String(rawProxy || '').trim();
  if (!raw) return '';
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw) ? raw : `http://${raw}`;
}

/**
 * Resolve unified search/reverse-image proxy and API credentials from env or ~/.art-studio/secrets/booru.json.
 */
export function resolveUnifiedImageCredentials(customSettings = null) {
  const s = customSettings || loadSettings();
  const booru = safeReadJson(BOORU_SECRET_PATH);

  const proxy = normalizeProxyUrl(
    s?.geminiMedia?.proxyUrl ||
      process.env.IMAGE_MERGE_PROXY ||
      process.env.HTTPS_PROXY ||
      process.env.HTTP_PROXY ||
      booru?.proxy ||
      '',
  );

  const saucenaoApiKey = String(
    process.env.SAUCENAO_API_KEY || booru?.saucenao?.apiKey || '',
  ).trim();
  const e621Login = String(
    process.env.E621_USERNAME || process.env.E621_LOGIN || booru?.e621?.login || '',
  ).trim();
  const e621ApiKey = String(process.env.E621_API_KEY || booru?.e621?.apiKey || '').trim();
  const danbooruLogin = String(
    process.env.DANBOORU_LOGIN || booru?.danbooru?.login || '',
  ).trim();
  const danbooruApiKey = String(
    process.env.DANBOORU_API_KEY || booru?.danbooru?.apiKey || '',
  ).trim();
  const minScoreRaw = Number(booru?.minScore);
  const minScore = Number.isFinite(minScoreRaw) && minScoreRaw > 0 ? minScoreRaw : 60;

  return {
    proxy,
    minScore,
    saucenaoApiKey,
    e621Login,
    e621ApiKey,
    danbooruLogin,
    danbooruApiKey,
    sources: {
      booruSecretPresent: Boolean(booru),
    },
  };
}

function getMaskedCredentialStatus(creds) {
  return {
    saucenaoApiKey: Boolean(creds?.saucenaoApiKey),
    e621Auth: Boolean(creds?.e621Login && creds?.e621ApiKey),
    danbooruAuth: Boolean(creds?.danbooruLogin && creds?.danbooruApiKey),
    bingCli: fs.existsSync(IMGSEARCH_CLI),
    proxyConfigured: Boolean(creds?.proxy),
    proxy: creds?.proxy || '',
    sources: {
      booruSecretPresent: Boolean(creds?.sources?.booruSecretPresent),
    },
  };
}

function redactSecrets(text, creds) {
  let out = String(text ?? '');
  if (!out || !creds) return out;
  const secrets = [
    creds.saucenaoApiKey,
    creds.e621ApiKey,
    creds.danbooruApiKey,
    creds.e621Login,
    creds.danbooruLogin,
  ].filter((v) => typeof v === 'string' && v.length >= 3);
  for (const secret of secrets) {
    out = out.split(secret).join('[REDACTED]');
  }
  return out;
}

function resolveProxyEnv(customSettings = null) {
  const { proxy } = resolveUnifiedImageCredentials(customSettings);
  if (!proxy) return {};
  return {
    IMAGE_MERGE_PROXY: proxy,
    IMAGE_HUNT_PROXY: proxy,
    HTTPS_PROXY: proxy,
    HTTP_PROXY: proxy,
  };
}

function resolveSafeOutputDir(rawDir, fallbackRoot, slugPart = '') {
  const picRoot = path.resolve(getDefaultPicRoot());
  const wsRoot = path.resolve(process.cwd());
  const tmpRoot = path.resolve(os.tmpdir());
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  let target;
  if (rawDir && String(rawDir).trim()) {
    target = path.resolve(expandTilde(String(rawDir).trim()));
  } else {
    const slug = String(slugPart || 'query')
      .trim()
      .replace(/[\\/:*?"<>|\s]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 48);
    target = path.join(fallbackRoot, slug || 'query');
  }
  const nt = norm(target);
  const allowed = [picRoot, wsRoot, tmpRoot].some((base) => {
    const nb = norm(base);
    return nt === nb || nt.startsWith(nb + path.sep);
  });
  if (!allowed) {
    throw new Error(`Output directory must stay under ${picRoot}, ${wsRoot}, or ${tmpRoot}: ${target}`);
  }
  fs.mkdirSync(target, { recursive: true });
  return target;
}

function parseJsonLoose(out) {
  const s = String(out || '').trim();
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {}
  const i = s.indexOf('{');
  const j = s.indexOf('[');
  const start = [i, j].filter((x) => x >= 0).sort((a, b) => a - b)[0];
  if (start === undefined) return null;
  try {
    return JSON.parse(s.slice(start));
  } catch {
    return null;
  }
}

function runMergeCli(cliArgs, timeoutMs = 180000, customSettings = null) {
  if (!fs.existsSync(MERGE_CLI)) {
    throw new Error(`image-merge CLI not found at ${MERGE_CLI}`);
  }
  const proxyEnv = resolveProxyEnv(customSettings);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MERGE_CLI, ...cliArgs], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, ...proxyEnv },
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch {}
      reject(new Error(`image-merge timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let json = null;
      const trimmed = stdout.trim();
      if (trimmed) {
        try {
          json = JSON.parse(trimmed);
        } catch {
          const lastBrace = trimmed.lastIndexOf('\n{');
          if (lastBrace >= 0) {
            try {
              json = JSON.parse(trimmed.slice(lastBrace + 1));
            } catch {}
          }
        }
      }
      resolve({
        exitCode: code ?? 1,
        ok: code === 0 && Boolean(json?.ok !== false),
        json,
        stdout: trimmed,
        stderr: stderr.trim(),
      });
    });
  });
}

function runCurl(curlArgs, timeoutMs = 45000) {
  return new Promise((resolve) => {
    const tmpOut = path.join(os.tmpdir(), `agyrvs-${Date.now()}-${Math.random().toString(16).slice(2)}.out`);
    const tmpErr = `${tmpOut}.err`;
    const outFd = fs.openSync(tmpOut, 'w');
    const errFd = fs.openSync(tmpErr, 'w');
    let done = false;
    const finish = (code) => {
      if (done) return;
      done = true;
      let out = '';
      let err = '';
      try {
        out = fs.readFileSync(tmpOut, 'utf8');
      } catch {}
      try {
        err = fs.readFileSync(tmpErr, 'utf8');
      } catch {}
      try {
        fs.closeSync(outFd);
      } catch {}
      try {
        fs.closeSync(errFd);
      } catch {}
      try {
        fs.unlinkSync(tmpOut);
      } catch {}
      try {
        fs.unlinkSync(tmpErr);
      } catch {}
      resolve({ code, out, err });
    };
    let cp;
    try {
      cp = spawn('curl.exe', curlArgs, { windowsHide: true, stdio: ['ignore', outFd, errFd] });
    } catch (e) {
      finish(-2);
      return;
    }
    const timer = setTimeout(() => {
      try {
        cp.kill();
      } catch {}
      finish(-1);
    }, timeoutMs);
    timer.unref?.();
    cp.on('close', (code) => {
      clearTimeout(timer);
      finish(code ?? 1);
    });
    cp.on('error', () => {
      clearTimeout(timer);
      finish(-2);
    });
  });
}

function baseCurlArgs({ proxy, timeoutSec = 35, referer }) {
  const a = ['-s', '-S', '-m', String(timeoutSec), '-A', REVERSE_UA, '-H', 'Accept: application/json'];
  if (proxy) a.push('-x', proxy);
  if (referer) a.push('-H', `Referer: ${referer}`);
  return a;
}

function isDisallowedHostname(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.local') || h === '0.0.0.0' || h === '::1') return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^169\.254\./.test(h) || /^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^(fc|fd)[0-9a-f:]+$/i.test(h)) return true;
  return false;
}

function inferImageExt(hintName = '', dataMime = '') {
  const mime = String(dataMime || '').toLowerCase();
  if (mime.includes('png')) return '.png';
  if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg';
  if (mime.includes('webp')) return '.webp';
  if (mime.includes('gif')) return '.gif';
  const ext = path.extname(String(hintName || '')).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return ext;
  return '.png';
}

async function resolveReverseInputFile(args, creds) {
  const rawPath = String(args.imagePath || args.filePath || args.path || '').trim();
  const rawBase64 = String(args.imageBase64 || args.base64 || '').trim();
  const rawUrl = String(args.imageUrl || args.url || '').trim();

  if (rawPath) {
    const resolved = path.resolve(expandTilde(rawPath));
    if (!fs.existsSync(resolved)) {
      throw new Error(`找不到图片文件: ${resolved}`);
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) throw new Error(`路径不是文件: ${resolved}`);
    if (stat.size <= 0) throw new Error(`图片文件为空: ${resolved}`);
    if (stat.size > MAX_IMAGE_BYTES) {
      throw new Error(`图片太大 (${(stat.size / 1048576).toFixed(1)} MB)，上限 20 MB`);
    }
    return { inputType: 'path', filePath: resolved, bytes: stat.size, tempFile: null };
  }

  if (rawBase64) {
    let payload = rawBase64;
    let mime = '';
    const m = /^data:(image\/[a-z0-9+.-]+);base64,([\s\S]+)$/i.exec(payload);
    if (m) {
      mime = m[1];
      payload = m[2];
    }
    const cleaned = payload.replace(/\s+/g, '');
    const buf = Buffer.from(cleaned, 'base64');
    if (!buf.length) throw new Error('无效的图片 Base64 数据');
    if (buf.length > MAX_IMAGE_BYTES) {
      throw new Error(`上传图片太大 (${(buf.length / 1048576).toFixed(1)} MB)，上限 20 MB`);
    }
    const ext = inferImageExt(args.filename || '', mime);
    const tmpFile = path.join(os.tmpdir(), `agy-rv-upload-${Date.now()}-${Math.random().toString(16).slice(2)}${ext}`);
    fs.writeFileSync(tmpFile, buf);
    return { inputType: 'base64', filePath: tmpFile, bytes: buf.length, tempFile: tmpFile };
  }

  if (rawUrl) {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error(`无效的图片 URL: ${rawUrl}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`仅支持 http/https 图片 URL: ${parsed.protocol}`);
    }
    if (isDisallowedHostname(parsed.hostname)) {
      throw new Error(`禁止访问内网或回环地址: ${parsed.hostname}`);
    }
    const ext = inferImageExt(parsed.pathname, '');
    const tmpFile = path.join(os.tmpdir(), `agy-rv-url-${Date.now()}-${Math.random().toString(16).slice(2)}${ext}`);
    const dlArgs = ['-s', '-S', '-L', '--max-filesize', String(MAX_IMAGE_BYTES), '-m', '30', '-A', REVERSE_UA];
    if (creds.proxy) dlArgs.push('-x', creds.proxy);
    dlArgs.push('-o', tmpFile, rawUrl);
    const r = await runCurl(dlArgs, 35000);
    if (r.code !== 0 || !fs.existsSync(tmpFile)) {
      try {
        fs.unlinkSync(tmpFile);
      } catch {}
      throw new Error(`下载图片失败: ${redactSecrets(r.err || r.out || `curl exit ${r.code}`, creds).slice(0, 200)}`);
    }
    const stat = fs.statSync(tmpFile);
    if (stat.size <= 0 || stat.size > MAX_IMAGE_BYTES) {
      try {
        fs.unlinkSync(tmpFile);
      } catch {}
      throw new Error(`下载图片大小异常 (${stat.size} bytes)`);
    }
    return { inputType: 'url', filePath: tmpFile, bytes: stat.size, tempFile: tmpFile };
  }

  throw new Error('reverse 模式需要提供 imagePath、imageUrl 或 imageBase64');
}

async function reverseSauceNao(filePath, creds, timeoutMs) {
  const apiKey = creds.saucenaoApiKey;
  const timeoutSec = Math.max(10, Math.floor(timeoutMs / 1000));
  const args = [
    ...baseCurlArgs({ proxy: creds.proxy, timeoutSec, referer: 'https://saucenao.com/' }),
    '-F',
    `file=@${filePath}`,
    '-F',
    'db=999',
    '-F',
    `output_type=${apiKey ? '2' : '0'}`,
  ];
  if (apiKey) args.push('-F', `api_key=${apiKey}`);
  args.push('https://saucenao.com/search.php');

  const t0 = Date.now();
  const { code, out, err } = await runCurl(args, timeoutMs);
  const ms = Date.now() - t0;
  if (code !== 0) {
    return {
      engine: 'saucenao',
      ok: false,
      ms,
      status: code,
      error: redactSecrets(err || out || `curl exit ${code}`, creds).slice(0, 200),
    };
  }

  if (apiKey) {
    const json = parseJsonLoose(out);
    if (json && Array.isArray(json.results)) {
      if (json.header && Number(json.header.status) < 0) {
        return {
          engine: 'saucenao',
          ok: false,
          ms,
          status: json.header.status,
          error: redactSecrets(String(json.header.message || 'SauceNAO API error'), creds).slice(0, 200),
        };
      }
      const hits = json.results
        .map((r) => {
          const sim = Number(r?.header?.similarity || 0);
          const d = r?.data || {};
          const urls = Array.isArray(d.ext_urls) ? d.ext_urls : [];
          const artist =
            d.member_name || d.author_name || (Array.isArray(d.creator) ? d.creator.join(', ') : d.creator) || '';
          const title = d.title || d.source || r?.header?.index_name || null;
          return {
            score: sim,
            url: urls[0] || null,
            title: title ? String(title).replace(/\s+/g, ' ').trim().slice(0, 120) : null,
            preview: r?.header?.thumbnail || null,
            tags: [],
            artist: String(artist || '').slice(0, 80),
          };
        })
        .filter((h) => h.score > 0)
        .sort((a, b) => b.score - a.score);
      return { engine: 'saucenao', ok: true, mode: 'json_api', ms, count: hits.length, hits: hits.slice(0, 8) };
    }
  }

  const blocks = String(out).split('<div class="resultcontent').slice(1);
  const hits = [];
  for (const b of blocks) {
    const sim = Number((b.match(/(\d{1,3}\.\d{1,2})\s*%/) || [])[1] || 0);
    if (!sim) continue;
    const title = (b.match(/class="resulttitle"[\s\S]*?<strong>([\s\S]*?)<\/strong>/) || [])[1];
    const links = [...b.matchAll(/href="(https?:\/\/[^"]+)"/g)]
      .map((m) => m[1])
      .filter((u) => !/saucenao\.com/.test(u));
    hits.push({
      score: sim,
      url: links[0] || null,
      title: title ? title.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) : null,
      tags: [],
      artist: '',
    });
  }
  hits.sort((a, b) => b.score - a.score);
  return { engine: 'saucenao', ok: true, mode: 'html_fallback', ms, count: hits.length, hits: hits.slice(0, 8) };
}

function mapIqdbHits(site, data) {
  const host = site === 'danbooru' ? 'danbooru.donmai.us' : 'e621.net';
  return data.slice(0, 8).map((it) => {
    const raw = it.post || {};
    const p = raw.posts || raw;
    const t = p.tags || {};
    const tags = [].concat(t.artist || [], t.character || [], t.species || []).slice(0, 8);
    const postId = p.id || it.post_id;
    return {
      score: Number(it.score) || 0,
      url: postId ? `https://${host}/posts/${postId}` : null,
      preview: (p.preview && p.preview.url) || p.preview_file_url || (p.file && p.file.url) || null,
      width: (p.file && p.file.width) || p.image_width || null,
      height: (p.file && p.file.height) || p.image_height || null,
      tags,
      artist: Array.isArray(p.tag_string_artist)
        ? p.tag_string_artist.join(' ')
        : p.tag_string_artist || tags.slice(0, 1).join(''),
    };
  });
}

async function reverseIqdbOnce(site, filePath, creds, timeoutMs, useAuth) {
  const host = site === 'danbooru' ? 'danbooru.donmai.us' : 'e621.net';
  const url = `https://${host}/iqdb_queries.json`;
  const timeoutSec = Math.max(10, Math.floor(timeoutMs / 1000));
  const args = [...baseCurlArgs({ proxy: creds.proxy, timeoutSec, referer: `https://${host}/iqdb_queries` })];
  if (useAuth) {
    if (site === 'danbooru' && creds.danbooruLogin && creds.danbooruApiKey) {
      args.push('-u', `${creds.danbooruLogin}:${creds.danbooruApiKey}`);
    } else if (site === 'e621' && creds.e621Login && creds.e621ApiKey) {
      args.push('-u', `${creds.e621Login}:${creds.e621ApiKey}`);
    }
  }
  args.push('-F', `file=@${filePath}`, url);

  const t0 = Date.now();
  const { code, out, err } = await runCurl(args, timeoutMs);
  const ms = Date.now() - t0;
  if (code !== 0) {
    return {
      engine: site,
      ok: false,
      ms,
      status: code,
      error: redactSecrets(err || out || `curl exit ${code}`, creds).slice(0, 200),
    };
  }
  const data = parseJsonLoose(out);
  if (!Array.isArray(data)) {
    const msg =
      data && (data.message || data.error)
        ? String(data.message || data.error)
        : String(out || '').slice(0, 180);
    return {
      engine: site,
      ok: false,
      ms,
      status: data?.success === false ? 401 : 'non-array',
      error: redactSecrets(msg, creds),
    };
  }
  const hits = mapIqdbHits(site, data);
  return { engine: site, ok: true, authed: Boolean(useAuth), ms, count: hits.length, hits };
}

async function reverseIqdb(site, filePath, creds, timeoutMs) {
  const hasAuth =
    site === 'danbooru'
      ? Boolean(creds.danbooruLogin && creds.danbooruApiKey)
      : Boolean(creds.e621Login && creds.e621ApiKey);
  const res = await reverseIqdbOnce(site, filePath, creds, timeoutMs, hasAuth);
  if (!res.ok && site === 'e621' && hasAuth) {
    const retry = await reverseIqdbOnce(site, filePath, creds, timeoutMs, false);
    if (retry.ok) return { ...retry, fallbackAnonymous: true };
  }
  return res;
}

async function reverseBing(filePath, creds, timeoutMs) {
  if (!fs.existsSync(IMGSEARCH_CLI)) {
    return { engine: 'bing', ok: false, error: `imgsearch CLI not found at ${IMGSEARCH_CLI}` };
  }
  const t0 = Date.now();
  return new Promise((resolve) => {
    const outFile = path.join(os.tmpdir(), `agy-bingrv-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
    const errFile = `${outFile}.err`;
    const fd = fs.openSync(outFile, 'w');
    const errFd = fs.openSync(errFile, 'w');
    let settled = false;
    const cleanup = () => {
      try {
        fs.closeSync(fd);
      } catch {}
      try {
        fs.closeSync(errFd);
      } catch {}
      try {
        fs.unlinkSync(outFile);
      } catch {}
      try {
        fs.unlinkSync(errFile);
      } catch {}
    };
    let cp;
    try {
      cp = spawn(process.execPath, [IMGSEARCH_CLI, 'reverse', filePath, '--engines', 'bing'], {
        windowsHide: true,
        stdio: ['ignore', fd, errFd],
        env: {
          ...process.env,
          ...(creds.proxy ? { HTTPS_PROXY: creds.proxy, HTTP_PROXY: creds.proxy } : {}),
        },
      });
    } catch (e) {
      cleanup();
      resolve({ engine: 'bing', ok: false, ms: Date.now() - t0, error: redactSecrets(e.message || e, creds) });
      return;
    }
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        cp.kill();
      } catch {}
      cleanup();
      resolve({ engine: 'bing', ok: false, ms: Date.now() - t0, error: `bing reverse timed out after ${timeoutMs}ms` });
    }, timeoutMs);
    timer.unref?.();
    cp.on('close', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let txt = '';
      let errTxt = '';
      try {
        txt = fs.readFileSync(outFile, 'utf8');
      } catch {}
      try {
        errTxt = fs.readFileSync(errFile, 'utf8');
      } catch {}
      cleanup();
      const data = parseJsonLoose(txt);
      const e = data?.engines?.bing || null;
      if (!e) {
        const tail = String(errTxt || '').trim().split('\n').slice(-2).join(' / ');
        resolve({
          engine: 'bing',
          ok: false,
          ms: Date.now() - t0,
          error: redactSecrets(`未获取到 Bing 结果${tail ? `：${tail.slice(-160)}` : ''}`, creds),
        });
        return;
      }
      const hits = (Array.isArray(e.pages) ? e.pages : []).slice(0, 8).map((u, i) => ({
        score: 100 - i * 5,
        url: u,
        title: null,
        tags: [],
        artist: '',
      }));
      resolve({ engine: 'bing', ok: true, ms: Date.now() - t0, count: hits.length, upload: e.upload || null, hits });
    });
  });
}

export async function runReverseImageSearch(args = {}, customSettings = null) {
  const creds = resolveUnifiedImageCredentials(customSettings);
  const timeoutMs = Math.max(5000, Math.min(120000, Number(args.timeoutMs) || 35000));
  const minScoreRaw = Number(args.minScore);
  const minScore = Number.isFinite(minScoreRaw) ? minScoreRaw : creds.minScore;

  let rawEngines = args.engines;
  if (typeof rawEngines === 'string') {
    rawEngines = rawEngines
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  }
  const engines = (Array.isArray(rawEngines) && rawEngines.length ? rawEngines : REVERSE_ENGINES)
    .map((x) => String(x).trim().toLowerCase())
    .filter((x) => REVERSE_ENGINES.includes(x));
  if (!engines.length) {
    throw new Error(`无有效以图搜图引擎，可选: ${REVERSE_ENGINES.join(', ')}`);
  }

  let resolvedInput;
  try {
    resolvedInput = await resolveReverseInputFile(args, creds);
  } catch (err) {
    return {
      ok: false,
      mode: 'reverse',
      error: redactSecrets(err instanceof Error ? err.message : String(err), creds),
      credentials: getMaskedCredentialStatus(creds),
    };
  }

  const results = [];
  let booruCount = 0;
  try {
    for (const eng of engines) {
      if ((eng === 'e621' || eng === 'danbooru') && booruCount > 0) {
        await new Promise((r) => setTimeout(r, 1200));
      }
      try {
        if (eng === 'saucenao') {
          results.push(await reverseSauceNao(resolvedInput.filePath, creds, timeoutMs));
        } else if (eng === 'bing') {
          results.push(await reverseBing(resolvedInput.filePath, creds, timeoutMs));
        } else {
          booruCount += 1;
          results.push(await reverseIqdb(eng, resolvedInput.filePath, creds, timeoutMs));
        }
      } catch (err) {
        results.push({
          engine: eng,
          ok: false,
          error: redactSecrets(err instanceof Error ? err.message : String(err), creds),
        });
      }
    }
  } finally {
    if (resolvedInput.tempFile) {
      try {
        fs.unlinkSync(resolvedInput.tempFile);
      } catch {}
    }
  }

  const good = [];
  for (const r of results) {
    if (!r.ok || !Array.isArray(r.hits)) continue;
    for (const h of r.hits) {
      if (Number(h.score) >= minScore) {
        good.push({ ...h, engine: r.engine });
      }
    }
  }
  good.sort((a, b) => Number(b.score || 0) - Number(a.score || 0));

  return {
    ok: results.some((r) => r.ok),
    mode: 'reverse',
    inputType: resolvedInput.inputType,
    file: path.basename(resolvedInput.filePath),
    bytes: resolvedInput.bytes,
    minScore,
    engines: results,
    matched: good.length,
    best: good[0] || null,
    hits: good.slice(0, 12),
    credentials: getMaskedCredentialStatus(creds),
  };
}

export async function getImageMergeSources(customSettings = null) {
  const creds = resolveUnifiedImageCredentials(customSettings);
  const masked = getMaskedCredentialStatus(creds);
  const mergeScriptExists = fs.existsSync(MERGE_CLI);
  const base = {
    mergeScriptExists,
    animeEngines: ['anime', 'moe', 'booru', 'furry'],
    photoEngines: ['auto', 'intl', 'cc', 'both', 'icons'],
    reverse: {
      engines: REVERSE_ENGINES,
      ...masked,
    },
  };
  if (!mergeScriptExists) {
    return {
      ok: false,
      exists: false,
      cliPath: MERGE_CLI,
      ...base,
      error: 'merge.mjs not found',
    };
  }
  const r = await runMergeCli(['sources'], 30000, customSettings);
  return {
    ok: r.exitCode === 0,
    exists: true,
    cliPath: MERGE_CLI,
    ...base,
    ...(r.json || {}),
    stderr: r.stderr || undefined,
  };
}

export async function runAnimeSearch(args = {}, customSettings = null) {
  const query = String(args.query || '').trim();
  if (!query) throw new Error('query is required for anime_search');
  const count = Math.max(1, Math.min(40, Number(args.count ?? args.n) || 6));
  const outDir = resolveSafeOutputDir(args.outDir || args.out, DEFAULT_CHAR_REF_ROOT, query);

  const cliArgs = ['anime', query, '--n', String(count), '--out', outDir];
  if (args.rating) cliArgs.push('--rating', String(args.rating));
  if (args.tags) cliArgs.push('--tags', String(args.tags));
  if (args.sources) {
    const src = Array.isArray(args.sources) ? args.sources.join(',') : String(args.sources);
    if (src.trim()) cliArgs.push('--sources', src.trim());
  }
  if (args.engine) cliArgs.push('--engine', String(args.engine));
  if (args.minPixels && Number(args.minPixels) > 0) cliArgs.push('--min-pixels', String(Number(args.minPixels)));
  if (args.noAI || args.noai) cliArgs.push('--noai');

  const r = await runMergeCli(cliArgs, Number(args.timeoutMs) || 180000, customSettings);
  return {
    ...(r.json || { ok: false, mode: 'anime', query, dir: outDir, count: 0, files: [] }),
    exitCode: r.exitCode,
    stderr: r.stderr ? r.stderr.slice(-800) : undefined,
  };
}

export async function runPhotoSearch(args = {}, customSettings = null) {
  const query = String(args.query || '').trim();
  if (!query) throw new Error('query is required for photo_search');
  const count = Math.max(1, Math.min(40, Number(args.count ?? args.n) || 8));
  const outDir = resolveSafeOutputDir(args.outDir || args.dir || args.out, DEFAULT_PHOTO_ROOT, query);

  const cliArgs = ['photo', query, '--n', String(count), '--dir', outDir];
  if (args.sources) {
    const src = Array.isArray(args.sources) ? args.sources.join(',') : String(args.sources);
    if (src.trim()) cliArgs.push('--sources', src.trim());
  } else if (args.engine) {
    cliArgs.push('--engine', String(args.engine));
  }
  if (args.minPixels !== undefined && args.minPixels !== null && Number(args.minPixels) >= 0) {
    cliArgs.push('--min-pixels', String(Number(args.minPixels)));
  }
  if (args.collection) cliArgs.push('--collection', String(args.collection));
  if (args.color) cliArgs.push('--color', String(args.color));

  const r = await runMergeCli(cliArgs, Number(args.timeoutMs) || 180000, customSettings);
  return {
    ...(r.json || { ok: false, mode: 'photo', query, dir: outDir, count: 0, files: [] }),
    exitCode: r.exitCode,
    stderr: r.stderr ? r.stderr.slice(-800) : undefined,
  };
}

/**
 * Single unified entry point dispatching anime / photo / reverse / sources search modes.
 */
export async function runUnifiedImageSearch(args = {}, customSettings = null) {
  const rawMode = String(args.mode || '').trim().toLowerCase();
  const hasReverseInput = Boolean(
    args.imagePath || args.filePath || args.path || args.imageUrl || args.url || args.imageBase64 || args.base64,
  );
  const mode = rawMode || (hasReverseInput ? 'reverse' : args.query ? 'anime' : 'sources');

  if (mode === 'sources' || mode === 'status') {
    return getImageMergeSources(customSettings);
  }
  if (mode === 'reverse' || mode === 'rev' || mode === 'iqdb' || mode === 'saucenao') {
    return runReverseImageSearch(args, customSettings);
  }
  if (mode === 'photo' || mode === 'stock' || mode === 'icon' || mode === 'icons') {
    return runPhotoSearch(args, customSettings);
  }
  if (mode === 'anime' || mode === 'booru' || mode === 'furry' || mode === 'char' || mode === 'character') {
    return runAnimeSearch(args, customSettings);
  }
  throw new Error(`Unsupported image_search mode: ${mode} (expected anime | photo | reverse | sources)`);
}
