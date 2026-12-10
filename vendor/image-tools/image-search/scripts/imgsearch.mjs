#!/usr/bin/env node
/**
 * imgsearch.mjs —— 聚合搜图 CLI（文字搜图 + 以图搜图 + 角色 tag 反查）
 *
 * 设计原则：独立单文件 CLI 实现，上游调用方通过 spawn + JSON 通信，不复制源站逻辑。
 *
 * v1.1（2026-11-08）核心修复：
 *   1. 所有 HTTP 都拿得到状态码。非 2xx / 连不上 / 解析失败 **一律进 errors**，
 *      再也不允许「0 候选 + errors: []」这种静默失败（旧版 curl 只读 stdout，
 *      401/403 的响应体被当成「没图」，调用方无法区分「没图」和「被挡」）。
 *   2. e621 认证失效自动降级：带 key 401 时退回匿名并 warn（旧版 401 直接变 0 结果）。
 *   3. booru 查询先做 tag 反查：中文/罗马字 → 本地 CSV（danbooru_character.csv /
 *      e621_character.csv）→ 规范 tag，再按「单 tag → 组合 tag」逐个试。
 *   4. 网页源（360/百度/Bing）按标题/域名打分，攻略/视频/下载页降权，画站加权。
 *   5. 结果去重（URL + 内容 md5）、来源标注、--no-web 纯 booru 模式。
 *
 * 输出：stdout 只有 JSON（给桥接/agent 解析），进度写 stderr。
 * 退出码：0 有图；3 无图但给出了原因（errors/diagnosis 非空）；1 参数错误。
 *
 * 用法：
 *   node imgsearch.mjs text "<关键词>" [--n 6] [--engine auto|booru|web|anime|furry|all|e621|konachan|yande|bing|baidu|so360|duitang|huaban|pixiv|wallhaven]
 *                                  [--lang auto|zh|en|ja] [--out 目录] [--min-pixels n]
 *                                  [--q-web "给网页源的人话"] [--tags "tag1 tag2"] [--no-web] [--rating s|q|e|any] [--noai]
 *   node imgsearch.mjs reverse <本地图片|url> [--engines bing,e621,saucenao] [--out 目录]
 *   node imgsearch.mjs tags "<角色名>"                          # 只查本地 CSV，不发请求
 *   node imgsearch.mjs char "<角色名>" [--learn] [--ref 3]       # 转给 comfy 技能的 chars
 *   node imgsearch.mjs sources [--probe]                        # 列出可用源（--probe 联网探活）
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = path.dirname(HERE);

// ── 统一凭据/代理 ─────────────────────────────────────────────────────────────
const DATA_ROOT = process.env.AGY_ART_STUDIO_DATA || process.env.PORTABLE_DATA_DIR || path.join(os.homedir(), '.art-studio');
const SECRETS_FILE = process.env.BOORU_SECRETS || path.join(DATA_ROOT, 'secrets', 'booru.json');
function secrets() {
  try { return JSON.parse(fs.readFileSync(SECRETS_FILE, 'utf8')); } catch { return {}; }
}
const SEC = secrets();
// 代理优先级：IMGSEARCH_PROXY（显式，'none'/'off' = 强制直连）> booru.json 的 proxy > 环境代理
function pickProxy() {
  const env = String(process.env.IMGSEARCH_PROXY ?? '').trim();
  if (/^(none|off|-|direct)$/i.test(env)) return '';
  if (env) return env;
  return String(SEC.proxy || process.env.HTTPS_PROXY || process.env.https_proxy || '');
}
const PROXY = pickProxy();
const UA = process.env.IMGSEARCH_UA || 'agy-art-studio-imgsearch/1.1';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const RAW_E621_AUTH = (SEC.e621 && SEC.e621.login && SEC.e621.apiKey)
  ? 'Basic ' + Buffer.from(SEC.e621.login + ':' + SEC.e621.apiKey).toString('base64')
  : '';
let E621_AUTH = RAW_E621_AUTH;           // 认证失效时清空（会话级降级）
let E621_AUTH_FAILED = null;             // 记下失败原因，写进 warnings

// 本地角色 tag 表
const TAG_DIR = process.env.IMGSEARCH_TAG_DIR || path.join(SKILL_DIR, 'tags');
const CHAR_CSV = {
  e621: { file: path.join(TAG_DIR, 'e621_character.csv') },
  danbooru: { file: path.join(TAG_DIR, 'danbooru_character.csv') }
};
const ALIAS_FILE = process.env.IMGSEARCH_ALIAS || path.join(SKILL_DIR, 'tags', 'zh-alias.json');

const WARNINGS = [];
function log(m) { process.stderr.write(String(m) + '\n'); }
function warn(m) { WARNINGS.push(String(m)); log('⚠ ' + m); }
function die(msg, hint) {
  process.stderr.write('✖ ' + msg + (hint ? '\n  ' + hint : '') + '\n');
  console.log(JSON.stringify({ ok: false, error: msg, hint: hint || null, errors: [{ stage: 'args', error: msg }] }, null, 2));
  process.exit(1);
}

// ── HTTP：状态码优先 ──────────────────────────────────────────────────────────
const MARK = '\n@@HTTPCODE@@';
const cleanCurlErr = (s) => String(s || '').replace(/^curl:\s*\(\d+\)\s*/i, '').replace(/\s+/g, ' ').trim();

/** 一次 curl。返回 {code, body, err, ms}；code=0 表示没拿到 HTTP 响应（连不上/超时/TLS）。 */
// e621 官方硬限速 2 req/s（超了直接 503），官方建议长期不超过 1 req/s → 同一 host 之间至少隔 RATE_MS
const RATE_MS = { 'e621.net': 700, 'danbooru.donmai.us': 500, 'konachan.net': 400, 'yande.re': 400 };
const lastHit = new Map();
function sleepMs(ms) {
  if (!(ms > 0)) return;
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* 不支持就跳过 */ }
}
function throttle(url) {
  let host = '';
  try { host = new URL(url).host; } catch { return; }
  const gap = RATE_MS[host];
  if (!gap) return;
  const prev = lastHit.get(host) || 0;
  const wait = prev + gap - Date.now();
  if (wait > 0) sleepMs(wait);
  lastHit.set(host, Date.now());
}

