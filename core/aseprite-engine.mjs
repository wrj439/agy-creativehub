import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expandTilde, getDataRoot, getDefaultPicRoot, loadSettings, PLUGIN_ROOT, resolveExecutableOnPath } from './settings-store.mjs';

const execFileAsync = promisify(execFile);

const DEFAULT_ASEPRITE_DIR = path.join(getDataRoot(), 'tools', 'aseprite');
const DEFAULT_CODEC_PATH = path.join(PLUGIN_ROOT, 'vendor', 'dsh-aseprite', 'ase-codec.js');

export function resolveAsepritePaths(customSettings = null) {
  const s = customSettings || loadSettings();
  const cfgArt = s.artStudio || {};
  const pathHit = resolveExecutableOnPath('aseprite');
  const candidates = [
    cfgArt.asepriteExePath ? expandTilde(cfgArt.asepriteExePath) : '',
    process.env.ASEPRITE_PATH ? expandTilde(process.env.ASEPRITE_PATH) : '',
    path.join(DEFAULT_ASEPRITE_DIR, 'Aseprite.exe'),
    path.join(DEFAULT_ASEPRITE_DIR, 'aseprite.exe'),
    path.join(DEFAULT_ASEPRITE_DIR, 'bin', 'aseprite.exe'),
    path.join(DEFAULT_ASEPRITE_DIR, 'aseprite'),
    pathHit,
    'C:\\Program Files\\Aseprite\\Aseprite.exe',
    'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Aseprite\\Aseprite.exe',
    '/Applications/Aseprite.app/Contents/MacOS/aseprite',
  ].filter(Boolean);

  const asepriteExe = candidates.find((p) => fs.existsSync(p)) || candidates[0];
  const exeExists = fs.existsSync(asepriteExe);
  const dshAsepriteCodecPath = cfgArt.dshAsepriteCodecPath
    ? expandTilde(cfgArt.dshAsepriteCodecPath)
    : DEFAULT_CODEC_PATH;
  const outputDir = path.resolve(expandTilde(cfgArt.pixelOutputDir || path.join(getDefaultPicRoot(), 'pixel')));

  return {
    asepriteExe,
    exeExists,
    installDir: DEFAULT_ASEPRITE_DIR,
    dshAsepriteCodecPath,
    dshAsepriteExists: fs.existsSync(dshAsepriteCodecPath),
    outputDir,
  };
}

