#!/usr/bin/env python
"""手写像素画起手工具包（Python + Pillow）。

复制本文件到工作目录，改 draw() 里的内容，然后：
    python pixel_kit.py out.png

自带一个最小可用示例（夜空 + 星野 + 月牙 + 两层山脊 + 湖面倒影 + 暗角），
以及客观自评 critique()（阈值见技能文档 §6，起手就给"我满意了吗"一个客观依据）。

解释器用完整路径调用，例：%LOCALAPPDATA%\\Python\\bin\\python.exe
（PATH 上的 python 是 WindowsApps 别名，会报 "Python was not found"）
"""
import math
import sys

from PIL import Image

BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]


# ─────────────────────────── 画布 ───────────────────────────
def rnd(v):
    """就近取整。**不要用 round()**：Python 的 round 是银行家舍入，坐标落在 x.5 时
    会把一整列/行漏掉（圆、光晕只写到隔一列上，出 2px 竖条）。"""
    return int(math.floor(v + 0.5))


class Canvas:
    def __init__(self, w, h):
        self.w, self.h = w, h
        n = w * h
        self.r = [0.0] * n
        self.g = [0.0] * n
        self.b = [0.0] * n

    def _i(self, x, y):
        return y * self.w + x

    def inside(self, x, y):
        return 0 <= x < self.w and 0 <= y < self.h

    def put(self, x, y, r, g, b):
        x, y = rnd(x), rnd(y)
        if not self.inside(x, y):
            return
        i = self._i(x, y)
        self.r[i], self.g[i], self.b[i] = r, g, b

    def mix(self, x, y, r, g, b, a):
        x, y = rnd(x), rnd(y)
        if not self.inside(x, y) or a <= 0:
            return
        i = self._i(x, y)
        self.r[i] += (r - self.r[i]) * a
        self.g[i] += (g - self.g[i]) * a
        self.b[i] += (b - self.b[i]) * a

    def add(self, x, y, r, g, b, a):
        x, y = rnd(x), rnd(y)
        if not self.inside(x, y) or a <= 0:
            return
        i = self._i(x, y)
        self.r[i] += r * a
        self.g[i] += g * a
        self.b[i] += b * a

    def get(self, x, y):
        x, y = rnd(x), rnd(y)
        if not self.inside(x, y):
            return (0.0, 0.0, 0.0)
        i = self._i(x, y)
        return (self.r[i], self.g[i], self.b[i])

    def to_grid(self, levels=32, dither=True):
        """量化 + Bayer 抖动 -> 网格 PIL 图（未放大，供 critique 用）。"""
        step = 255.0 / (levels - 1) if levels > 0 else 1.0
        img = Image.new("RGB", (self.w, self.h))
        px = img.load()
        for y in range(self.h):
            for x in range(self.w):
                i = self._i(x, y)
                bias = ((BAYER[y & 3][x & 3] + 0.5) / 16.0 - 0.5) * step if dither else 0.0
                vals = []
                for v in (self.r[i], self.g[i], self.b[i]):
                    v = v + bias
                    if levels > 0:
                        v = round(v / step) * step
                    vals.append(0 if v < 0 else (255 if v > 255 else int(round(v))))
                px[x, y] = tuple(vals)
        return img

    def save(self, path, scale=4, levels=32, dither=True):
        grid = self.to_grid(levels, dither)
        grid.resize((self.w * scale, self.h * scale), Image.NEAREST).save(path)
        return grid


# ─────────────────────────── 噪声 ───────────────────────────
def hash2(x, y):
    n = (int(x) * 374761393 + int(y) * 668265263) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) % 100003) / 100003.0


def vnoise(x, y):
    xi, yi = math.floor(x), math.floor(y)
    xf, yf = x - xi, y - yi
    u = xf * xf * (3 - 2 * xf)
    v = yf * yf * (3 - 2 * yf)
    a, b = hash2(xi, yi), hash2(xi + 1, yi)
    c, d = hash2(xi, yi + 1), hash2(xi + 1, yi + 1)
    return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v


def fbm(x, y, octaves=4):
    s, amp, f = 0.0, 0.5, 1.0
    for _ in range(octaves):
        s += amp * vnoise(x * f, y * f)
        f *= 2.03
        amp *= 0.5
    return s


def ramp(stops, t):
    """stops = [(0.0,(r,g,b)), (0.5,(...)), ...]"""
    t = 0.0 if t < 0 else (1.0 if t > 1 else t)
    for i in range(len(stops) - 1):
        a, b = stops[i], stops[i + 1]
        if t <= b[0]:
            k = (t - a[0]) / (b[0] - a[0]) if b[0] > a[0] else 0.0
            return tuple(a[1][j] + (b[1][j] - a[1][j]) * k for j in range(3))
    return stops[-1][1]


def clamp01(v):
    return 0.0 if v < 0 else (1.0 if v > 1 else v)


