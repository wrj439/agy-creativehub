#!/usr/bin/env node
/**
 * 手写像素画起手工具包（纯 Node，零依赖）—— 需要"不装任何包也能出图"时用这个。
 *
 *   node png_node.mjs out.png
 *
 * 内含：自写 PNG 编码器（node:zlib + 自算 CRC32）、画布、值噪声、色标、
 * 量化 + 4×4 Bayer 抖动 + 最近邻放大，以及客观自评 critique()。
 * 改 draw() 里的内容即可开始画你自己的图。
 *
 * 有 Pillow 时优先用 assets/pixel_kit.py（量化/降采样更省事）。
 */

import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

/* ── PNG 编码（8 位真彩，filter 0） ───────────────────────── */
const CRC = (() => {
	const t = new Int32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c;
	}
	return t;
})();
const crc32 = (b) => {
	let c = 0xffffffff;
	for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length, 0);
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body), 0);
	return Buffer.concat([len, body, crc]);
};
export function encodePNG(w, h, rgb) {
	const stride = w * 3;
	const raw = Buffer.alloc((stride + 1) * h);
	for (let y = 0; y < h; y++) {
		raw[y * (stride + 1)] = 0;
		raw.set(rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr[8] = 8;
	ihdr[9] = 2;
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(raw, { level: 9 })),
		chunk('IEND', Buffer.alloc(0)),
	]);
}

/* ── 画布 ─────────────────────────────────────────────────── */
export class Canvas {
	constructor(w, h) {
		this.w = w;
		this.h = h;
		this.r = new Float32Array(w * h);
		this.g = new Float32Array(w * h);
		this.b = new Float32Array(w * h);
	}
	in(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
	put(x, y, r, g, b) { x = Math.round(x); y = Math.round(y); if (!this.in(x, y)) return; const i = y * this.w + x; this.r[i] = r; this.g[i] = g; this.b[i] = b; }
	mix(x, y, r, g, b, a) { x = Math.round(x); y = Math.round(y); if (!this.in(x, y) || a <= 0) return; const i = y * this.w + x; this.r[i] += (r - this.r[i]) * a; this.g[i] += (g - this.g[i]) * a; this.b[i] += (b - this.b[i]) * a; }
	add(x, y, r, g, b, a) { x = Math.round(x); y = Math.round(y); if (!this.in(x, y) || a <= 0) return; const i = y * this.w + x; this.r[i] += r * a; this.g[i] += g * a; this.b[i] += b * a; }
	get(x, y) { x = Math.round(x); y = Math.round(y); if (!this.in(x, y)) return [0, 0, 0]; const i = y * this.w + x; return [this.r[i], this.g[i], this.b[i]]; }
}

/* ── 噪声 / 工具 ──────────────────────────────────────────── */
export const mulberry32 = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
export function hash2(x, y) { let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); n ^= n >>> 16; return ((n >>> 0) % 100003) / 100003; }
export function vnoise(x, y) {
	const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
	const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
	const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
	return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}
export function fbm(x, y, oct = 4) { let s = 0, amp = 0.5, f = 1; for (let i = 0; i < oct; i++) { s += amp * vnoise(x * f, y * f); f *= 2.03; amp *= 0.5; } return s; }
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export function ramp(stops, t) {
	t = clamp01(t);
	for (let i = 0; i < stops.length - 1; i++) {
		const a = stops[i], b = stops[i + 1];
		if (t <= b[0]) {
			const k = b[0] > a[0] ? (t - a[0]) / (b[0] - a[0]) : 0;
			return [a[1][0] + (b[1][0] - a[1][0]) * k, a[1][1] + (b[1][1] - a[1][1]) * k, a[1][2] + (b[1][2] - a[1][2]) * k];
		}
	}
	return stops.at(-1)[1].slice();
}

