#!/usr/bin/env node
/**
 * image-merge CLI —— 两个入口，一个文件
 *
 *   node merge.mjs anime "<关键词>" [--n 8] [--out 目录] [--rating s|q|e|any]
 *                                  [--tags "tag1 tag2"] [--sources e621,konachan,...]
 *                                  [--engine anime|moe|booru|furry] [--min-pixels N] [--noai]
 *   node merge.mjs photo "<关键词>" [--n 8] [--dir 目录] [--engine auto|intl|cc|both|icons|单源]
 *                                  [--sources a,b] [--min-pixels N]
 *                                  [--collection simple-icons] [--color "#fff"]
 *   node merge.mjs sources          # 列两边的源与就绪状态
 *
 * stdout 只吐一份 JSON；进度日志全在 stderr。
 * 退出码：0=有图 / 2=没图但有原因 / 1=参数错。
 *
 * 为什么不 own 抓取逻辑：二次元的 booru 链在 image-search 技能的 imgsearch.mjs，
 * 网页源与二次元图库在 dsh-image-hunt 的 cli.mjs。这里只做编排、合并、去重、统计。
 */
import { spawn } from 'node:child_process'
import {
  existsSync, mkdirSync, readdirSync, readFileSync, openSync, readSync, closeSync, statSync,
} from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import os from 'node:os'

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const IMAGE_TOOLS_ROOT = path.resolve(HERE, '..', '..', '..')
const IMGSEARCH = path.join(IMAGE_TOOLS_ROOT, 'image-search', 'scripts', 'imgsearch.mjs')
const CHAR_REF_ROOT = path.join(os.homedir(), 'Pictures', 'art-studio', 'char_ref')
const DEFAULT_PROXY = process.env.IMAGE_MERGE_PROXY || process.env.IMAGE_HUNT_PROXY
  || process.env.HTTPS_PROXY || ''

const ANIME_BOORU = ['e621', 'konachan', 'yande', 'danbooru']
const ANIME_HUNT = ['pixiv', 'wallhaven', 'safebooru']
const PHOTO_ALL = ['baidu', 'bing', 'so360', 'duitang', 'huaban', 'duckduckgo', 'yandex', 'openverse', 'wikimedia', 'icons']

const log = (...a) => process.stderr.write(a.join(' ') + '\n')

function die(msg, hint) {
  log('✗ ' + msg)
  if (hint) log('  例：' + hint)
  process.exit(1)
}

function huntClis() {
  const cands = [
    process.env.DSH_IMAGE_HUNT_CLI,
    path.join(IMAGE_TOOLS_ROOT, 'dsh-image-hunt', 'cli.mjs'),
  ]
  return cands.filter(Boolean).filter((p) => { try { return existsSync(p) } catch { return false } })
}

function runCli(cmd, args, opts = {}) {
  const { timeoutMs = 240000, env = {}, cwd } = opts
  return new Promise((resolve) => {
    let out = ''
    let err = ''
    let child
    try {
      child = spawn(cmd, args, { cwd: cwd || process.cwd(), env: { ...process.env, ...env }, windowsHide: true })
    } catch (e) {
      return resolve({ ok: false, code: -1, error: 'spawn 失败: ' + (e && e.message || e), stdout: '', stderr: '' })
    }
    const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch {} }, timeoutMs)
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { err += d })
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ ok: false, code: -1, error: String(e && e.message || e), stdout: out, stderr: err })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      let json = null
      const text = out.trim()
      if (text) {
        try { json = JSON.parse(text) } catch {
          const cands = []
          let depth = 0
          let start = -1
          for (let i = 0; i < text.length; i++) {
            const c = text[i]
            if (c === '{') { if (depth === 0) start = i; depth++ }
            else if (c === '}') { depth--; if (depth === 0 && start >= 0) { cands.push(text.slice(start, i + 1)); start = -1 } }
          }
          for (let i = cands.length - 1; i >= 0 && !json; i--) {
            try { json = JSON.parse(cands[i]) } catch {}
          }
        }
      }
      resolve({ ok: code === 0, code, json, stdout: out, stderr: err })
    })
  })
}

// ── 磁盘 ────────────────────────────────────────────────────────────────────
const IMG_RE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i

function walkImages(dir) {
  const out = []
  const rec = (d) => {
    let ents = []
    try { ents = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) rec(p)
      else if (IMG_RE.test(e.name)) out.push(p)
    }
  }
  rec(dir)
  return out.sort()
}