# ─────────────────────────── 自评 ───────────────────────────
def measure(img):
    """在网格图上测指标。除 distinct 外都先 3x3 盒式模糊（去掉抖动噪声）。"""
    w, h = img.size
    try:
        pix = list(img.get_flattened_data())  # Pillow >= 12 的新名字
    except AttributeError:
        pix = list(img.getdata())
    raw_hist = [0] * 256
    for r, g, b in pix:
        raw_hist[int(0.299 * r + 0.587 * g + 0.114 * b)] += 1
    n = w * h
    distinct = sum(1 for c in raw_hist if c > n * 0.0005)

    lum = [0.0] * n
    for y in range(h):
        for x in range(w):
            acc = [0.0, 0.0, 0.0]
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    xx = min(w - 1, max(0, x + dx))
                    yy = min(h - 1, max(0, y + dy))
                    p = pix[yy * w + xx]
                    acc[0] += p[0]
                    acc[1] += p[1]
                    acc[2] += p[2]
            lum[y * w + x] = (0.299 * acc[0] + 0.587 * acc[1] + 0.114 * acc[2]) / 9.0

    mean = sum(lum) / n
    std = math.sqrt(sum((v - mean) ** 2 for v in lum) / n)
    edge = 0.0
    cnt = 0
    for y in range(h):
        for x in range(w):
            if x + 1 < w:
                edge += abs(lum[y * w + x + 1] - lum[y * w + x])
                cnt += 1
            if y + 1 < h:
                edge += abs(lum[(y + 1) * w + x] - lum[y * w + x])
                cnt += 1
    edge /= max(1, cnt)

    B = 8
    flat = blocks = 0
    form_sum = form_n = 0
    for by in range(0, h - B + 1, B):
        for bx in range(0, w - B + 1, B):
            vals = [lum[(by + yy) * w + bx + xx] for yy in range(B) for xx in range(B)]
            m = sum(vals) / len(vals)
            sd = math.sqrt(max(0.0, sum(v * v for v in vals) / len(vals) - m * m))
            blocks += 1
            if sd < 2.2:
                flat += 1
            if by >= h // 2:
                form_sum += sd
                form_n += 1
    blow = sum(1 for v in lum if v >= 252 or v <= 3) / n
    chroma = sum(abs(p[0] - p[1]) + abs(p[1] - p[2]) for p in pix) / n
    return {
        "edge": edge,
        "form": form_sum / max(1, form_n),
        "flatRatio": flat / max(1, blocks),
        "distinct": distinct,
        "std": std,
        "blowout": blow,
        "chroma": chroma,
    }


def judge(m):
    """floor 检查 + 分级加分。分数封顶在加分之后、扣分之前（否则上限会吃掉扣分）。"""
    defects = []
    penalty = 0.0

    def floor(code, severity, hint):
        nonlocal penalty
        if severity > 0.05:
            penalty += severity * 100.0 * 0.2
            defects.append((code, severity, hint))

    floor("empty", clamp01((m["flatRatio"] - 0.86) / 0.14), "大片死区：上移地平线/加前景遮挡/给空域加细节")
    floor("featureless", clamp01((0.85 - m["edge"]) / 0.85), "过于匀净：加纹理与明暗变化")
    floor("noisy", clamp01((m["edge"] - 3.2) / 3.0), "像噪点：降颗粒/纹理密度")
    floor("flat", clamp01((2.2 - m["form"]) / 2.2), "下半幅没明暗：加坡面受光/环境遮蔽/前景")
    floor("banding", clamp01((18 - m["distinct"]) / 18), "色带：提高量化级数并保留抖动")
    floor("blown", clamp01((m["blowout"] - 0.03) / 0.08), "过曝：压低光晕强度")
    floor("pale", clamp01((14 - m["chroma"]) / 14), "偏灰：提高饱和度或换色调")
    floor("harsh", clamp01((m["std"] - 58) / 40), "反差过猛：减弱受光倍率")

    bonus = (8 * clamp01((m["edge"] - 1.0) / 1.2)
             + 8 * clamp01((m["form"] - 3.0) / 5.0)
             + 4 * clamp01((m["chroma"] - 30) / 50))
    score = max(0.0, min(100.0, min(100.0, 88 + bonus) - penalty))
    return int(round(score)), defects


def critique(img):
    m = measure(img)
    score, defects = judge(m)
    text = f"score {score}/100"
    text += " — 无缺陷" if not defects else " — " + ", ".join(f"{c}({int(s * 100)}%)" for c, s, _ in defects)
    return score, defects, m, text