/* ── 量化 + 抖动 + 放大 ───────────────────────────────────── */
const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
export function flatten(c, levels = 32) {
	const out = new Uint8Array(c.w * c.h * 3);
	const step = levels > 0 ? 255 / (levels - 1) : 1;
	for (let y = 0; y < c.h; y++)
		for (let x = 0; x < c.w; x++) {
			const i = y * c.w + x;
			const bias = ((BAYER[y & 3][x & 3] + 0.5) / 16 - 0.5) * step;
			const src = [c.r[i], c.g[i], c.b[i]];
			for (let k = 0; k < 3; k++) {
				let v = src[k] + bias;
				if (levels > 0) v = Math.round(v / step) * step;
				out[i * 3 + k] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
			}
		}
	return out;
}
export function upscaleNearest(rgb, w, h, scale) {
	const out = new Uint8Array(w * scale * h * scale * 3);
	for (let y = 0; y < h * scale; y++)
		for (let x = 0; x < w * scale; x++) {
			const s = ((y / scale | 0) * w + (x / scale | 0)) * 3;
			const d = (y * w * scale + x) * 3;
			out[d] = rgb[s]; out[d + 1] = rgb[s + 1]; out[d + 2] = rgb[s + 2];
		}
	return out;
}

/* ── 自评（阈值见技能文档 §6） ───────────────────────────── */
export function critique(rgb, w, h) {
	const n = w * h;
	const rawHist = new Uint32Array(256);
	for (let i = 0; i < n; i++) rawHist[(0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2]) | 0]++;
	const distinct = [...rawHist].filter((c) => c > n * 0.0005).length;
	// 3x3 盒式模糊后再测其余指标（去掉抖动噪声）
	const lum = new Float32Array(n);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			let s = 0;
			for (let dy = -1; dy <= 1; dy++)
				for (let dx = -1; dx <= 1; dx++) {
					const xx = Math.min(w - 1, Math.max(0, x + dx)), yy = Math.min(h - 1, Math.max(0, y + dy));
					const i = (yy * w + xx) * 3;
					s += 0.299 * rgb[i] + 0.587 * rgb[i + 1] + 0.114 * rgb[i + 2];
				}
			lum[y * w + x] = s / 9;
		}
	let edge = 0, cnt = 0;
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { if (x + 1 < w) { edge += Math.abs(lum[y * w + x + 1] - lum[y * w + x]); cnt++; } if (y + 1 < h) { edge += Math.abs(lum[(y + 1) * w + x] - lum[y * w + x]); cnt++; } }
	edge /= Math.max(1, cnt);
	let flat = 0, blocks = 0, formSum = 0, formN = 0;
	for (let by = 0; by + 8 <= h; by += 8)
		for (let bx = 0; bx + 8 <= w; bx += 8) {
			let s = 0, s2 = 0;
			for (let y = by; y < by + 8; y++) for (let x = bx; x < bx + 8; x++) { const v = lum[y * w + x]; s += v; s2 += v * v; }
			const m = s / 64, sd = Math.sqrt(Math.max(0, s2 / 64 - m * m));
			blocks++;
			if (sd < 2.2) flat++;
			if (by >= h / 2) { formSum += sd; formN++; }
		}
	let blow = 0, chroma = 0;
	for (let i = 0; i < n; i++) { if (lum[i] >= 252 || lum[i] <= 3) blow++; chroma += Math.abs(rgb[i * 3] - rgb[i * 3 + 1]) + Math.abs(rgb[i * 3 + 1] - rgb[i * 3 + 2]); }
	const m = {
		edge,
		form: formSum / Math.max(1, formN),
		flatRatio: flat / Math.max(1, blocks),
		distinct,
		blowout: blow / n,
		chroma: chroma / n,
	};
	const defects = [];
	let penalty = 0;
	const floor = (code, sev, hint) => { if (sev > 0.05) { penalty += sev * 20; defects.push({ code, sev, hint }); } };
	floor('empty', clamp01((m.flatRatio - 0.86) / 0.14), '大片死区：上移地平线/加前景遮挡/给空域加细节');
	floor('featureless', clamp01((0.85 - m.edge) / 0.85), '过于匀净：加纹理与明暗变化');
	floor('noisy', clamp01((m.edge - 3.2) / 3.0), '像噪点：降颗粒/纹理密度');
	floor('flat', clamp01((2.2 - m.form) / 2.2), '下半幅没明暗：加坡面受光/环境遮蔽/前景');
	floor('banding', clamp01((18 - m.distinct) / 18), '色带：提高量化级数并保留抖动');
	floor('blown', clamp01((m.blowout - 0.03) / 0.08), '过曝：压低光晕强度');
	floor('pale', clamp01((14 - m.chroma) / 14), '偏灰：提高饱和度或换色调');
	const bonus = 8 * clamp01((m.edge - 1.0) / 1.2) + 8 * clamp01((m.form - 3.0) / 5.0) + 4 * clamp01((m.chroma - 30) / 50);
	const score = Math.max(0, Math.min(100, Math.min(100, 88 + bonus) - penalty));
	return { score: Math.round(score), defects, metrics: m };
}