function curlRaw(url, o = {}) {
  throttle(url);
  const timeout = Number(o.timeout || 45);
  const proxy = o.proxy === undefined ? PROXY : o.proxy;   // null/'' = 直连
  const args = ['-sS', '--max-time', String(timeout), '-A', o.ua || UA];
  if (proxy) args.push('-x', proxy);
  if (o.accept) args.push('-H', 'accept: ' + o.accept);
  if (o.referer) args.push('-e', o.referer);
  if (o.method === 'POST') args.push('-X', 'POST');
  if (o.form) for (const f of o.form) args.push('-F', f);
  if (o.auth) {
    if (!E621_AUTH) return { code: 0, body: '', err: '未配置 e621 凭据（booru.json 的 e621.login/apiKey）', ms: 0 };
    args.push('-H', 'authorization: ' + E621_AUTH);
  }
  args.push('-w', MARK + '%{http_code}');
  args.push(url);
  const t0 = Date.now();
  let stdout = '';
  let stderr = '';
  try {
    stdout = execFileSync('curl.exe', args, { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
  } catch (e) {
    stdout = String(e.stdout || '');
    stderr = String(e.stderr || e.message || '');
  }
  const i = stdout.lastIndexOf(MARK);
  let code = 0;
  let body = stdout;
  if (i >= 0) { code = Number(stdout.slice(i + MARK.length).trim()) || 0; body = stdout.slice(0, i); }
  let err = cleanCurlErr(stderr);
  if (!code && !err) err = '连接失败（curl 没拿到 HTTP 响应）';
  return { code, body, err, ms: Date.now() - t0 };
}

/** 代理失败（连不上）时自动直连重试一次，记一笔说明。 */
function curlSmart(url, o = {}) {
  const r = curlRaw(url, o);
  if (r.code !== 0) return r;
  const r2 = curlRaw(url, { ...o, proxy: null, timeout: Math.max(20, Number(o.timeout || 45)) });
  if (r2.code !== 0) {
    return { ...r2, note: '代理失败已改直连' };
  }
  return r;  // 直连也不行，把代理那次的原因报出去
}

function head200(s, n = 200) { return String(s || '').replace(/\s+/g, ' ').slice(0, n); }

/** 拿 JSON；非 2xx / 解析失败都返回 {ok:false, reason}，调用方负责塞 errors。 */
function httpJson(url, o = {}) {
  const r = curlSmart(url, { accept: 'application/json', ...o });
  if (r.code === 0) return { ok: false, kind: 'transport', code: 0, reason: r.err || '连接失败', raw: r };
  if (r.code !== 200) {
    const hint = r.code === 403 && /just a moment|cloudflare|cf-mitigated|challenge/i.test(r.body) ? '（Cloudflare 人机验证）'
      : r.code === 503 && /downbooru|maintenance/i.test(r.body) ? '（站点维护 Downbooru）'
        : r.code === 401 ? '（认证失败）' : '';
    return { ok: false, kind: 'http', code: r.code, reason: `HTTP ${r.code}${hint}：${head200(r.body)}`, raw: r };
  }
  const s = String(r.body || '').trim();
  if (!s) return { ok: false, kind: 'parse', code: 200, reason: '响应为空', raw: r };
  try { return { ok: true, json: JSON.parse(s), code: 200, raw: r }; } catch { /* fallthrough */ }
  const i = s.search(/[[{]/);
  if (i >= 0) { try { return { ok: true, json: JSON.parse(s.slice(i)), code: 200, raw: r }; } catch { /* ignore */ } }
  return { ok: false, kind: 'parse', code: 200, reason: '响应不是 JSON：' + head200(s, 160), raw: r };
}

function httpText(url, o = {}) {
  const r = curlSmart(url, { accept: 'text/html', ua: BROWSER_UA, ...o });
  if (r.code === 0) return { ok: false, kind: 'transport', code: 0, reason: r.err || '连接失败' };
  if (r.code !== 200) return { ok: false, kind: 'http', code: r.code, reason: `HTTP ${r.code}：${head200(r.body)}` };
  return { ok: true, text: r.body, code: 200 };
}

// HTML 实体还原（Bing 的 murl 里常带 &amp; / \u0026，不还原就下成 84 字节的碎图）
function unescapeUrl(u) {
  return String(u || '')
    .replace(/&amp;/g, '&').replace(/&#38;/g, '&').replace(/\\u0026/g, '&')
    .replace(/&quot;/g, '"').replace(/\\\//g, '/');
}

/** 读图片尺寸（PNG/JPEG/WebP/GIF），读不出返回 null。 */
function imageSize(buf) {
  if (!buf || buf.length < 16) return null;
  try {
    if (buf[0] === 0x89 && buf[1] === 0x50) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') {
      const t = buf.slice(12, 16).toString('ascii');
      if (t === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (t === 'VP8L') { const b = buf.readUInt32LE(21); return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 }; }
      if (t === 'VP8X') return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1];
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
        const len = buf.readUInt16BE(i + 2);
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
    }
  } catch { /* ignore */ }
  return null;
}

/** 下载一张图。返回 {bytes, width, height, md5}；失败抛异常（带原因）。 */
function download(url, file, { referer = null, ua = BROWSER_UA, auth = false, minPx = 0 } = {}) {
  const args = ['-sS', '-L', '--max-time', '90', '-A', ua];
  if (PROXY) args.push('-x', PROXY);
  args.push('-o', file, '-w', MARK + '%{http_code}');
  if (referer) args.push('-e', referer);
  if (auth && E621_AUTH) args.push('-H', 'authorization: ' + E621_AUTH);
  args.push(unescapeUrl(url));
  let out = '';
  let err = '';
  try { out = execFileSync('curl.exe', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }); }
  catch (e) { out = String(e.stdout || ''); err = cleanCurlErr(e.stderr || ''); }
  const i = String(out).lastIndexOf(MARK);
  const code = i >= 0 ? Number(String(out).slice(i + MARK.length).trim()) || 0 : 0;
  if (code === 0) throw new Error('下载失败（连不上）' + (err ? '：' + err : ''));
  if (code !== 200 && code !== 206) throw new Error(`下载失败 HTTP ${code}`);
  if (!fs.existsSync(file)) throw new Error('下载后没有文件');
  const buf = fs.readFileSync(file);
  // 小于 4KB 基本是占位图/错误页（Bing 常给 84 字节的碎图）
  if (buf.length < 4096) { try { fs.unlinkSync(file); } catch {} throw new Error('下载到碎图（' + buf.length + ' 字节）'); }
  const head = buf.slice(0, 400).toString('utf8').trim().toLowerCase();
  if (head.startsWith('<!doctype') || head.startsWith('<html')) {
    try { fs.unlinkSync(file); } catch {}
    throw new Error('下载到 HTML 页面而不是图片（防盗链/404 页）');
  }
  const dim = imageSize(buf);
  if (minPx && dim && Math.max(dim.w, dim.h) < minPx) {
    try { fs.unlinkSync(file); } catch {}
    throw new Error(`尺寸不足（${dim.w}×${dim.h} < ${minPx}）`);
  }
  return {
    bytes: buf.length,
    width: dim && dim.w, height: dim && dim.h,
    md5: crypto.createHash('md5').update(buf).digest('hex')
  };
}

// ── 源定义（明确分为两大类：一、二次元/兽人搜图；二、普通搜图[纯海外干净源]）────
export const SOURCES = {
  // 【一、二次元 / 兽人搜图（ACG / Furry）】
  e621: { kind: 'booru', category: 'acg', label: 'e621（兽人为主，带认证）' },
  danbooru: { kind: 'booru', category: 'acg', label: 'Danbooru（二次元主流标签库）' },
  konachan: { kind: 'booru', category: 'acg', label: 'Konachan（动漫壁纸，danbooru 标签）' },
  yande: { kind: 'booru', category: 'acg', label: 'yande.re（动漫高精插画）' },
  rule34: { kind: 'booru', category: 'acg', label: 'Rule34（二次元/同人/成人向标签库）' },
  pixiv: { kind: 'hunt', category: 'acg', label: 'Pixiv（二次元插画主力）' },
  x: { kind: 'x', category: 'acg', label: 'X / Twitter（画师推文配图，走 agent-reach twitter）' },
  // 【二、普通搜图（纯海外无广告图源，已剔除 360/百度/堆糖/花瓣）】
  google: { kind: 'web', category: 'general', label: 'Google Images（海外主力，综合最全）' },
  yandex: { kind: 'hunt', category: 'general', label: 'Yandex Images（海外主力，找高清原图极准）' },
  bing: { kind: 'web', category: 'general', label: 'Bing Images（国际通用，关键词准）' },
  duckduckgo: { kind: 'hunt', category: 'general', label: 'DuckDuckGo Images（海外无广告通用搜图）' },
  wallhaven: { kind: 'hunt', category: 'general', label: 'Wallhaven（高清摄影/壁纸）' },
  wikimedia: { kind: 'hunt', category: 'general', label: 'Wikimedia Commons（学术/百科高清免版权图）' },
  openverse: { kind: 'hunt', category: 'general', label: 'Openverse（海外 CC 开源摄影素材）' }
};

const PRESETS = {
  // ── 第一类：二次元 / 兽人搜图 ──
  acg: ['pixiv', 'konachan', 'yande', 'e621', 'rule34'],
  anime: ['pixiv', 'konachan', 'yande', 'danbooru'],
  booru: ['e621', 'konachan', 'yande', 'danbooru', 'rule34'],
  furry: ['e621', 'rule34'],
  r34: ['rule34', 'e621'],
  // ── 第二类：普通搜图（纯海外干净源：Google + Yandex + Bing + DuckDuckGo + Wallhaven）──
  general: ['google', 'yandex', 'bing', 'duckduckgo', 'wallhaven'],
  web: ['google', 'yandex', 'bing', 'duckduckgo'],
  // ── 混合默认 ──
  auto: ['e621', 'konachan', 'google', 'yandex'],
  all: ['pixiv', 'e621', 'konachan', 'yande', 'rule34', 'google', 'yandex', 'bing', 'duckduckgo']
};

// 桥接会传 hunt 插件的组合源名（intl/cc/moe/all…）：本脚本不认识，原样转给 hunt CLI
const HUNT_PASSTHROUGH = new Set(['both', 'intl', 'cc', 'moe', 'duckduckgo', 'ddg', 'yandex', 'openverse', 'wikimedia', 'safebooru', 'icons', 'all_hunt']);

// ── 中文/罗马字 → booru tag 反查 ─────────────────────────────────────────────
const FALLBACK_ALIAS = {
  characters: {
    布莱泽: { e621: 'blaidd_(elden_ring)', danbooru: 'blaidd_the_half-wolf', series: 'elden ring', aliases: ['半狼', '狼哥'] },
    塞特: { e621: 'seth_(tas)', danbooru: 'seth_(tas)', series: 'tokyo afterschool summoners' }
  },
  series: { 艾尔登法环: 'elden ring', 老头环: 'elden ring' },
  terms: { 兽人: 'anthro', 福瑞: 'anthro', 狼: 'wolf', 龙: 'dragon', 骑士: 'knight', 插画: 'illustration', 壁纸: 'wallpaper', 男: 'male', 女: 'female' },
  ignore: ['的', '图', '图片', '找', '搜'],
  webJunk: ['攻略', '支线', '流程', '解说', '实况', '视频', '下载', '修改器', '百科']
};
let ALIAS = null;
function alias() {
  if (ALIAS) return ALIAS;
  let j = null;
  try { j = JSON.parse(fs.readFileSync(ALIAS_FILE, 'utf8')); } catch { /* 缺文件用兜底 */ }
  ALIAS = {
    characters: { ...FALLBACK_ALIAS.characters, ...((j && j.characters) || {}) },
    series: { ...FALLBACK_ALIAS.series, ...((j && j.series) || {}) },
    terms: { ...FALLBACK_ALIAS.terms, ...((j && j.terms) || {}) },
    ignore: new Set([...(FALLBACK_ALIAS.ignore || []), ...((j && j.ignore) || [])]),
    webJunk: [...new Set([...(FALLBACK_ALIAS.webJunk || []), ...((j && j.webJunk) || [])])]
  };
  return ALIAS;
}

/** 极简 CSV 解析：支持双引号包裹和 "" 转义（与 comfy.mjs 同一套口径）。 */
function csvFields(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

const CSV_MEMO = new Map();
const cmpTag = (s) => String(s || '').toLowerCase().replace(/[-_\s]+/g, '_').replace(/^_+|_+$/g, '');
/** 载入（并缓存）某个家族的角色表；失败返回 {error}。 */
function csvRows(family) {
  const def = CHAR_CSV[family];
  if (!def || !fs.existsSync(def.file)) return { error: '缺表：' + (def ? def.file : family) };
  let rows = CSV_MEMO.get(family);
  if (rows) return { rows };
  const t0 = Date.now();
  rows = [];
  let text = '';
  try { text = fs.readFileSync(def.file, 'utf8'); } catch (e) { return { error: '读不了 ' + def.file + '：' + e.message }; }
  const lines = text.split('\n');
  const head = csvFields(lines[0] || '');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.length < 3) continue;
    const f = csvFields(line);
    const row = {};
    for (let k = 0; k < head.length; k++) row[head[k]] = f[k];
    if (!row.character) continue;
    rows.push({
      character: row.character,
      copyright: row.copyright || '',
      trigger: row.trigger || '',
      coreTags: row.core_tags || '',
      count: Number(row.count || 0),
      solo: Number(row.solo_count || 0),
      url: row.url || ''
    });
  }
  CSV_MEMO.set(family, rows);
  log(`  · 载入 ${family} 角色表 ${rows.length} 行（${Date.now() - t0}ms）`);
  return { rows };
}

/** 作品名反查：整句（空格→下划线）命中 CSV 的 copyright 列 → 认成系列 tag，不往下当角色名猜。 */
function lookupSeries(name, family) {
  const got = csvRows(family);
  if (got.error) return { error: got.error };
  const q = cmpTag(name);
  if (!q) return { error: '空名字' };
  const hit = got.rows.filter((r) => cmpTag(r.copyright) === q);
  if (!hit.length) return { error: `本地 ${family} 表里没有作品「${name}」` };
  hit.sort((a, b) => b.count - a.count);
  return { copyright: hit[0].copyright, count: hit[0].count, sample: hit[0].character };
}

/** 从角色 CSV 里按名字找最匹配的一行。name 会被规范化成小写、空格→下划线。 */
/** 角色名全表 Set（每族只建一次）。用来判断「一张图里出现了几个角色」——群像图当参考图没用。 */
const CHAR_NAME_SETS = {};
function charNameSet(family) {
  if (CHAR_NAME_SETS[family]) return CHAR_NAME_SETS[family];
  const got = csvRows(family);
  const s = new Set();
  if (!got.error) for (const r of got.rows) s.add(String(r.character || '').toLowerCase());
  CHAR_NAME_SETS[family] = s;
  return s;
}

function lookupCharacter(name, family, { minCount = 0 } = {}) {  const got = csvRows(family);
  if (got.error) return { error: got.error };
  const rows = got.rows;
  const norm = String(name || '').toLowerCase().trim().replace(/[\s]+/g, '_').replace(/^_+|_+$/g, '');
  if (!norm) return { error: '空名字' };
  // 匹配规则（顺序）：整名相等 → 名字首段相等（blaidd_(elden_ring) 的 blaidd）→ 前缀（blaidd_the_half_wolf）
  // 不再用「角色名里含这个词」的兜底：那会把 elden 匹配到 godfrey_first_elden_lord
  const cmp = (s) => String(s || '').toLowerCase().replace(/[-_\s]+/g, '_').replace(/^_+|_+$/g, '');
  const q = cmp(norm);
  const firstSeg = (ch) => cmp(ch).split('_(')[0];
  const exacts = rows.filter((r) => cmp(r.character) === q);
  const segs = rows.filter((r) => firstSeg(r.character) === q);
  const prefs = rows.filter((r) => cmp(r.character).startsWith(q + '_'));
  const minC = Math.max(0, Number(minCount) || 0);
  const pool = (exacts.length ? exacts : segs.length ? segs : prefs).filter((r) => r.count >= minC);
  if (!pool.length) return { error: `本地 ${family} 表里没有「${name}」（试过整名/首段/前缀；确认拼写或用 --tags 直接给 tag）` };
  pool.sort((a, b) => (cmp(a.character) === q ? 1 : 0) - (cmp(b.character) === q ? 1 : 0) || b.count - a.count);
  return { row: pool[0], alternatives: pool.slice(1, 4), exact: cmp(pool[0].character) === q };
}

/** 中文关键词 → booru tag 的最小映射（不做全量翻译：词表在 tags/zh-alias.json）。 */
function translateTokens(q) {
  const A = alias();
  const raw = String(q || '').trim();
  const parts = raw.split(/[\s,，、;；/|]+/).map((s) => s.trim()).filter(Boolean);
  const out = { terms: [], charHint: null, seriesHint: null, notes: [] };
  for (const p of parts) {
    const low = p.toLowerCase();
    if (A.ignore.has(p)) continue;
    if (A.characters[p]) { out.charHint = { key: p, ...A.characters[p] }; continue; }
    if (A.series[p]) { out.seriesHint = A.series[p]; continue; }
    if (A.terms[p]) { out.terms.push(A.terms[p]); continue; }
    if (/[\u4e00-\u9fa5]/.test(p)) { out.notes.push(`未收录中文词「${p}」（可加进 ${ALIAS_FILE}）`); continue; }
    out.terms.push(low.replace(/\s+/g, '_'));
  }
  return out;
}

/**
 * 把一句查询解析成「候选 tag 列表」（按优先级排序，逐个试）。
 * family: 'e621' | 'danbooru'
 */
function resolveTags(rawQuery, family, { directTags = null } = {}) {
  const out = { candidates: [], character: null, coreTags: [], notes: [], series: null };

  // 1) --tags 直接给 tag：最高优先，不做任何改写
  if (directTags) {
    const t = String(directTags).trim().replace(/\s+/g, ' ');
    out.candidates.push(t.replace(/ /g, '_').replace(/_\(/g, '_('));  // blaidd_(elden_ring) 保持不变
    out.candidates.push(t);
    out.notes.push('使用 --tags 直接指定的 tag');
    return dedupeKeepOrder(out);
  }

  // 2) 原串本身就是 booru tag（带下划线或括号）
  const looksTag = /_|\(.+\)/.test(rawQuery) && !/[\u4e00-\u9fa5]/.test(rawQuery);

  const tr = translateTokens(rawQuery);
  out.notes.push(...tr.notes);
  if (tr.seriesHint) out.series = tr.seriesHint;

  // 3) 角色反查：先看词表，再查本地 CSV
  let charTag = null;
  let charRow = null;
  if (tr.charHint) {
    charTag = family === 'e621' ? (tr.charHint.e621 || tr.charHint.danbooru) : (tr.charHint.danbooru || tr.charHint.e621);
    out.character = tr.charHint.key;
    if (tr.charHint.series && !out.series) out.series = tr.charHint.series;
  }
  // CSV 反查：拿拉丁词或词表的英文名去查
  const lookups = [];
  if (tr.charHint) lookups.push(String(charTag || '').replace(/_?\(.*\)$/, '').replace(/_/g, ' '));
  for (const t of tr.terms) if (!/^(male|female|anthro|wolf|dragon|knight|illustration|wallpaper|highres|official_art|fanart|concept_art|full_body|portrait|muscular|muscular_male|nude|completely_nude|sword|greatsword|cape|armor|helmet|horn|tail|pointy_ears|scar|demon|angel|robot|mecha|prince|king|soldier|hunter|rogue|priest|mage|warrior|werewolf|canine|dog|fox|cat|tiger|lion|bear|rabbit|deer|horse|bovine|sheep|shark|crocodile|lizard|mouse|leopard)$/.test(t)) lookups.push(t.replace(/_/g, ' '));
  if (!lookups.length && /^[\x20-\x7e()_]+$/.test(rawQuery.trim())) lookups.push(rawQuery.trim());

  const fromHint = !!tr.charHint;
  for (const name of lookups.slice(0, 3)) {
    const r = lookupCharacter(name, family);
    if (r.row) { charRow = r.row; charTag = r.row.character; out.character = out.character || r.row.character; break; }
  }
  // 可信度门槛：本地 CSV 是模糊匹配，很短的词很容易撞到同名的冷门角色。
  // 实测「御坂美琴 对魔铠 AAA」里的 AAA 会撞上 e621 的 aaa_(freedom_planet)（全站 6 张），
  // 一旦当成主角色锁定，后面就会跳过网页源、只发 4 张完全不相关的兽人图。
  // 少于 MIN_CHAR_POSTS 张的一律不算锁定（词表里显式写死的除外）。
  const MIN_CHAR_POSTS = 300;
  if (charRow && !fromHint && Number(charRow.count || 0) < MIN_CHAR_POSTS) {
    out.notes.push(`角色名「${charRow.character}」只有 ${charRow.count} 张，太像误匹配 → 不当角色锁定（确认是它就加 --tags "${charRow.character}"）`);
    charRow = null;
    charTag = null;
    out.character = null;
  }
  if (charRow) {
    out.coreTags = String(charRow.coreTags || '').split(',').map((s) => s.trim()).filter(Boolean);
    out.characterMeta = { tag: charRow.character, copyright: charRow.copyright, count: charRow.count, trigger: charRow.trigger };
  }

  // 4) 组候选
  // booru 的 tag 里多词是下划线（e621 的系列 tag 是 elden_ring 而不是 "elden ring"）
  const normTag = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, '_');
  if (charTag) charTag = normTag(charTag);
  if (out.series) out.series = normTag(out.series);
  const extra = tr.terms.filter((t) => !charTag || !charTag.includes(t));
  const add = (s) => { if (s && s.trim()) out.candidates.push(s.trim()); };

  if (charTag) {
    add(charTag);                                        // ① 单角色 tag，最准
    if (extra.length) add([charTag, ...extra.slice(0, family === 'e621' ? 1 : 2)].join(' '));  // ② 角色 + 一个限定词
    if (out.series) add(out.series);                     // ③ 作品兜底
    if (extra.length) add(extra.slice(0, 2).join(' '));  // ④ 纯关键词兜底
  }
  if (looksTag) out.candidates.unshift(rawQuery.trim().replace(/\s+/g, '_'));  // 原串像 tag，先原样来一发
  if (!out.candidates.length) {
    // 拉丁多词：先试整体作为一个 tag（elden ring → elden_ring），再试多 tag AND
    const asOne = normTag(rawQuery);
    if (asOne && !/[\u4e00-\u9fa5]/.test(asOne)) add(asOne);
    const latin = tr.terms.join(' ');
    if (latin) add(latin);
  }
  return dedupeKeepOrder(out);
}
function dedupeKeepOrder(o) {
  const seen = new Set();
  o.candidates = o.candidates.filter((c) => { const k = c.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  return o;
}

// ── booru 抓取 ───────────────────────────────────────────────────────────────
// e621 / danbooru 的帖子里混着 webm/mp4/swf 动图，参考图用不上 → 直接排除
const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif']);
function itemExt(it) {
  const u = String((it && it.image) || '').split(/[?#]/)[0];
  const m = u.match(/\.([a-z0-9]{2,5})$/i);
  return m ? m[1].toLowerCase() : '';
}
function isImageItem(it) {
  if (it && it.ext) return IMAGE_EXT.has(String(it.ext).toLowerCase());
  const e = itemExt(it);
  return !e || IMAGE_EXT.has(e);
}

function e621Fetch(url, ctx) {
  let r = curlSmart(url, { accept: 'application/json', auth: !!E621_AUTH });
  if (!r.code && !E621_AUTH) r = curlSmart(url, { accept: 'application/json' });
  // 认证失效：e621 会对「给了错 key」直接 401，比不带 key 更糟 → 自动降级匿名
  if (E621_AUTH && (r.code === 401 || (r.code === 403 && /AuthenticationFailure/i.test(r.body)))) {
    E621_AUTH_FAILED = `HTTP ${r.code}：${head200(r.body, 120)}`;
    E621_AUTH = '';
    warn(`e621 认证被拒（${E621_AUTH_FAILED}），已退回匿名访问。凭据在 ${SECRETS_FILE} 的 e621.login / e621.apiKey，去 e621 重新生成 API key 或核对用户名。`);
    r = curlSmart(url, { accept: 'application/json' });
  }
  return r;
}

function e621Posts(tag, n, ctx) {
  const url = `https://e621.net/posts.json?tags=${encodeURIComponent(tag)}&limit=${Math.min(50, Math.max(1, n))}&page=1`;
  const r = e621Fetch(url, ctx);
  const at = { source: 'e621', tag, http: r.code, ms: r.ms, url };
  ctx.attempts.push(at);
  if (r.code === 0) { ctx.errors.push({ source: 'e621', stage: 'transport', tag, error: r.err || '连接失败' }); return []; }
  if (r.code !== 200) { ctx.errors.push({ source: 'e621', stage: 'http', tag, http: r.code, error: `HTTP ${r.code}：${head200(r.body)}` }); return []; }
  let d;
  try { d = JSON.parse(r.body); } catch { ctx.errors.push({ source: 'e621', stage: 'parse', tag, error: '响应不是 JSON：' + head200(r.body, 160) }); return []; }
  const posts = Array.isArray(d) ? d : d.posts;
  if (!Array.isArray(posts)) {
    ctx.errors.push({ source: 'e621', stage: 'parse', tag, error: '响应里没有 posts 数组：' + head200(JSON.stringify(d), 160) });
    return [];
  }
  at.count = posts.length;
  const mapped = posts.map((p) => ({
    source: 'e621',
    id: p.id,
    ext: p.file && p.file.ext,
    page: `https://e621.net/posts/${p.id}`,
    image: (p.file && p.file.url) || (p.sample && p.sample.url) || (p.preview && p.preview.url),
    thumb: (p.preview && p.preview.url) || null,
    width: p.file && p.file.width,
    height: p.file && p.file.height,
    rating: p.rating,
    score: p.score && p.score.total,
    tags: p.tags ? [].concat(p.tags.character || [], p.tags.species || [], p.tags.general || []).slice(0, 60) : [],
    artist: p.tags ? (p.tags.artist || []).join(' ') : '',
    needAuth: true
  }));
  const imgs = mapped.filter(isImageItem);
  at.images = imgs.length;
  at.skippedNonImage = mapped.length - imgs.length;
  return imgs;
}

function danbooruFamily(host, tag, n, ctx, sourceId) {
  const url = `https://${host}/post.json?tags=${encodeURIComponent(tag)}&limit=${Math.min(100, Math.max(1, n))}&page=1`;
  // 统一用项目 UA：e621 明文禁止伪装浏览器 UA（会被封），danbooru 系也不吃浏览器 UA（Cloudflare 挑战）
  const r = curlSmart(url, { referer: `https://${host}/`, accept: 'application/json' });
  const at = { source: sourceId, tag, http: r.code, ms: r.ms, url };
  ctx.attempts.push(at);
  if (r.code === 0) { ctx.errors.push({ source: sourceId, stage: 'transport', tag, error: r.err || '连接失败' }); return []; }
  if (r.code !== 200) {
    const cf = /just a moment|cloudflare|challenge/i.test(r.body) ? '（Cloudflare 人机验证）'
      : /downbooru/i.test(r.body) ? '（站点维护 Downbooru）' : '';
    ctx.errors.push({ source: sourceId, stage: 'http', tag, http: r.code, error: `HTTP ${r.code}${cf}：${head200(r.body)}` });
    return [];
  }
  let arr;
  try { arr = JSON.parse(r.body); } catch { ctx.errors.push({ source: sourceId, stage: 'parse', tag, error: '响应不是 JSON：' + head200(r.body, 160) }); return []; }
  if (!Array.isArray(arr)) { ctx.errors.push({ source: sourceId, stage: 'parse', tag, error: '响应不是数组：' + head200(JSON.stringify(arr), 160) }); return []; }
  at.count = arr.length;
  const mapped = arr.map((p) => ({
    source: sourceId,
    id: p.id,
    ext: p.file_ext,
    page: `https://${host}/post/show/${p.id}`,
    image: p.file_url || p.jpeg_url || p.sample_url || (p.large_file_url || null),
    thumb: p.preview_url || p.sample_url,
    width: p.width,
    height: p.height,
    rating: p.rating,
    score: p.score,
    tags: String(p.tags || '').split(/\s+/).filter(Boolean).slice(0, 60),
    artist: String(p.tag_string_artist || '').split(/\s+/).filter(Boolean).slice(0, 3).join(' ')
  }));
  const imgs = mapped.filter(isImageItem);
  at.images = imgs.length;
  at.skippedNonImage = mapped.length - imgs.length;
  return imgs;
}

function rule34Posts(tag, n, ctx) {
  const url = `https://api.rule34.xxx/index.php?page=dapi&s=post&q=index&json=1&limit=${Math.min(50, Math.max(1, n))}&tags=${encodeURIComponent(tag)}`;
  const r = curlSmart(url, { accept: 'application/json' });
  const at = { source: 'rule34', tag, http: r.code, ms: r.ms, url };
  ctx.attempts.push(at);
  if (r.code === 0) { ctx.errors.push({ source: 'rule34', stage: 'transport', tag, error: r.err || '连接失败' }); return []; }
  if (r.code !== 200) { ctx.errors.push({ source: 'rule34', stage: 'http', tag, http: r.code, error: `HTTP ${r.code}：${head200(r.body)}` }); return []; }
  if (!String(r.body || '').trim()) return [];
  let arr;
  try { arr = JSON.parse(r.body); } catch { ctx.errors.push({ source: 'rule34', stage: 'parse', tag, error: '响应不是 JSON：' + head200(r.body, 160) }); return []; }
  if (!Array.isArray(arr)) return [];
  at.count = arr.length;
  const mapped = arr.map((p) => ({
    source: 'rule34',
    id: p.id,
    page: `https://rule34.xxx/index.php?page=post&s=view&id=${p.id}`,
    image: p.file_url || p.sample_url || p.preview_url,
    thumb: p.preview_url || p.sample_url || null,
    width: p.width,
    height: p.height,
    rating: p.rating,
    score: p.score,
    tags: String(p.tags || '').split(/\s+/).filter(Boolean).slice(0, 60),
    artist: ''
  }));
  const imgs = mapped.filter(isImageItem);
  at.images = imgs.length;
  at.skippedNonImage = mapped.length - imgs.length;
  return imgs;
}

/** 按候选 tag 顺序逐个试，第一个有结果的胜出。 */
function fetchBooru(src, cands, n, ctx, opts) {
  // 帖子里混着 webm/mp4，多取一些才不会过滤完不够数
  const want = Math.min(50, Math.max(n * 3, n + 6));
  for (const tag of cands) {
    const full = src === 'rule34' ? tag : withRating(tag, opts.rating);
    log(`▶ ${src}：${full}`);
    let items = [];
    if (src === 'e621') items = e621Posts(full, want, ctx);
    else if (src === 'konachan') items = danbooruFamily('konachan.net', full, want, ctx, 'konachan');
    else if (src === 'yande') items = danbooruFamily('yande.re', full, want, ctx, 'yande');
    else if (src === 'danbooru') items = danbooruFamily('danbooru.donmai.us', full, want, ctx, 'danbooru');
    else if (src === 'rule34') items = rule34Posts(full, want, ctx);
    log(`  ${src} 候选 ${items.length}${items.length ? '' : ''}`);
    if (items.length) { ctx.tagUsed[src] = full; return items.slice(0, Math.max(n, 1)); }
    // 硬失败（连不上/被挡）就别在同一个源上把剩下的 tag 全试一遍了
    const last = ctx.errors[ctx.errors.length - 1];
    if (last && last.source === src && (last.stage === 'transport' || last.stage === 'http')) {
      log(`  ${src} 不可用（${last.error.slice(0, 80)}），跳过剩余 tag`);
      return [];
    }
  }
  ctx.errors.push({ source: src, stage: 'empty', error: `0 候选：${cands.length} 个 tag 组合都无结果（试过 ${cands.map((c) => withRating(c, opts.rating)).join(' | ')}）` });
  return [];
}

/** e621 默认只要 safe（参考图用不上夸张内容）；--rating q/e/any 可放开。 */
function withRating(tag, rating) {
  if (!rating || rating === 'any') return tag;
  return `${tag} rating:${rating}`;
}

// ── 网页图库抓取 ─────────────────────────────────────────────────────────────
const ART_DOMAINS = ['pixiv.net', 'danbooru.donmai.us', 'e621.net', 'artstation.com', 'twitter.com', 'x.com',
  'tumblr.com', 'furaffinity.net', 'deviantart.com', 'artfight.net', 'weibo.com', 'lofter.com',
  'huaban.com', 'duitang.com', 'pinterest.', 'zerochan.net', 'gelbooru.com', 'safebooru.org'];

function webGoogle(q, n) {
  const url = `https://www.google.com/search?hl=en&q=${encodeURIComponent(q)}&udm=2`;
  const r = httpText(url, { ua: BROWSER_UA });
  if (!r.ok) return { error: r.reason, items: [] };
  if (/unusual traffic|\/sorry\/|captcha/i.test(r.text)) {
    return { error: 'Google 触发了流量校验（建议切换干净代理节点或回退 yandex/bing）', items: [] };
  }
  if (/enablejs|httpservice\/retry/i.test(r.text)) {
    return { error: 'Google Images 强制要求浏览器 JS 渲染（CLI curl 被 enablejs 门控，请改用浏览器或回退 yandex/bing/duckduckgo）', items: [] };
  }
  const seen = new Set();
  const out = [];
  const push = (u) => {
    const clean = unescapeUrl(u);
    if (!clean || seen.has(clean) || /gstatic\.com\/images\/branding|google\.com\/images|favicon/i.test(clean)) return;
    seen.add(clean);
    out.push({ source: 'google', page: null, image: clean, thumb: null, tags: [] });
  };
  const reOrig = /\["(https:\/\/[^"\\]+\.(?:jpg|jpeg|png|webp)(?:\?[^"\\]*)?)",\d+,\d+\]/gi;
  let m;
  while ((m = reOrig.exec(r.text)) && out.length < n * 2) push(m[1]);
  if (out.length < n) {
    const reTbn = /https:\/\/encrypted-tbn0\.gstatic\.com\/images\?q=tbn:[^"'\s\\<>]+/g;
    while ((m = reTbn.exec(r.text)) && out.length < n * 2) push(m[0]);
  }
  if (!out.length) return { error: 'Google Images 页面未解析到直链图片', items: [] };
  return { items: out };
}

function webBing(q, n) {
  const url = `https://www.bing.com/images/search?q=${encodeURIComponent(q)}&first=1&count=35`;
  const r = httpText(url);
  if (!r.ok) return { error: r.reason, items: [] };
  const out = [];
  const re = /murl&quot;:&quot;(.*?)&quot;[\s\S]{0,400}?purl&quot;:&quot;(.*?)&quot;/g;
  let m;
  while ((m = re.exec(r.text)) && out.length < n * 2) {
    out.push({ source: 'bing', page: unescapeUrl(m[2]) || null, image: unescapeUrl(m[1]), thumb: null, tags: [] });
  }
  if (!out.length) {
    const re2 = /murl&quot;:&quot;(.*?)&quot;/g;
    while ((m = re2.exec(r.text)) && out.length < n * 2) {
      out.push({ source: 'bing', page: null, image: unescapeUrl(m[1]), thumb: null, tags: [] });
    }
  }
  if (!out.length) return { error: 'HTML 里没有 murl（Bing 可能改版或被反爬）', items: [] };
  return { items: out };
}
function webBaidu(q, n) {
  const url = `https://image.baidu.com/search/acjson?tn=resultjson_com&ipn=rj&word=${encodeURIComponent(q)}&pn=0&rn=${Math.min(60, n * 3)}`;
  const r = httpJson(url, { ua: BROWSER_UA, referer: 'https://image.baidu.com/' });
  if (!r.ok) return { error: r.reason, items: [] };
  const list = (r.json && r.json.data) || [];
  if (!Array.isArray(list) || !list.length) return { error: `data 为空（${head200(JSON.stringify(r.json), 100)}）`, items: [] };
  const items = list.filter((x) => x && (x.thumbURL || x.middleURL || x.hoverURL)).map((x) => ({
    source: 'baidu',
    page: x.fromURL || null,
    image: x.middleURL || x.hoverURL || x.thumbURL,
    thumb: x.thumbURL || null,
    title: x.fromPageTitleEnc ? String(x.fromPageTitleEnc).replace(/<[^>]+>/g, '') : null,
    tags: []
  }));
  return { items };
}
function web360(q, n) {
  const url = `https://image.so.com/j?q=${encodeURIComponent(q)}&src=srp&sn=0&pn=${Math.min(60, n * 3)}`;
  const r = httpJson(url, { ua: BROWSER_UA, referer: 'https://image.so.com/' });
  if (!r.ok) return { error: r.reason, items: [] };
  const list = (r.json && r.json.list) || [];
  if (!Array.isArray(list) || !list.length) return { error: `list 为空（${head200(JSON.stringify(r.json), 100)}）`, items: [] };
  return {
    items: list.map((x) => ({
      source: 'so360',
      page: x.link || null,
      image: x.img || x.thumb,
      thumb: x.thumb || null,
      title: x.title || null,
      tags: []
    }))
  };
}

/**
 * 网页源打分：画站加权，攻略/视频/下载页降权。
 * 这是「360 返回一堆攻略截图」的直接对策——不是丢弃中文源，而是把非画作排到后面。
 */
function rankWeb(items) {
  const junk = alias().webJunk.map((s) => String(s).toLowerCase());
  return items.map((it) => {
    const hay = `${it.title || ''} ${it.page || ''} ${it.image || ''}`.toLowerCase();
    let score = 0;
    for (const w of junk) if (w && hay.includes(w)) score -= 5;
    for (const d of ART_DOMAINS) if (hay.includes(d)) score += 6;
    return { ...it, webScore: score };
  }).sort((a, b) => b.webScore - a.webScore);
}

// ── dsh-image-hunt 代跑（堆糖/花瓣/pixiv/wallhaven 这些别重复造） ─────────────
const HUNT_CLIS = [
  process.env.DSH_IMAGE_HUNT_CLI,
  path.join(os.homedir(), '.dsh', 'profiles', 'web', 'node_modules', 'dsh-image-hunt', 'cli.mjs'),
  path.join(os.homedir(), '.dsh', 'profiles', 'default', 'node_modules', 'dsh-image-hunt', 'cli.mjs')
].filter(Boolean).filter((p) => { try { return fs.existsSync(p); } catch { return false; } });

function huntDelegate(q, n, sources, outDir, engine) {
  if (!HUNT_CLIS.length) return { ok: false, error: '没装 dsh-image-hunt（cli.mjs 找不到），这几个源跳过' };
  const args = [HUNT_CLIS[0], q, '--n', String(n), '--out', outDir];
  if (sources && sources.length) args.push('--sources', sources.join(','));
  else if (engine) args.push('--engine', engine);
  fs.mkdirSync(outDir, { recursive: true });
  const r = spawnSync(process.execPath, args, { cwd: outDir, env: { ...process.env, IMAGE_HUNT_PROXY: PROXY, HTTPS_PROXY: PROXY, HTTP_PROXY: PROXY }, encoding: 'utf8', timeout: 240000 });
  const tail = String(r.stdout || '').trim().slice(-300);
  return { ok: r.status === 0, code: r.status, out: tail, err: String(r.stderr || '').trim().slice(-300) };
}

// ── 主流程：文字搜图 ─────────────────────────────────────────────────────────
function parseArgs(argv) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t.startsWith('--')) {
      const k = t.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) { a[k] = next; i++; } else { a[k] = true; }
    } else a._.push(t);
  }
  return a;
}

function slugify(q) {
  return String(q).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'query';
}

function runText(a) {
  const q = a._[1];
  if (!q) die('缺少关键词', 'node imgsearch.mjs text "hatsune_miku"');
  const n = Math.max(1, Number(a.n) || 6);
  const engine = String(a.engine || 'auto');
  const rating = String(a.rating || 's');
  let sources = Array.isArray(a.sources) ? a.sources : String(a.sources || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!sources.length) sources = PRESETS[engine] || (SOURCES[engine] ? [engine] : PRESETS.auto);
  if (a['no-web']) sources = sources.filter((s) => (SOURCES[s] || {}).kind === 'booru');

  // 组合源名（桥接老接口）原样转给 hunt 插件
  const passthrough = !PRESETS[engine] && !SOURCES[engine] && HUNT_PASSTHROUGH.has(engine);

  const REF_ROOT = process.env.CHAR_REF_ROOT || 'E:\\AI\\pic\\char_ref';
  const slug = slugify(q);
  const outDir = path.resolve(String(a.out || path.join(REF_ROOT, slug)));
  fs.mkdirSync(outDir, { recursive: true });
  for (const s of sources) fs.mkdirSync(path.join(outDir, s), { recursive: true });

  const ctx = { errors: [], attempts: [], tagUsed: {} };
  const results = [];
  const qWeb = String(a['q-web'] || q);

  // tag 反查：e621 一套名、danbooru 系一套名
  const resE621 = resolveTags(q, 'e621', { directTags: a.tags || null });
  const resDB = resolveTags(q, 'danbooru', { directTags: a.tags || null });

  // 角色 tag 一旦解析出来，网页源就是纯噪音（攻略截图/实况图）→ 默认跳过，--web-fill 可强制带上
  const charResolved = !!((resE621.characterMeta) || (resDB.characterMeta));
  if (charResolved && !a['web-fill'] && !a.sources && !a['q-web']) {
    const booruOnly = sources.filter((s) => (SOURCES[s] || {}).kind === 'booru');
    const webOnes = sources.filter((s) => (SOURCES[s] || {}).kind !== 'booru');
    if (booruOnly.length && webOnes.length) {
      sources = booruOnly;
      warn(`已解析出角色 tag，跳过网页源（${webOnes.join(', ')}）——网页源只会给攻略/实况截图；要一起搜加 --web-fill`);
    }
  }
  // 角色已锁定 → 每个 booru 源都给足 n 张（下载时再按「tag 是否命中角色」排序取前 n）
  const per = charResolved ? Math.max(n, 2) : Math.max(2, Math.ceil(n / Math.max(1, sources.length)));
  const charTags = [resE621.characterMeta && resE621.characterMeta.tag, resDB.characterMeta && resDB.characterMeta.tag]
    .filter(Boolean).map((t) => String(t).toLowerCase());
  const hasCharTag = (it) => {
    if (!charTags.length) return false;
    const tl = (it.tags || []).map((t) => String(t).toLowerCase());
    return charTags.some((ct) => tl.includes(ct));
  };
  log(`◆ 解析「${q}」`);
  if (resE621.character) log(`  角色：${resE621.character}${resE621.characterMeta ? `（${resE621.characterMeta.tag}，${resE621.characterMeta.count} 张）` : ''}`);
  log(`  e621 候选 tag：${resE621.candidates.join(' | ') || '（无）'}`);
  log(`  danbooru 候选 tag：${resDB.candidates.join(' | ') || '（无）'}`);
  for (const note of resE621.notes) log('  ~ ' + note);

  if (passthrough) {
    const sub = path.join(outDir, engine);
    const r = huntDelegate(qWeb, n, [], sub, engine);
    if (!r.ok) ctx.errors.push({ source: engine, stage: 'hunt', error: r.error || r.err || ('exit ' + r.code) });
  }

  for (const src of sources) {
    const meta = SOURCES[src];
    if (!meta) { ctx.errors.push({ source: src, stage: 'config', error: '未知源' }); continue; }
    try {
      let items = [];
      if (meta.kind === 'booru') {
        const cands = src === 'e621' ? resE621.candidates : resDB.candidates;
        if (!cands.length) { ctx.errors.push({ source: src, stage: 'tag', error: `无法把「${q}」解析成 ${src} 的 tag（用 --tags 直接给 tag）` }); continue; }
        items = fetchBooru(src, cands, per, ctx, { rating: src === 'e621' ? rating : null });
      } else if (meta.kind === 'web') {
        log(`▶ ${src}：${qWeb}`);
        let r = null;
        if (src === 'google') r = webGoogle(qWeb, per);
        else if (src === 'bing') r = webBing(qWeb, per);
        else if (src === 'baidu') r = webBaidu(qWeb, per);
        else if (src === 'so360') r = web360(qWeb, per);
        if (!r) { ctx.errors.push({ source: src, stage: 'config', error: '未知网页源' }); continue; }
        if (r.error) ctx.errors.push({ source: src, stage: 'http', error: r.error });
        items = rankWeb(r.items || []);
        const kept = items.filter((x) => x.webScore > -5);
        if (items.length && !kept.length) warn(`${src} 的结果全是攻略/视频/下载页（${items.length} 条），已保留但排在后面`);
        items = kept.length ? kept : items;
        log(`  ${src} 候选 ${items.length}（已按画站/攻略页打分排序）`);
      } else if (meta.kind === 'hunt') {
        const sub = path.join(outDir, src);
        const r = huntDelegate(qWeb, per, [src], sub);
        if (!r.ok) ctx.errors.push({ source: src, stage: 'hunt', error: r.error || r.err || ('exit ' + r.code) });
      }
      for (const it of items) results.push(it);
      // 已经凑够 n 张「tag 命中角色」的图，后面的源不必再花请求
      if (charTags.length && results.filter(hasCharTag).length >= n) {
        log(`  ✅ 已够 ${n} 张角色 tag 命中，跳过剩余源`);
        break;
      }
    } catch (e) {
      ctx.errors.push({ source: src, stage: 'exception', error: String(e && e.message || e).slice(0, 200) });
      log(`  ${src} 失败：${String(e && e.message || e).slice(0, 120)}`);
    }
  }

  // 过滤 + 下载
  const minPx = Number(a['min-pixels']) || 0;
  const files = [];
  const seenUrls = new Set();
  let prevFiles = [];
  let prevAll = [];
  // ⚠ 图片地址这条记录里历史上存的是 `image`（booru 条目的源字段名，push 时 ...it 展开），
  // 不是 `url`。2026-11-08 之前这里只读 f.url → 拿到的全是 null，
  // 于是「上次跑过」永远认不出来，重跑必然重新下载同一批图（只是序号往后排）。
  // 现在两个字段都读。
  const itemUrlOf = (f) => (f && (f.image || f.url)) || null;
  try {
    const prev = JSON.parse(fs.readFileSync(path.join(outDir, 'meta.json'), 'utf8'));
    prevAll = (prev.files || []).filter(Boolean);
    prevFiles = prevAll.filter((f) => f.path && fs.existsSync(f.path));
    for (const f of prevAll) {
      const u = itemUrlOf(f);
      if (u) { seenUrls.add(u); seenUrls.add(unescapeUrl(String(u)).replace(/[?#].*$/, '')); }
    }
  } catch {}
  const prevByUrl = new Map();
  // 用 prevAll 而不是 prevFiles：用户手工删过图 / 上一轮清过目录时，
  // 记录还在就能按原文件名补回来，编号不会一路往后漂（001→007→013…）。
  for (const f of prevAll) {
    const u = itemUrlOf(f);
    if (!u) continue;
    prevByUrl.set(unescapeUrl(String(u)).replace(/[?#].*$/, ''), f);
    prevByUrl.set(String(u), f);
  }
  // 从上次的 meta 恢复 md5 去重表。
  // ⚠ 必须用 prevAll（全部历史记录）而不是 prevFiles（只看文件还在不在）：
  // 用户手工删了图、或上一轮把文件清掉了，md5 就跟着一起丢 → 换个 URL 的同内容图
  // 会被重新下载一份。这条是 2026-11-08「重跑必然多出 4 张一模一样图」的最后一环。
  const seenHash = new Set(prevAll.map((f) => f.md5).filter(Boolean));

  // 角色已锁定时按「单人命中角色 → 群像命中角色 → 无 tag（网页源）→ 明确不命中」排序，名额先给能用的图。
  // 为什么分「单人 / 群像」：e621 上 misaka_mikoto 只有 2 张，其中一张是几十个角色的大群像
  // （tag 确实命中角色，但拿去当参考图毫无价值）。2026-11-08 实测踩到。
  if (charTags.length) {
    const rank = (it) => {
      const tl = (it.tags || []).map((t) => String(t).toLowerCase());
      if (!tl.length) return 1;
      if (!charTags.some((ct) => tl.includes(ct))) return 3;
      const grouped = tl.includes('multiple_characters') || tl.includes('multiple_girls')
        || tl.includes('multiple_boys') || tl.includes('duo') || tl.includes('group');
      if (grouped) return 2;
      // 没有 multiple_* 标签也可能是群像（e621 那张 60 个 tag 的全员大乱斗就没有）。
      // 判据：除目标角色外，还命中了 ≥2 个角色表里的名字 → 当群像处理。
      const names = charNameSet(it.source === 'danbooru' ? 'danbooru' : 'e621');
      if (names.size) {
        const others = tl.filter((t) => names.has(t) && !charTags.includes(t)).length;
        if (others >= 2) return 2;
      }
      return 0;
    };
    results.sort((x, y) => rank(x) - rank(y));
  }

  for (const it of results) {
    if (files.length >= n) break;
    if (!it.image) continue;
    const key = unescapeUrl(it.image).replace(/[?#].*$/, '');
    if (seenUrls.has(key) || seenUrls.has(it.image)) {
      // 上次跑过 → 复用那条记录，别让「重跑」被读成「没图」
      const old = prevByUrl.get(key) || prevByUrl.get(String(it.image));
      if (old && files.length < n && !files.some((f) => f.path === old.path)) {
        if (old.path && fs.existsSync(old.path)) {
          files.push({ ...old, source: it.source || old.source, reused: true });
          log('  = 已存在，复用上次结果 ' + path.basename(old.path));
          continue;
        }
        // 记录在、文件被删了 → 按原文件名补回来，不占新编号
        try {
          fs.mkdirSync(path.dirname(old.path), { recursive: true });
          const info = download(old.image || it.image, old.path, { referer: it.page || old.page || null, auth: !!it.needAuth, minPx });
          files.push({ ...old, bytes: info.bytes, md5: info.md5 || old.md5, reused: true, redownloaded: true });
          log('  ↻ 文件被删过，按原名补回 ' + path.basename(old.path));
          continue;
        } catch { /* 补不回来就走正常下载 */ }
      }
      if (old && files.length < n) { log('  = 已存在，跳过'); continue; }
      // URL 见过但没有可用记录（旧版 meta 的 url 是 null 那批）：当作没跑过，允许重新下载
      log('  ! 见过这张但记录不可用，重新下载');
    }
    if (minPx && it.width && it.height && Math.max(it.width, it.height) < minPx) continue;
    if (!isImageItem(it)) { log(`  × 跳过非图片（${itemExt(it) || it.ext || '?'}）：${String(it.image).slice(-40)}`); continue; }
    const ext = (itemExt(it) || 'jpg').replace('jpeg', 'jpg');
    const srcDir = path.join(outDir, it.source || 'web');
    fs.mkdirSync(srcDir, { recursive: true });
    const seq = String(fs.readdirSync(srcDir).filter((f) => /^\d+_/.test(f)).length + 1).padStart(3, '0');
    const file = path.join(srcDir, `${seq}_${it.source}.${ext.toLowerCase().replace('jpeg', 'jpg')}`);
    try {
      const info = download(it.image, file, { referer: it.page || null, auth: !!it.needAuth, minPx });
      if (seenHash.has(info.md5)) { try { fs.unlinkSync(file); } catch {} log('  = 内容重复，跳过'); continue; }
      seenHash.add(info.md5);
      seenUrls.add(key);
      const tagList = (it.tags || []).map((t) => String(t).toLowerCase());
      const charMatch = charTags.length ? charTags.some((ct) => tagList.includes(ct)) : null;
      files.push({
        ...it, path: file, bytes: info.bytes,
        // url 显式并存一份：读回去重时两个字段都认，别只靠 image
        url: it.image || it.url || null,
        width: it.width || info.width, height: it.height || info.height,
        md5: info.md5, charMatch
      });
      log(`  ↓ ${path.basename(file)} ${(info.bytes / 1024).toFixed(0)}KB${info.width ? ` ${info.width}×${info.height}` : ''}${charMatch === true ? ' ✅角色tag命中' : charMatch === false ? ' ⚠未命中角色tag' : ''}`);
    } catch (e) {
      ctx.errors.push({ source: it.source, stage: 'download', url: it.image, error: String(e && e.message || e).slice(0, 160) });
    }
  }

  // 扫 hunt 落的文件（只扫交给 dsh-image-hunt 的源）
  const downloadedPaths = new Set(files.map((f) => path.resolve(f.path)));
  const huntDirs = sources.filter((s) => (SOURCES[s] || {}).kind === 'hunt');
  if (passthrough) huntDirs.push(engine);
  for (const src of huntDirs) {
    const sub = path.join(outDir, src);
    if (!fs.existsSync(sub)) continue;
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(d, e.name);
      return e.isDirectory() ? walk(p) : (/\.(png|jpe?g|webp|gif)$/i.test(e.name) ? [p] : []);
    });
    for (const p of walk(sub)) {
      if (files.length >= n) break;
      if (downloadedPaths.has(path.resolve(p))) continue;
      const buf = fs.readFileSync(p);
      files.push({ source: src, path: p, bytes: buf.length, tags: [], charMatch: null, ...(imageSize(buf) || {}) });
    }
  }

  // ── tag 频率表（给「学特征 / 拼提示词」直接吃） ──
  const tagCount = new Map();
  let tagTotal = 0;
  for (const it of results) {
    const t = Array.isArray(it.tags) ? it.tags : [];
    if (!t.length) continue;
    tagTotal++;
    for (const tag of t) { const k = String(tag).toLowerCase(); tagCount.set(k, (tagCount.get(k) || 0) + 1); }
  }
  const tagList = [...tagCount.entries()]
    .map(([tag, count]) => ({ tag, count, pct: tagTotal ? +(count / tagTotal).toFixed(3) : 0 }))
    .sort((x, y) => y.count - x.count)
    .slice(0, 60);

  const tagsFile = path.join(outDir, 'tags.json');
  let prevTags = null;
  try { prevTags = JSON.parse(fs.readFileSync(tagsFile, 'utf8')); } catch {}
  const mergedTags = new Map();
  for (const t of (prevTags && prevTags.tags) || []) mergedTags.set(t.tag, t);
  for (const t of tagList) {
    const old = mergedTags.get(t.tag);
    mergedTags.set(t.tag, { tag: t.tag, count: Math.max(t.count, old ? old.count : 0), pct: Math.max(t.pct, old ? old.pct : 0) });
  }
  fs.writeFileSync(tagsFile, JSON.stringify({
    character: q, slug, updatedAt: new Date().toISOString(), sampleSize: tagTotal,
    resolvedCharacterTag: resE621.characterMeta ? resE621.characterMeta.tag : null,
    coreTags: resE621.coreTags,
    tags: [...mergedTags.values()].sort((a2, b2) => b2.count - a2.count).slice(0, 80)
  }, null, 2), 'utf8');

  const indexFile = path.join(REF_ROOT, '_index.json');
  let index = {};
  try { index = JSON.parse(fs.readFileSync(indexFile, 'utf8')) || {}; } catch {}
  index[slug] = {
    character: q, dir: outDir, lastImages: files.length, sources,
    characterTag: resE621.characterMeta ? resE621.characterMeta.tag : null,
    tagsTop: tagList.slice(0, 12).map((t) => t.tag),
    updatedAt: new Date().toISOString()
  };
  fs.writeFileSync(indexFile, JSON.stringify(index, null, 2), 'utf8');

  // ── 诊断：0 张必须说清楚为什么 ──
  const hardErrors = ctx.errors.filter((e) => e.stage !== 'empty');
  const diagnosis = files.length
    ? `拿到 ${files.length} 张（候选 ${results.length}）；角色 tag 命中 ${files.filter((f) => f.charMatch === true).length} 张`
    : [
      '一张都没拿到。',
      resE621.candidates.length ? `试过的 tag：${resE621.candidates.join(' | ')}` : '没能把关键词解析成 tag（--tags 直接给）',
      hardErrors.length ? `硬失败：${hardErrors.slice(0, 3).map((e) => `[${e.source}] ${e.error}`).join('；')}` : '没有硬失败（HTTP 都通，是 tag 组合真的没结果）',
      '排查顺序：① e621 认证是否 401 ② 代理端口 ③ 角色是否真在该站（先跑 `imgsearch.mjs tags "<名字>"`）'
    ].join(' ');

  const meta = {
    ok: files.length > 0,
    exitReason: files.length ? null : (hardErrors.length ? 'sources-failed' : 'no-candidates'),
    query: q,
    engine,
    rating,
    sources,
    resolved: {
      character: resE621.character || null,
      characterMeta: resE621.characterMeta || null,
      coreTags: resE621.coreTags,
      series: resE621.series || null,
      e621Candidates: resE621.candidates,
      danbooruCandidates: resDB.candidates,
      tagUsed: ctx.tagUsed,
      notes: resE621.notes
    },
    dir: outDir,
    tagsFile,
    count: files.length,
    candidates: results.length,
    tags: tagList.slice(0, 40),
    files: files.map((f) => ({
      path: f.path, source: f.source, site: f.source, page: f.page || null, url: f.url || f.image || null,
      tags: f.tags || [], title: f.title || null, bytes: f.bytes,
      width: f.width || null, height: f.height || null, md5: f.md5 || null, charMatch: f.charMatch ?? null,
      // 复用标记：true = 这次没下载，用的上次那张（桥接可以不重新入库）
      reused: f.reused === true || undefined,
      redownloaded: f.redownloaded === true || undefined
    })),
    attempts: ctx.attempts,
    warnings: WARNINGS,
    errors: ctx.errors,
    diagnosis
  };
  fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
  console.log(JSON.stringify(meta, null, 2));
  if (files.length) process.exitCode = 0; else process.exitCode = 2;   // 让桥接/调用方知道「这次真没拿到」，而不是静默 0
}

// ── 以图搜图 ─────────────────────────────────────────────────────────────────
function runReverse(a) {
  const arg = a._[1];
  if (!arg) die('缺少图片路径或 URL', 'node imgsearch.mjs reverse E:\\AI\\pic\\x.png');
  const engines = String(a.engines || 'bing,e621,saucenao').split(',').map((s) => s.trim()).filter(Boolean);
  let file = arg;
  const tmp = [];
  if (/^https?:/i.test(arg)) {
    file = path.join(os.tmpdir(), `imgsearch_rv_${Date.now()}.jpg`);
    try { download(arg, file, { proxy: PROXY }); } catch (e) { die('下载待查图片失败：' + String(e.message || e)); }
    tmp.push(file);
  }
  if (!fs.existsSync(file)) die('文件不存在：' + file);

  const out = { ok: false, file, engines: {}, errors: [], warnings: WARNINGS };

  for (const eng of engines) {
    const t0 = Date.now();
    try {
      if (eng === 'e621') {
        const url = 'https://e621.net/iqdb_queries.json';
        let r = curlSmart(url, { accept: 'application/json', auth: !!E621_AUTH, method: 'POST', form: [`file=@${file}`] });
        if (E621_AUTH && r.code === 401) {
          E621_AUTH_FAILED = 'HTTP 401（iqdb）';
          E621_AUTH = '';
          warn('e621 认证被拒（iqdb 401），已退回匿名访问');
          r = curlSmart(url, { accept: 'application/json', method: 'POST', form: [`file=@${file}`] });
        }
        if (r.code === 0) { out.errors.push({ engine: 'e621', stage: 'transport', error: r.err || '连接失败' }); }
        else if (r.code !== 200) { out.errors.push({ engine: 'e621', stage: 'http', http: r.code, error: `HTTP ${r.code}：${head200(r.body)}` }); }
        else {
          let arr = [];
          try { arr = JSON.parse(String(r.body).trim()); } catch { arr = []; }
          if (!Array.isArray(arr)) {
            out.errors.push({ engine: 'e621', stage: 'parse', error: '返回不是数组：' + head200(r.body, 160) });
            arr = [];
          }
          out.engines.e621 = {
            http: r.code,
            hits: arr.slice(0, 8).map((h) => {
              const p = (h.post && (h.post.posts || h.post)) || {};
              const t = p.tags || {};
              return {
                score: Number(h.score) || 0,
                postId: p.id || h.post_id || null,
                post: (p.id || h.post_id) ? `https://e621.net/posts/${p.id || h.post_id}` : null,
                tags: [].concat(t.artist || [], t.character || [], t.species || []).slice(0, 10)
              };
            })
          };
        }
      } else if (eng === 'saucenao') {
        const r = curlSmart('https://saucenao.com/search.php?output_type=2&numres=5&db=999',
          { ua: BROWSER_UA, accept: 'application/json', method: 'POST', form: [`file=@${file}`] });
        if (r.code === 0) out.errors.push({ engine: 'saucenao', stage: 'transport', error: r.err || '连接失败' });
        else if (r.code !== 200) out.errors.push({ engine: 'saucenao', stage: 'http', http: r.code, error: `HTTP ${r.code}：${head200(r.body)}` });
        else {
          let j = null;
          try { j = JSON.parse(r.body); } catch { j = null; }
          if (!j) out.errors.push({ engine: 'saucenao', stage: 'parse', error: '返回不是 JSON：' + head200(r.body, 160) });
          else if (j.header && Number(j.header.status) < 0) out.errors.push({ engine: 'saucenao', stage: 'api', error: `${j.header.message || 'API 拒绝'}（要自己的 SAUCENAO_API_KEY）` });
          else {
            const res = j.results || [];
            out.engines.saucenao = {
              http: r.code,
              hits: res.slice(0, 5).map((h) => ({
                similarity: Number(h.header && h.header.similarity) || 0,
                title: (h.data && (h.data.title || h.data.jp_name)) || null,
                author: (h.data && h.data.author_name) || null,
                links: (h.data && h.data.ext_urls) || []
              }))
            };
          }
        }
      } else if (eng === 'bing') {
        const up = `https://www.bing.com/images/searchbyimage/upload?cbir=sbi&imgurl=&name=${encodeURIComponent(path.basename(file))}`;
        const tmpBody = path.join(os.tmpdir(), 'imgsearch_bing_body.html');
        const args = ['-sS', '-D', '-', '-o', tmpBody, '--max-time', '90', '-A', BROWSER_UA, '-x', PROXY,
          '-F', 'imgurl=', '-F', 'cbir=sbi', '-F', `imageBin=@${file}`, up];
        let hdr = '';
        try { hdr = execFileSync('curl.exe', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }); }
        catch (e) { hdr = String(e.stdout || ''); }
        const loc = (hdr.match(/^location:\s*(\S+)/im) || [])[1] || null;
        if (loc) {
          const abs = loc.startsWith('http') ? loc : 'https://www.bing.com' + loc;
          const page = httpText(abs);
          const pages = page.ok
            ? [...new Set([...page.text.matchAll(/"(https?:\/\/[^"]{10,200})"/g)].map((m) => m[1])
              .filter((u) => !/bing\.com|microsoft|msn\.com|bingj\.com/.test(u)))].slice(0, 8)
            : [];
          out.engines.bing = { upload: abs, pages };
          if (!page.ok) out.errors.push({ engine: 'bing', stage: 'http', error: page.reason });
        } else {
          out.engines.bing = { error: '上传没拿到重定向（Bing 可能改了接口）' };
          out.errors.push({ engine: 'bing', stage: 'api', error: out.engines.bing.error });
        }
      } else {
        out.errors.push({ engine: eng, stage: 'config', error: '不认识的引擎（支持 bing / e621 / saucenao）' });
      }
      if (out.engines[eng] && !out.engines[eng].error) out.ok = true;
      log(`✔ ${eng} ${Date.now() - t0}ms`);
    } catch (e) {
      out.errors.push({ engine: eng, stage: 'exception', error: String(e && e.message || e).slice(0, 200) });
      log(`✖ ${eng}: ${String(e && e.message || e).slice(0, 120)}`);
    }
  }
  for (const f of tmp) { try { fs.unlinkSync(f); } catch {} }
  console.log(JSON.stringify(out, null, 2));
  process.exitCode = out.ok ? 0 : 2;
}

// ── tags：只查本地 CSV（不发请求，排查「这个角色到底有没有 tag」最快） ───────
function runTags(a) {
  const name = a._[1];
  if (!name) die('缺少角色名', 'node imgsearch.mjs tags "布莱泽"');
  const out = { ok: true, query: name, sets: {} };
  // 先过中文词表
  const A = alias();
  const hint = A.characters[name];
  if (hint) out.alias = hint;
  const probe = hint ? (hint.e621 || hint.danbooru || '').replace(/_?\(.*\)$/, '').replace(/_/g, ' ') : name;
  for (const family of ['e621', 'danbooru']) {
    const r = lookupCharacter(probe, family);
    out.sets[family] = r.error ? { error: r.error } : {
      matched: r.row.character, exact: r.exact, count: r.row.count, solo: r.row.solo,
      copyright: r.row.copyright, trigger: r.row.trigger, coreTags: r.row.coreTags, url: r.row.url,
      alternatives: (r.alternatives || []).map((x) => ({ character: x.character, count: x.count }))
    };
  }
  console.log(JSON.stringify(out, null, 2));
}

// ── char：转给 comfy 技能 ────────────────────────────────────────────────────
function runChar(a) {
  const name = a._[1];
  if (!name) die('缺少角色名', 'node imgsearch.mjs char "hatsune_miku"');
  const script = process.env.COMFY_SKILL_SCRIPT || path.join(DATA_ROOT, 'skills', 'comfyui-image', 'scripts', 'comfy.mjs');
  if (!fs.existsSync(script)) die('找不到 comfy.mjs', script);
  const args = [script, 'chars', '--query', name];
  if (a.learn) { args.push('--learn'); if (a.tag) args.push('--tag', String(a.tag)); if (a.ref) args.push('--ref', String(a.ref)); }
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 240000, maxBuffer: 32 * 1024 * 1024 });
  process.stderr.write(String(r.stderr || ''));
  process.stdout.write(String(r.stdout || ''));
}

// ── main ─────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const cmd = argv[0];
const a = parseArgs(argv);

if (!cmd || cmd === 'help' || cmd === '--help') {
  console.log(`imgsearch.mjs —— 聚合搜图（文字 / 以图 / 角色 tag）

  text "<关键词>" [--n 6] [--engine auto|booru|web|anime|furry|all|e621|konachan|yande|danbooru|bing|baidu|so360|duitang|huaban|pixiv|wallhaven]
                  [--sources a,b] [--out 目录] [--min-pixels n] [--q-web "网页源用的人话"]
                  [--tags "tag1 tag2"] [--no-web] [--rating s|q|e|any]
  reverse <本地图片|url> [--engines bing,e621,saucenao]
  tags "<角色名>"                        # 只查本地 CSV，不发请求
  char "<角色名>" [--learn] [--ref 3]
  sources [--probe]

  说明：booru 吃 tag（blaidd_(elden_ring)），网页源吃人话（布莱泽 艾尔登法环）。
  中文关键词会先查 tags/zh-alias.json 与本地角色 CSV 再落到 tag。
  0 结果时退出码 2（无图但已给出原因），errors/diagnosis 里一定有原因。`);
  process.exit(0);
}
if (cmd === 'sources') {
  const out = {
    sources: SOURCES, presets: PRESETS, proxy: PROXY, ua: UA,
    e621Auth: null, secretsFile: SECRETS_FILE,
    tagCsv: Object.fromEntries(Object.entries(CHAR_CSV).map(([k, v]) => [k, { file: v.file, exists: fs.existsSync(v.file) }])),
    aliasFile: { file: ALIAS_FILE, exists: fs.existsSync(ALIAS_FILE) }
  };
  out.e621Auth = RAW_E621_AUTH ? 'configured' : 'missing';
  if (a.probe) {
    const r = curlSmart('https://e621.net/posts.json?tags=wolf&limit=1', { accept: 'application/json', auth: !!RAW_E621_AUTH });
        out.e621Probe = { http: r.code, ok: r.code === 200, note: r.code === 200 ? '认证有效（200）' : r.code === 401 ? '认证无效（401）—— 去掉 key 反而能用，脚本会自动降级' : (r.err || head200(r.body)) };
  }
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
}
try {
  if (cmd === 'text') { runText(a); }
  else if (cmd === 'reverse') { runReverse(a); }
  else if (cmd === 'tags') { runTags(a); }
  else if (cmd === 'char') { runChar(a); }
  else die('不认识的子命令：' + cmd, 'node imgsearch.mjs help');
} catch (e) {
  // 兜底：脚本内部炸了 ≠ 没图 ≠ 参数错。仍然吐一份可解析 JSON，退出码 2。
  const msg = String((e && e.message) || e).slice(0, 400);
  const stack = String((e && e.stack) || '').split('\n').slice(0, 8).join('\n');
  process.stderr.write('\u2716 未捕获异常：' + msg + '\n' + stack + '\n');
  console.log(JSON.stringify({
    ok: false, exitReason: 'exception', error: msg,
    errors: [{ stage: 'exception', error: msg }],
    diagnosis: '脚本内部抛出未捕获异常（不是"没图"）：' + msg
  }, null, 2));
  process.exitCode = 2;
}
