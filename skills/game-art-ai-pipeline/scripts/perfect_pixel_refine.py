#!/usr/bin/env python3
"""FFT + Sobel pixel grid detection and majority-sampling quantizer (perfectPixel style).

Turns blurry/upscaled AI pixel art into crisp, grid-aligned true pixel art.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import deque
from pathlib import Path
from typing import Literal

import numpy as np
from PIL import Image


def _estimate_period_1d(signal: np.ndarray, min_cell: int = 2, max_cell: int = 16) -> int:
    """Detect dominant periodic cell step from a 1D FFT spectrum along an axis."""
    n = len(signal)
    if n < min_cell * 4:
        return 1
    sig = signal - np.mean(signal)
    spec = np.abs(np.fft.rfft(sig))
    # Search candidate pixel block sizes in [min_cell, max_cell] -> frequency indices [n/max_cell, n/min_cell]
    lo = max(8, n // max_cell)
    hi = min(len(spec) - 1, n // max(2, min_cell))
    if hi <= lo:
        return 1
    sub = spec[lo : hi + 1]
    peak_idx = int(np.argmax(sub)) + lo
    # Prefer the finest true-pixel harmonic if strong (>= 55% of global peak) at 2x/3x frequency
    peak_val = float(spec[peak_idx])
    for mult in (3, 2):
        cand = peak_idx * mult
        if lo <= cand <= hi:
            win = spec[max(lo, cand - 2) : min(hi, cand + 2) + 1]
            if len(win) > 0 and float(win.max()) >= 0.55 * peak_val:
                peak_idx = max(lo, cand - 2) + int(np.argmax(win))
                break
    period = int(round(n / float(peak_idx)))
    return max(min_cell, min(max_cell, period))


def detect_grid_fft(rgb: np.ndarray, min_cell: int = 2, max_cell: int = 16) -> tuple[int, int]:
    """Estimate pixel cell width and height using grayscale 2D FFT axis profiles."""
    gray = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    # Sobel-like high-pass differences highlight pixel cell boundaries cleanly
    gx = np.abs(np.diff(gray, axis=1, prepend=gray[:, :1])).mean(axis=0)
    gy = np.abs(np.diff(gray, axis=0, prepend=gray[:1, :])).mean(axis=1)
    cw = _estimate_period_1d(gx, min_cell=min_cell, max_cell=max_cell)
    ch = _estimate_period_1d(gy, min_cell=min_cell, max_cell=max_cell)
    # AI sprites normally have square pixels; snap close estimates to square
    if abs(cw - ch) <= 2:
        avg = int(round((cw + ch) / 2.0))
        return avg, avg
    return cw, ch


def snap_phase_sobel(rgb: np.ndarray, cell_w: int, cell_h: int) -> tuple[int, int]:
    """Find grid phase offset (ox, oy) aligning cell boundaries to strongest Sobel edges."""
    gray = (0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]).astype(np.float32)
    gx = np.abs(np.roll(gray, -1, axis=1) - np.roll(gray, 1, axis=1)).sum(axis=0)
    gy = np.abs(np.roll(gray, -1, axis=0) - np.roll(gray, 1, axis=0)).sum(axis=1)

    ox = max(range(max(1, cell_w)), key=lambda o: float(gx[o::max(1, cell_w)].sum()))
    oy = max(range(max(1, cell_h)), key=lambda o: float(gy[o::max(1, cell_h)].sum()))
    return ox, oy


def remove_border_bg(rgba: np.ndarray, tolerance: int = 24) -> np.ndarray:
    """Flood-fill background connected to the 4 outer edges without punching interior whites."""
    h, w, _ = rgba.shape
    out = rgba.copy()
    # Estimate background RGB from dominant color along the entire 4-edge border ring
    border = np.concatenate(
        [out[0, :, :3], out[h - 1, :, :3], out[:, 0, :3], out[:, w - 1, :3]],
        axis=0,
    )
    bq = (border >> 3).astype(np.int32)
    bkeys = (bq[:, 0] << 10) | (bq[:, 1] << 5) | bq[:, 2]
    bvals, bcounts = np.unique(bkeys, return_counts=True)
    dom_key = bvals[int(np.argmax(bcounts))]
    bg = np.median(border[bkeys == dom_key].astype(np.int16), axis=0)

    rgb16 = out[:, :, :3].astype(np.int16)
    diff = np.max(np.abs(rgb16 - bg), axis=2)
    mask_candidate = diff <= tolerance

    visited = np.zeros((h, w), dtype=bool)
    q: deque[tuple[int, int]] = deque()
    for x in range(w):
        for y in (0, h - 1):
            if mask_candidate[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if mask_candidate[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))

    while q:
        cy, cx = q.popleft()
        out[cy, cx, 3] = 0
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and mask_candidate[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))
    return out


def sample_cells(
    rgba: np.ndarray,
    cell_w: int,
    cell_h: int,
    ox: int,
    oy: int,
    method: Literal["majority", "center", "median"] = "majority",
) -> np.ndarray:
    """Sample each aligned grid cell into a crisp 1x true-pixel RGBA grid."""
    h, w, _ = rgba.shape
    cols = max(1, (w - ox) // cell_w)
    rows = max(1, (h - oy) // cell_h)
    out = np.zeros((rows, cols, 4), dtype=np.uint8)

    for r in range(rows):
        y0 = oy + r * cell_h
        y1 = min(h, y0 + cell_h)
        yc = (y0 + y1) // 2
        for c in range(cols):
            x0 = ox + c * cell_w
            x1 = min(w, x0 + cell_w)
            xc = (x0 + x1) // 2
            patch = rgba[y0:y1, x0:x1]
            if method == "center":
                out[r, c] = rgba[yc, xc]
                continue
            alpha_mean = float(patch[:, :, 3].mean())
            if alpha_mean < 128.0:
                out[r, c] = (0, 0, 0, 0)
                continue
            opaque = patch[patch[:, :, 3] >= 128]
            if len(opaque) == 0:
                out[r, c] = (0, 0, 0, 0)
                continue
            if method == "median":
                med = np.median(opaque, axis=0)
                out[r, c] = np.clip(np.round(med), 0, 255).astype(np.uint8)
            else:
                # Bucket colors by >>3 (32 levels/channel) so slight AI compression noise merges cleanly
                q = (opaque[:, :3] >> 3).astype(np.int32)
                keys = (q[:, 0] << 10) | (q[:, 1] << 5) | q[:, 2]
                vals, counts = np.unique(keys, return_counts=True)
                best_key = vals[int(np.argmax(counts))]
                members = opaque[keys == best_key]
                med_rgb = np.round(np.median(members[:, :3], axis=0)).astype(np.uint8)
                out[r, c] = (int(med_rgb[0]), int(med_rgb[1]), int(med_rgb[2]), 255)
    return out


def refine_pixel_art(
    in_path: Path,
    out_path: Path,
    cell_size: int = 0,
    grid_size: int = 0,
    sample: Literal["majority", "center", "median"] = "majority",
    remove_bg: bool = False,
    tolerance: int = 24,
    colors: int = 0,
    scale: int = 1,
) -> dict[str, object]:
    """Run the complete FFT/Sobel/cell-sampling refinement and save crisp PNG."""
    with Image.open(in_path) as im:
        rgba = np.array(im.convert("RGBA"), dtype=np.uint8)

    if remove_bg:
        rgba = remove_border_bg(rgba, tolerance=tolerance)

    h, w, _ = rgba.shape
    if grid_size > 0:
        cw = max(1, w // grid_size)
        ch = max(1, h // grid_size)
    elif cell_size > 0:
        cw = ch = cell_size
    else:
        cw, ch = detect_grid_fft(rgba[:, :, :3])

    ox, oy = snap_phase_sobel(rgba[:, :, :3], cw, ch)
    grid_rgba = sample_cells(rgba, cw, ch, ox, oy, method=sample)

    pil_grid = Image.fromarray(grid_rgba, mode="RGBA")
    if colors > 0:
        # Quantize RGB while preserving exact binary alpha
        alpha = pil_grid.getchannel("A")
        quant = pil_grid.convert("RGB").quantize(colors=colors, method=Image.Quantize.MEDIANCUT).convert("RGBA")
        quant.putalpha(alpha)
        pil_grid = quant

    if scale > 1:
        pil_out = pil_grid.resize((pil_grid.width * scale, pil_grid.height * scale), Image.Resampling.NEAREST)
    else:
        pil_out = pil_grid

    out_path.parent.mkdir(parents=True, exist_ok=True)
    pil_out.save(out_path, format="PNG")
    return {
        "input": str(in_path),
        "input_size": [w, h],
        "detected_cell": [cw, ch],
        "phase_offset": [ox, oy],
        "grid_size": [pil_grid.width, pil_grid.height],
        "output_size": [pil_out.width, pil_out.height],
        "out": str(out_path),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Clean AI pseudo-pixel art into grid-aligned crisp pixels.")
    parser.add_argument("--input", required=True, help="Source image path")
    parser.add_argument("--out", required=True, help="Destination PNG path")
    parser.add_argument("--cell-size", type=int, default=0, help="Override pixel block size (0 = auto FFT)")
    parser.add_argument("--grid-size", type=int, default=0, help="Override target 1x grid width (0 = auto)")
    parser.add_argument("--sample", choices=("majority", "center", "median"), default="majority")
    parser.add_argument("--remove-bg", action="store_true", help="Flood-fill remove outer border background")
    parser.add_argument("--tolerance", type=int, default=24, help="Border background color tolerance")
    parser.add_argument("--colors", type=int, default=0, help="Optional palette size limit (0 = off)")
    parser.add_argument("--scale", type=int, default=1, help="Nearest-neighbor output scale multiplier")
    args = parser.parse_args()

    res = refine_pixel_art(
        in_path=Path(args.input),
        out_path=Path(args.out),
        cell_size=args.cell_size,
        grid_size=args.grid_size,
        sample=args.sample,
        remove_bg=args.remove_bg,
        tolerance=args.tolerance,
        colors=args.colors,
        scale=args.scale,
    )
    print(json.dumps(res, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