# ─────────────────────────── 示例场景 ───────────────────────────
def draw(c):
    """最小示例：换成你要画的东西。注意图层顺序见技能文档 §3。"""
    W, H = c.w, c.h
    WL = int(0.70 * H)  # 水位线

    # 1. 天空
    sky = [(0.0, (5, 6, 20)), (0.28, (10, 15, 44)), (0.55, (22, 32, 72)), (1.0, (58, 70, 112))]
    for y in range(WL):
        base = ramp(sky, y / WL)
        for x in range(W):
            n = (fbm(x * 0.02 + 3, y * 0.035 + 7, 3) - 0.5) * 9.0
            c.put(x, y, base[0] + n, base[1] + n, base[2] + n * 1.2)

    # 2. 星野（密度 1/100，亮度取幂）
    import random
    random.seed(7)
    for _ in range(int(W * WL / 100)):
        x, y = random.randrange(W), random.randrange(WL)
        b = 0.12 + 0.88 * (random.random() ** 3.2)
        c.add(x, y, 255, 250, 255, b)
        if b > 0.85:
            for d in (-1, 1):
                c.add(x + d, y, 220, 230, 255, b * 0.35)
                c.add(x, y + d, 220, 230, 255, b * 0.35)
            c.put(x, y, 255, 255, 255)

    # 3. 月牙（光环只画盘外 + 暗面地球反照）
    mx, my, mr = W * 0.76, H * 0.16, max(4.0, H * 0.045)
    for dy in range(int(-mr * 6), int(mr * 6) + 1):
        for dx in range(int(-mr * 6), int(mr * 6) + 1):
            d = math.hypot(dx, dy)
            if mr <= d <= mr * 6:
                c.add(mx + dx, my + dy, 220, 226, 255, (1 - d / (mr * 6)) ** 3 * 0.22)
    ox, oy = mx + mr * 0.6, my - mr * 0.48
    for dy in range(int(-mr) - 2, int(mr) + 3):
        for dx in range(int(-mr) - 2, int(mr) + 3):
            if math.hypot(dx, dy) > mr:
                continue
            if math.hypot(mx + dx - ox, my + dy - oy) <= mr * 1.08:
                c.mix(mx + dx, my + dy, 16, 20, 44, 0.45)      # 暗面
            else:
                c.mix(mx + dx, my + dy, 252, 250, 236, 0.95)   # 亮部
    light_sign = 1 if mx >= W * 0.5 else -1

    # 4/5. 两层山脊（坡面受光 + 脊下遮蔽 + 脊线轮廓光）
    def ridge(base, amp, freq, sharp, seed):
        ys = []
        for x in range(W):
            hh = clamp01((fbm(x * freq + seed, seed * 0.5, 5) - 0.16) / 0.84) ** sharp
            ys.append(min(base * H - amp * H * hh, WL - 2))
        return ys

    for ys, top, bot, near in ((ridge(0.60, 0.09, 0.045, 1.9, 3.0), (62, 70, 110), (38, 46, 78), False),
                               (ridge(0.68, 0.11, 0.060, 1.8, 17.0), (32, 37, 66), (14, 17, 36), True)):
        for x in range(W):
            ytop = int(round(ys[x]))
            slope = (ys[min(W - 1, x + 2)] - ys[max(0, x - 2)]) / 4.0
            facing = slope / (1 + abs(slope))
            lit = 1 + facing * light_sign * 0.42
            span = max(1, WL - ytop)
            for y in range(ytop, WL):
                f = (y - ytop) / span
                ao = 1 - 0.26 * (1 - f) ** 2
                j = (fbm(x * 0.09, y * 0.22, 3) - 0.5) * 12
                k = lit * ao
                c.put(x, y, (top[0] + (bot[0] - top[0]) * f + j) * k,
                      (top[1] + (bot[1] - top[1]) * f + j) * k,
                      (top[2] + (bot[2] - top[2]) * f + j) * k)
            c.mix(x, ytop, 225, 232, 255, 0.06 + 0.22 * max(0.0, facing * light_sign))

    # 8. 水面（镜像采样：只采得到此刻已画好的像素）
    for y in range(WL, H):
        d = y - WL
        src = max(0, WL - 1 - d)
        fade = 0.85 * math.exp(-d * 0.018)
        for x in range(W):
            wob = math.sin(d * 0.5 + x * 0.08) * (0.6 + d * 0.05) + (fbm(x * 0.06, d * 0.3, 3) - 0.5) * (1 + d * 0.12)
            sr, sg, sb = c.get(x + wob, src)
            rip = fbm(x * 0.11, d * 0.55, 3) + fbm(x * 0.42, d * 1.6, 2) * 0.5
            rl = clamp01((rip - 0.9) / 0.5)
            c.put(x, y, sr * fade + rl * 30, sg * fade + rl * 34, sb * fade + rl * 46)

    # 12. 暗角
    for y in range(H):
        for x in range(W):
            u, v = x / W, y / H
            dd = math.hypot((u - 0.5) * 1.05, (v - 0.5) * 0.95)
            k = 1 - clamp01((dd - 0.55) / 0.62) * 0.38
            i = y * W + x
            c.r[i] *= k
            c.g[i] *= k * 0.99
            c.b[i] *= k


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "pixel_kit_demo.png"
    c = Canvas(341, 213)
    draw(c)
    grid = c.save(out, scale=4, levels=32)
    score, defects, metrics, text = critique(grid)
    print(f"{out}  网格 {c.w}x{c.h}  放大 x4")
    print(text)
    for code, sev, hint in defects:
        print(f"  ! {code} {int(sev * 100)}% — {hint}")
    print("  指标 " + " ".join(f"{k}={v:.3f}" for k, v in metrics.items()))
    if defects:
        print("  → 有缺陷不算成品：改 §4 配方里的对应参数后重渲")


if __name__ == "__main__":
    main()