/* ── 示例场景（换成你要画的东西；图层顺序见技能文档 §3） ── */
export function draw(c, rand) {
	const W = c.w, H = c.h, WL = Math.round(0.7 * H);
	// 1. 天空
	const sky = [[0, [5, 6, 20]], [0.28, [10, 15, 44]], [0.55, [22, 32, 72]], [1, [58, 70, 112]]];
	for (let y = 0; y < WL; y++) {
		const base = ramp(sky, y / WL);
		for (let x = 0; x < W; x++) {
			const n = (fbm(x * 0.02 + 3, y * 0.035 + 7, 3) - 0.5) * 9;
			c.put(x, y, base[0] + n, base[1] + n, base[2] + n * 1.2);
		}
	}
	// 2. 星野（密度 1/100，亮度取幂，最亮画十字）
	for (let i = 0; i < Math.round((W * WL) / 100); i++) {
		const x = Math.floor(rand() * W), y = Math.floor(rand() * WL);
		const b = 0.12 + 0.88 * rand() ** 3.2;
		c.add(x, y, 255, 250, 255, b);
		if (b > 0.85) {
			for (const d of [-1, 1]) { c.add(x + d, y, 220, 230, 255, b * 0.35); c.add(x, y + d, 220, 230, 255, b * 0.35); }
			c.put(x, y, 255, 255, 255);
		}
	}
	// 3. 月牙（光环只画盘外 + 暗面地球反照）
	const mx = W * 0.76, my = H * 0.16, mr = Math.max(4, H * 0.045);
	for (let dy = -mr * 6; dy <= mr * 6; dy++)
		for (let dx = -mr * 6; dx <= mr * 6; dx++) {
			const d = Math.hypot(dx, dy);
			if (d >= mr && d <= mr * 6) c.add(mx + dx, my + dy, 220, 226, 255, (1 - d / (mr * 6)) ** 3 * 0.22);
		}
	const ox = mx + mr * 0.6, oy = my - mr * 0.48;
	for (let dy = -mr - 2; dy <= mr + 2; dy++)
		for (let dx = -mr - 2; dx <= mr + 2; dx++) {
			if (Math.hypot(dx, dy) > mr) continue;
			if (Math.hypot(mx + dx - ox, my + dy - oy) <= mr * 1.08) c.mix(mx + dx, my + dy, 16, 20, 44, 0.45);
			else c.mix(mx + dx, my + dy, 252, 250, 236, 0.95);
		}
	const lightSign = mx >= W * 0.5 ? 1 : -1;
	// 5. 两层山脊（坡面受光 + 脊下遮蔽 + 脊线轮廓光）
	const ridge = (base, amp, freq, sharp, seed) => {
		const ys = [];
		for (let x = 0; x < W; x++) {
			const hh = clamp01((fbm(x * freq + seed, seed * 0.5, 5) - 0.16) / 0.84) ** sharp;
			ys.push(Math.min(base * H - amp * H * hh, WL - 2));
		}
		return ys;
	};
	for (const [ys, top, bot] of [[ridge(0.6, 0.09, 0.045, 1.9, 3), [62, 70, 110], [38, 46, 78]], [ridge(0.68, 0.11, 0.06, 1.8, 17), [32, 37, 66], [14, 17, 36]]]) {
		for (let x = 0; x < W; x++) {
			const ytop = Math.round(ys[x]);
			const slope = (ys[Math.min(W - 1, x + 2)] - ys[Math.max(0, x - 2)]) / 4;
			const facing = slope / (1 + Math.abs(slope));
			const lit = 1 + facing * lightSign * 0.42;
			const span = Math.max(1, WL - ytop);
			for (let y = ytop; y < WL; y++) {
				const f = (y - ytop) / span;
				const ao = 1 - 0.26 * (1 - f) ** 2;
				const j = (fbm(x * 0.09, y * 0.22, 3) - 0.5) * 12;
				const k = lit * ao;
				c.put(x, y, (top[0] + (bot[0] - top[0]) * f + j) * k, (top[1] + (bot[1] - top[1]) * f + j) * k, (top[2] + (bot[2] - top[2]) * f + j) * k);
			}
			c.mix(x, ytop, 225, 232, 255, 0.06 + 0.22 * Math.max(0, facing * lightSign));
		}
	}
	// 8. 水面（镜像；被镜像的内容必须在画水之前画完）
	for (let y = WL; y < H; y++) {
		const d = y - WL, src = Math.max(0, WL - 1 - d), fade = 0.85 * Math.exp(-d * 0.018);
		for (let x = 0; x < W; x++) {
			const wob = Math.sin(d * 0.5 + x * 0.08) * (0.6 + d * 0.05) + (fbm(x * 0.06, d * 0.3, 3) - 0.5) * (1 + d * 0.12);
			const [sr, sg, sb] = c.get(x + wob, src);
			const rip = fbm(x * 0.11, d * 0.55, 3) + fbm(x * 0.42, d * 1.6, 2) * 0.5;
			const rl = clamp01((rip - 0.9) / 0.5);
			c.put(x, y, sr * fade + rl * 30, sg * fade + rl * 34, sb * fade + rl * 46);
		}
	}
	// 12. 暗角
	for (let y = 0; y < H; y++)
		for (let x = 0; x < W; x++) {
			const dd = Math.hypot((x / W - 0.5) * 1.05, (y / H - 0.5) * 0.95);
			const k = 1 - clamp01((dd - 0.55) / 0.62) * 0.38;
			const i = y * W + x;
			c.r[i] *= k; c.g[i] *= k * 0.99; c.b[i] *= k;
		}
}

if (process.argv[1]?.endsWith('png_node.mjs')) {
	const out = process.argv[2] ?? 'pixel_kit_node.png';
	const c = new Canvas(341, 213);
	draw(c, mulberry32(7));
	const grid = flatten(c, 32);
	const judged = critique(grid, c.w, c.h);
	writeFileSync(out, encodePNG(c.w * 4, c.h * 4, upscaleNearest(grid, c.w, c.h, 4)));
	console.log(`${out}  网格 ${c.w}x${c.h}  放大 x4`);
	console.log(`score ${judged.score}/100 ${judged.defects.length ? '— ' + judged.defects.map((d) => `${d.code}(${(d.sev * 100) | 0}%)`).join(', ') : '— 无缺陷'}`);
	for (const d of judged.defects) console.log(`  ! ${d.code} — ${d.hint}`);
	if (judged.defects.length) console.log('  → 有缺陷不算成品：改配方参数后重渲');
}