export async function getAsepriteStatus(customSettings = null) {
  const paths = resolveAsepritePaths(customSettings);
  let version = null;
  let headlessReady = false;
  let error = null;

  if (paths.exeExists) {
    try {
      const { stdout, stderr } = await execFileAsync(paths.asepriteExe, ['--version'], {
        timeout: 10000,
        windowsHide: true,
      });
      version = (stdout || stderr || '').trim() || 'unknown';
      headlessReady = true;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  } else {
    error = `aseprite.exe not found at ${paths.asepriteExe}`;
  }

  return {
    ok: headlessReady || paths.dshAsepriteExists,
    headlessReady,
    version,
    error,
    ...paths,
  };
}

export async function execAsepriteCli(args = [], opts = {}, customSettings = null) {
  const paths = resolveAsepritePaths(customSettings);
  if (!paths.exeExists) {
    throw new Error(`aseprite.exe not found: ${paths.asepriteExe}`);
  }
  const { stdout, stderr } = await execFileAsync(paths.asepriteExe, args, {
    timeout: Number(opts.timeoutMs) || 60000,
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  });
  return {
    asepriteExe: paths.asepriteExe,
    args,
    stdout: (stdout || '').trim(),
    stderr: (stderr || '').trim(),
  };
}

function luaQuote(val) {
  return JSON.stringify(String(val ?? ''));
}

function buildDeclarativeLua(opts) {
  const w = Math.max(1, Number(opts.width) || 64);
  const h = Math.max(1, Number(opts.height) || 64);
  const outAse = path.resolve(expandTilde(opts.outAseprite));
  const layers = Array.isArray(opts.layers) && opts.layers.length
    ? opts.layers
    : [{ name: 'base' }, { name: 'fx' }];
  const frameCount = Math.max(1, Number(opts.frameCount) || (Array.isArray(opts.frames) ? opts.frames.length : 4));
  const defaultDurSec = Math.max(0.02, (Number(opts.durationMs) || 120) / 1000);
  const tags = Array.isArray(opts.tags) && opts.tags.length
    ? opts.tags
    : [{ name: 'idle', from: 1, to: frameCount, aniDir: 'PING_PONG' }];

  const lines = [
    `local spr = Sprite(${w}, ${h}, ColorMode.RGB)`,
    `spr.layers[1].name = ${luaQuote(layers[0].name || 'base')}`,
  ];
  for (let i = 1; i < layers.length; i++) {
    lines.push(`local lyr_${i} = spr:newLayer()`);
    lines.push(`lyr_${i}.name = ${luaQuote(layers[i].name || `layer_${i + 1}`)}`);
    if (layers[i].opacity != null) lines.push(`lyr_${i}.opacity = ${Math.max(0, Math.min(255, Number(layers[i].opacity)))}`);
  }
  lines.push(`spr.frames[1].duration = ${defaultDurSec}`);
  for (let f = 2; f <= frameCount; f++) {
    lines.push(`local fr = spr:newEmptyFrame()`);
    const dur = Array.isArray(opts.durations) && opts.durations[f - 1]
      ? Math.max(0.02, Number(opts.durations[f - 1]) / 1000)
      : defaultDurSec;
    lines.push(`fr.duration = ${dur}`);
  }
  if (Array.isArray(opts.frames)) {
    opts.frames.forEach((frameSpec, idx) => {
      const fIdx = idx + 1;
      const cels = Array.isArray(frameSpec?.cels)
        ? frameSpec.cels
        : frameSpec?.image
          ? [{ layer: frameSpec.layer || layers[0].name || 'base', image: frameSpec.image }]
          : [];
      for (const celSpec of cels) {
        if (!celSpec?.image) continue;
        const imgPath = path.resolve(expandTilde(celSpec.image));
        lines.push(`do`);
        lines.push(`  local srcImg = Image{ fromFile=${luaQuote(imgPath)} }`);
        lines.push(`  if srcImg then`);
        lines.push(`    for _, lyr in ipairs(spr.layers) do`);
        lines.push(`      if lyr.name == ${luaQuote(celSpec.layer || layers[0].name || 'base')} then`);
        lines.push(`        spr:newCel(lyr, ${fIdx}, srcImg, Point(${Number(celSpec.x) || 0}, ${Number(celSpec.y) || 0}))`);
        lines.push(`      end`);
        lines.push(`    end`);
        lines.push(`  end`);
        lines.push(`end`);
      }
    });
  }
  for (const t of tags) {
    const fromF = Math.max(1, Number(t.from) || 1);
    const toF = Math.min(frameCount, Math.max(fromF, Number(t.to) || frameCount));
    lines.push(`local tag = spr:newTag(${fromF}, ${toF})`);
    lines.push(`tag.name = ${luaQuote(t.name || 'anim')}`);
    if (t.aniDir && ['FORWARD', 'REVERSE', 'PING_PONG', 'PING_PONG_REVERSE'].includes(t.aniDir)) {
      lines.push(`tag.aniDir = AniDir.${t.aniDir}`);
    }
  }
  lines.push(`spr:saveAs(${luaQuote(outAse)})`);
  lines.push(`print("ASEPRITE_SAVED:" .. ${luaQuote(outAse)})`);
  return lines.join('\n');
}

export async function runAsepriteBuild(opts = {}, customSettings = null) {
  const paths = resolveAsepritePaths(customSettings);
  fs.mkdirSync(paths.outputDir, { recursive: true });
  const outAse = opts.outAseprite
    ? path.resolve(expandTilde(opts.outAseprite))
    : path.join(paths.outputDir, `sprite_${Date.now()}.aseprite`);
  fs.mkdirSync(path.dirname(outAse), { recursive: true });

  let tempLua = null;
  let scriptPath = opts.scriptFile ? path.resolve(expandTilde(opts.scriptFile)) : null;
  if (!scriptPath) {
    const luaCode = opts.luaScript || buildDeclarativeLua({ ...opts, outAseprite: outAse });
    tempLua = path.join(os.tmpdir(), `agy_ase_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.lua`);
    fs.writeFileSync(tempLua, luaCode, 'utf8');
    scriptPath = tempLua;
  }

  const cliArgs = ['-b'];
  if (opts.params && typeof opts.params === 'object') {
    for (const [k, v] of Object.entries(opts.params)) {
      cliArgs.push('--script-param', `${k}=${String(v)}`);
    }
  }
  cliArgs.push('--script-param', `out=${outAse}`);
  cliArgs.push('--script', scriptPath);

  let cliResult;
  try {
    cliResult = await execAsepriteCli(cliArgs, { timeoutMs: opts.timeoutMs }, customSettings);
  } finally {
    if (tempLua && fs.existsSync(tempLua)) {
      try { fs.unlinkSync(tempLua); } catch {}
    }
  }

  let exported = null;
  if (fs.existsSync(outAse) && (opts.exportSheet || opts.exportJson || opts.exportGif)) {
    exported = await runAsepriteExport(
      {
        src: outAse,
        outSheet: opts.exportSheet === true ? outAse.replace(/\.aseprite$/i, '_sheet.png') : opts.exportSheet,
        outJson: opts.exportJson === true ? outAse.replace(/\.aseprite$/i, '.json') : opts.exportJson,
        outGif: opts.exportGif === true ? outAse.replace(/\.aseprite$/i, '.gif') : opts.exportGif,
        scale: opts.scale,
      },
      customSettings,
    );
  }

  return {
    ok: fs.existsSync(outAse),
    outAseprite: outAse,
    cli: cliResult,
    exported,
  };
}

export async function runAsepriteExport(opts = {}, customSettings = null) {
  const src = path.resolve(expandTilde(String(opts.src || '').trim()));
  if (!opts.src || !fs.existsSync(src)) {
    throw new Error(`Source .aseprite file not found: ${opts.src || '(empty)'}`);
  }
  const results = {};
  const scale = Number(opts.scale) > 1 ? Number(opts.scale) : 0;

  if (opts.outSheet || opts.outJson) {
    const args = ['-b', src];
    if (opts.tag) args.push('--tag', String(opts.tag));
    if (opts.layer) args.push('--layer', String(opts.layer));
    if (scale) args.push('--scale', String(scale));
    args.push('--sheet-type', String(opts.sheetType || 'horizontal'));
    if (opts.outSheet) {
      const sheetPath = path.resolve(expandTilde(opts.outSheet));
      fs.mkdirSync(path.dirname(sheetPath), { recursive: true });
      args.push('--sheet', sheetPath);
      results.outSheet = sheetPath;
    }
    if (opts.outJson) {
      const jsonPath = path.resolve(expandTilde(opts.outJson));
      fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
      args.push('--data', jsonPath, '--format', 'json-array', '--list-tags', '--list-layers');
      results.outJson = jsonPath;
    }
    results.sheetCli = await execAsepriteCli(args, {}, customSettings);
  }

  if (opts.outGif) {
    const gifPath = path.resolve(expandTilde(opts.outGif));
    fs.mkdirSync(path.dirname(gifPath), { recursive: true });
    const args = ['-b', src];
    if (opts.tag) args.push('--tag', String(opts.tag));
    if (opts.layer) args.push('--layer', String(opts.layer));
    if (scale) args.push('--scale', String(scale));
    args.push('--save-as', gifPath);
    results.outGif = gifPath;
    results.gifCli = await execAsepriteCli(args, {}, customSettings);
  }

  return { ok: true, src, ...results };
}