function imgSize(file) {
  let fd
  try {
    fd = openSync(file, 'r')
    const b = Buffer.alloc(65536)
    const n = readSync(fd, b, 0, 65536, 0)
    if (n < 24) return null
    if (b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2
      while (i < n - 9) {
        if (b[i] !== 0xff) { i += 1; continue }
        const m = b[i + 1]
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) }
        }
        i += 2 + b.readUInt16BE(i + 2)
      }
      return null
    }
    if (n > 30 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') {
      const t = b.subarray(12, 16).toString('ascii')
      if (t === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) }
      if (t === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff }
      if (t === 'VP8L') { const v = b.readUInt32LE(21); return { width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 } }
    }
  } catch { return null } finally { if (fd !== undefined) { try { closeSync(fd) } catch {} } }
  return null
}

function fingerprint(file) {
  try {
    const size = statSync(file).size
    const n = Math.min(32768, size)
    const fd = openSync(file, 'r')
    const head = Buffer.alloc(n)
    readSync(fd, head, 0, n, 0)
    const tail = Buffer.alloc(n)
    readSync(fd, tail, 0, n, Math.max(0, size - n))
    closeSync(fd)
    return size + ':' + crypto.createHash('sha1').update(head).update(tail).digest('hex')
  } catch { return null }
}

function sourceMap(root) {
  const map = new Map()
  const absorb = (metaFile, baseDir) => {
    let d = null
    try { d = JSON.parse(readFileSync(metaFile, 'utf8')) } catch { return }
    for (const f of d.files || []) {
      if (!f || !f.path) continue
      if (f.source) map.set(path.resolve(baseDir, f.path), String(f.source).replace(/:thumb$/, ''))
    }
  }
  const scan = (dir, baseDir) => {
    const meta = path.join(dir, 'meta.json')
    if (existsSync(meta)) absorb(meta, baseDir)
  }
  scan(root, root)
  const huntRoot = path.join(root, '_hunt')
  if (existsSync(huntRoot)) {
    for (const e of readdirSync(huntRoot, { withFileTypes: true })) {
      if (e.isDirectory()) scan(path.join(huntRoot, e.name), huntRoot)
    }
  }
  for (const e of readdirSync(root, { withFileTypes: true })) {
    if (e.isDirectory() && e.name !== '_hunt') scan(path.join(root, e.name), root)
  }
  return map
}

function guessSource(file) {
  const rel = String(file).replace(/\\/g, '/')
  const known = [...ANIME_BOORU, ...ANIME_HUNT, ...PHOTO_ALL]
  const segs = rel.split('/')
  for (let i = segs.length - 2; i >= 0; i--) {
    const s = segs[i].toLowerCase()
    if (known.includes(s)) return s
  }
  const f = rel.match(/_([a-z0-9]+)\.(?:jpe?g|png|webp|gif|avif)$/i)
  if (f && known.includes(f[1].toLowerCase())) return f[1].toLowerCase()
  return segs.length >= 2 ? segs[segs.length - 2] : 'unknown'
}

function slugify(q) {
  const s = String(q).trim().replace(/[\\/:*?"<>|\s]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '')
  return (s || 'query').slice(0, 48)
}

// ── 参数 ────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const a = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]
    if (t.startsWith('--')) {
      const k = t.slice(2)
      const next = argv[i + 1]
      if (next && !next.startsWith('--')) { a[k] = next; i++ } else { a[k] = true }
    } else a._.push(t)
  }
  return a
}

function assemble({ root, count, minPixels, errors, warnings, phases, mode, query }) {
  let found = walkImages(root)
  if (minPixels) {
    found = found.filter((f) => {
      const s = imgSize(f)
      return s ? Math.max(s.width, s.height) >= minPixels : true
    })
  }
  const srcMap = sourceMap(root)
  const seen = new Set()
  const kept = []
  let dup = 0
  for (const f of found) {
    const fp = fingerprint(f)
    if (fp) {
      if (seen.has(fp)) { dup++; continue }
      seen.add(fp)
    }
    kept.push(f)
  }
  if (dup) warnings.push('去重跳过 ' + dup + ' 张（两条链拿到同一张图）')

  const files = kept.slice(0, Math.max(count, 1) * 2).map((f) => {
    let bytes = 0
    try { bytes = statSync(f).size } catch {}
    const s = imgSize(f) || {}
    return {
      path: f,
      bytes,
      width: s.width ?? null,
      height: s.height ?? null,
      source: srcMap.get(path.resolve(f)) || guessSource(f),
    }
  })

  const ok = files.length > 0
  return {
    ok,
    mode,
    query,
    dir: root,
    count: files.length,
    files,
    errors,
    warnings,
    phases,
    exitReason: ok ? null : (errors.length ? 'sources-failed' : 'no-candidates'),
    diagnosis: ok
      ? `拿到 ${files.length} 张（${mode === 'anime' ? 'booru tag 反查链 + 二次元图库' : '网页/图库源'}）`
      : (errors.length
        ? `${errors[0].stage || '搜图'} 失败：${errors[0].error || JSON.stringify(errors[0])}`
        : '所有源都通但没有候选：换关键词。二次元用罗马字 tag（hatsune_miku / seth_(tas)），普通图中文更准'),
  }
}

// ── anime ──────────────────────────────────────────────────────────────────
async function runAnime(a) {
  const query = a._[1]
  if (!query) die('缺少关键词', 'node merge.mjs anime "hatsune_miku" --n 6')
  const count = Math.max(1, Math.min(40, Number(a.n) || 8))
  const minPixels = Number(a['min-pixels']) || 0
  const rating = String(a.rating || 's')
  const engine = String(a.engine || 'anime')
  const proxy = a['no-proxy'] ? '' : DEFAULT_PROXY

  const want = a.sources
    ? String(a.sources).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    : engine === 'moe' ? [...ANIME_BOORU, ...ANIME_HUNT]
      : engine === 'booru' ? ANIME_BOORU
        : engine === 'furry' ? ['e621', ...ANIME_HUNT]
          : [...ANIME_BOORU, ...ANIME_HUNT]

  const booruWanted = want.filter((s) => ANIME_BOORU.includes(s))
  const huntWanted = want.filter((s) => ANIME_HUNT.includes(s))
  const root = a.out ? path.resolve(String(a.out)) : path.join(CHAR_REF_ROOT, slugify(query))
  mkdirSync(root, { recursive: true })

  const errors = []
  const warnings = []
  const phases = []

  if (booruWanted.length) {
    if (!existsSync(IMGSEARCH)) {
      errors.push({ stage: 'booru', error: '找不到 imgsearch.mjs：' + IMGSEARCH })
    } else {
      log('◆ booru 链：' + booruWanted.join(' + '))
      const args = [IMGSEARCH, 'text', query, '--n', String(count), '--out', root, '--rating', rating]
      if (a.tags) args.push('--tags', String(a.tags))
      args.push('--sources', booruWanted.join(','))
      if (minPixels) args.push('--min-pixels', String(minPixels))
      const r = await runCli(process.execPath, args, {
        timeoutMs: 240000,
        env: proxy ? { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, IMGSEARCH_PROXY: proxy } : { IMGSEARCH_PROXY: 'none' },
        cwd: root,
      })
      phases.push({ phase: 'booru', code: r.code, ok: r.ok })
      if (r.json) {
        for (const e of r.json.errors || []) errors.push({ stage: 'booru:' + (e.source || '?'), ...e })
        for (const w of r.json.warnings || []) warnings.push(w)
        if (r.json.diagnosis) phases.push({ phase: 'booru-diagnosis', text: r.json.diagnosis })
        if (r.json.resolved && r.json.resolved.character) {
          phases.push({ phase: 'booru-resolved', character: r.json.resolved.character, meta: r.json.resolved.characterMeta || null })
        }
      } else if (!r.ok) {
        errors.push({ stage: 'booru', error: 'imgsearch 无 JSON（exit ' + r.code + '）：' + (r.stderr || r.error || '').slice(-300) })
      }
    }
  }

  if (huntWanted.length) {
    const clis = huntClis()
    if (!clis.length) {
      errors.push({ stage: 'hunt', error: '找不到 dsh-image-hunt/cli.mjs（该插件没装）' })
    } else {
      log('◆ 二次元图库：' + huntWanted.join(' + '))
      const sub = path.join(root, '_hunt')
      mkdirSync(sub, { recursive: true })
      // hunt 的 --engine 只收单个 id 或别名，逗号列表会直接 "未知图源" 报错退出；多源必须走 --sources。
      const args = [clis[0], query, '--n', String(count), '--out', sub, '--sources', huntWanted.join(',')]
      if (minPixels) args.push('--min-pixels', String(minPixels))
      if (a.noai) args.push('--noai')
      const r = await runCli(process.execPath, args, {
        timeoutMs: 240000,
        env: proxy ? { IMAGE_HUNT_PROXY: proxy, HTTPS_PROXY: proxy, HTTP_PROXY: proxy } : {},
        cwd: sub,
      })
      phases.push({ phase: 'hunt', code: r.code, ok: r.ok, downloaded: r.json && r.json.downloaded })
      if (r.json) {
        for (const e of r.json.errors || []) errors.push({ stage: 'hunt:' + (e.stage || '?'), ...e })
        if (!r.json.downloaded && !(r.json.errors || []).length) {
          warnings.push('hunt 侧 0 张且无报错（' + huntWanted.join('/') + '）：这些图库里该词不是有效 tag')
        }
      } else if (!r.ok) {
        errors.push({ stage: 'hunt', error: 'hunt CLI 无 JSON（exit ' + r.code + '）：' + (r.stderr || r.error || '').slice(-300) })
      }
    }
  }

  return assemble({ root, count, minPixels, errors, warnings, phases, mode: 'anime', query })
}

// ── photo ──────────────────────────────────────────────────────────────────
async function runPhoto(a) {
  const query = a._[1]
  if (!query) die('缺少关键词', 'node merge.mjs photo "赛博朋克 城市 夜景" --n 8 --engine auto')
  const count = Math.max(1, Math.min(40, Number(a.n) || 8))
  const eng = String(a.engine || (a.sources ? '' : 'auto'))
  const isIcons = eng === 'icons' || String(a.sources || '') === 'icons'
  // 网页源会混进搜索结果页的缩略图与横幅（实测 225x300 / 533x300 都过得了 480），
  // icons 是 SVG，没有像素尺寸。
  const minPixels = isIcons ? (Number(a['min-pixels']) || 0) : (Number(a['min-pixels']) > 0 ? Number(a['min-pixels']) : 640)
  const proxy = a['no-proxy'] ? '' : DEFAULT_PROXY

  const clis = huntClis()
  if (!clis.length) die('找不到 dsh-image-hunt/cli.mjs（该插件没装）')

  const base = a.dir ? path.resolve(String(a.dir)) : path.join(process.cwd(), 'images')
  mkdirSync(base, { recursive: true })

  const args = [clis[0], query, '--n', String(count), '--out', base]
  if (a.sources) args.push('--sources', String(a.sources))
  else args.push('--engine', String(a.engine || 'auto'))
  if (minPixels) args.push('--min-pixels', String(minPixels))
  if (a.collection) args.push('--collection', String(a.collection))
  if (a.color) args.push('--color', String(a.color))

  log('◆ 网页/图库源：' + (a.sources || a.engine || 'auto'))
  const r = await runCli(process.execPath, args, {
    timeoutMs: 240000,
    env: proxy ? { IMAGE_HUNT_PROXY: proxy, HTTPS_PROXY: proxy, HTTP_PROXY: proxy } : {},
    cwd: base,
  })

  const errors = []
  const warnings = []
  if (r.json) {
    for (const e of r.json.errors || []) errors.push({ stage: 'hunt:' + (e.stage || '?'), ...e })
    if (!r.json.downloaded && !(r.json.errors || []).length) {
      warnings.push('0 张且无报错：这批源对「' + query + '」没有可用结果（或代理不通被静默跳过）')
    }
  } else if (!r.ok) {
    errors.push({ stage: 'hunt', error: 'hunt CLI 无 JSON（exit ' + r.code + '）：' + (r.stderr || r.error || '').slice(-400) })
  }

  return assemble({
    root: base, count, minPixels, errors, warnings,
    phases: [{ phase: 'hunt', code: r.code, ok: r.ok, downloaded: r.json && r.json.downloaded }],
    mode: 'photo', query,
  })
}

// ── sources ────────────────────────────────────────────────────────────────
async function runSources() {
  const clis = huntClis()
  const out = {
    imageSearch: { script: IMGSEARCH, exists: existsSync(IMGSEARCH), booru: ANIME_BOORU, huntDelegated: ['pixiv', 'wallhaven', 'duitang', 'huaban'] },
    imageHunt: { cli: clis[0] || null, exists: !!clis.length, photo: PHOTO_ALL, anime: ANIME_HUNT },
    proxy: DEFAULT_PROXY || '(none)',
    charRefRoot: CHAR_REF_ROOT,
    presets: {
      anime: [...ANIME_BOORU, ...ANIME_HUNT],
      moe: [...ANIME_BOORU, ...ANIME_HUNT],
      booru: ANIME_BOORU,
      furry: ['e621', ...ANIME_HUNT],
      auto: ['baidu', 'so360', 'bing'],
      intl: ['duckduckgo', 'yandex', 'bing'],
      cc: ['openverse', 'wikimedia'],
      both: ['baidu', 'bing'],
      icons: ['icons'],
    },
  }
  return out
}

// ── main ───────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2)
const sub = argv[0]
if (!sub || sub === '-h' || sub === '--help') {
  log('用法：')
  log('  node merge.mjs anime "<关键词>" [--n 8] [--out 目录] [--rating s|q|e|any] [--tags "t1 t2"] [--sources a,b] [--engine anime|moe|booru|furry] [--min-pixels N] [--noai]')
  log('  node merge.mjs photo "<关键词>" [--n 8] [--dir 目录] [--engine auto|intl|cc|both|icons|单源] [--sources a,b] [--min-pixels N] [--collection X] [--color #fff]')
  log('  node merge.mjs sources')
  process.exit(sub ? 0 : 1)
}

const a = parseArgs(argv)
let res
if (sub === 'anime') res = await runAnime(a)
else if (sub === 'photo') res = await runPhoto(a)
else if (sub === 'sources') res = await runSources()
else die('不认识的子命令 "' + sub + '"', 'anime / photo / sources')

console.log(JSON.stringify(res, null, 2))
process.exitCode = res.ok === false ? 2 : 0
if (sub === 'sources') process.exitCode = 0
