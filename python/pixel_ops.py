#!/usr/bin/env python3
"""Pixel-art quantization and objective critique helper powered by pixel_kit.py."""
import json
import os
import sys
from collections import deque
from pathlib import Path
from PIL import Image


PALETTE_PRESETS = {
    "db16": [
        (20, 12, 28), (68, 36, 52), (48, 52, 109), (78, 74, 78),
        (133, 76, 48), (52, 101, 36), (208, 70, 72), (117, 113, 97),
        (89, 125, 206), (210, 125, 44), (133, 149, 161), (109, 170, 44),
        (210, 170, 153), (109, 194, 202), (218, 212, 94), (222, 238, 214),
    ],
    "pico8": [
        (0, 0, 0), (29, 43, 83), (126, 37, 83), (0, 135, 81),
        (171, 82, 54), (95, 87, 79), (194, 195, 199), (255, 241, 232),
        (255, 0, 77), (255, 163, 0), (255, 236, 39), (0, 228, 54),
        (41, 173, 255), (131, 118, 156), (255, 119, 168), (255, 204, 170),
    ],
}


def parse_hex_color(val, default=(255, 255, 255, 255)):
    if not val:
        return default
    if isinstance(val, (list, tuple)) and len(val) >= 3:
        a = int(val[3]) if len(val) > 3 else 255
        return (int(val[0]), int(val[1]), int(val[2]), a)
    s = str(val).strip().lstrip("#")
    if len(s) == 6:
        return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), 255)
    if len(s) == 8:
        return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), int(s[6:8], 16))
    return default


def snap_rgba_to_palette(img: Image.Image, palette_rgb: list[tuple[int, int, int]]) -> Image.Image:
    rgba = img.convert("RGBA")
    w, h = rgba.size
    out = rgba.copy()
    px = out.load()
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 128:
                px[x, y] = (0, 0, 0, 0)
                continue
            best = min(palette_rgb, key=lambda c: (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2)
            px[x, y] = (best[0], best[1], best[2], 255)
    return out


def add_pixel_outline(img: Image.Image, color=(255, 255, 255, 255), connectivity: int = 4) -> Image.Image:
    rgba = img.convert("RGBA")
    w, h = rgba.size
    src = rgba.load()
    out = rgba.copy()
    dst = out.load()
    nbrs = [(-1, 0), (1, 0), (0, -1), (0, 1)]
    if connectivity == 8:
        nbrs += [(-1, -1), (1, -1), (-1, 1), (1, 1)]
    for y in range(h):
        for x in range(w):
            if src[x, y][3] >= 128:
                continue
            for dx, dy in nbrs:
                nx, ny = x + dx, y + dy
                if 0 <= nx < w and 0 <= ny < h and src[nx, ny][3] >= 128:
                    dst[x, y] = color
                    break
    return out


def trim_transparent(img: Image.Image, pad: int = 0) -> Image.Image:
    rgba = img.convert("RGBA")
    bbox = rgba.getbbox()
    if not bbox:
        return rgba
    x0, y0, x1, y1 = bbox
    cropped = rgba.crop((x0, y0, x1, y1))
    if pad <= 0:
        return cropped
    canvas = Image.new("RGBA", (cropped.width + pad * 2, cropped.height + pad * 2), (0, 0, 0, 0))
    canvas.paste(cropped, (pad, pad))
    return canvas


def key_border_bg(img: Image.Image, tol: int = 28) -> Image.Image:
    """Flood-fill remove uniform border background (white/green/magenta/flat color) preserving interior."""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    corners = [px[0, 0], px[w - 1, 0], px[0, h - 1], px[w - 1, h - 1]]
    if all(c[3] < 128 for c in corners):
        return rgba
    bg = corners[0][:3]
    visited = [[False] * w for _ in range(h)]
    q = deque()

    def is_bg(x, y):
        r, g, b, a = px[x, y]
        if a < 128:
            return True
        return abs(r - bg[0]) <= tol and abs(g - bg[1]) <= tol and abs(b - bg[2]) <= tol

    for x in range(w):
        for y in (0, h - 1):
            if not visited[y][x] and is_bg(x, y):
                visited[y][x] = True
                q.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            if not visited[y][x] and is_bg(x, y):
                visited[y][x] = True
                q.append((x, y))

    while q:
        cx, cy = q.popleft()
        px[cx, cy] = (0, 0, 0, 0)
        for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            nx, ny = cx + dx, cy + dy
            if 0 <= nx < w and 0 <= ny < h and not visited[ny][nx] and is_bg(nx, ny):
                visited[ny][nx] = True
                q.append((nx, ny))
    return rgba


def save_locked_palette_gif(frames: list[Image.Image], out_path: Path, durations_ms: list[int]) -> None:
    """Save crisp transparent pixel GIF with a single globally locked palette across all frames."""
    w, h = frames[0].size
    strip = Image.new("RGB", (w * len(frames), h), (0, 0, 0))
    for idx, fr in enumerate(frames):
        rgb = Image.new("RGB", (w, h), (0, 0, 0))
        rgb.paste(fr.convert("RGBA"), mask=fr.convert("RGBA").split()[3])
        strip.paste(rgb, (idx * w, 0))
    pal_img = strip.quantize(colors=255, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    pal_data = pal_img.getpalette()[: 255 * 3] + [255, 0, 255]
    p_frames = []
    for fr in frames:
        rgba = fr.convert("RGBA")
        alpha = rgba.split()[3]
        q_rgb = rgba.convert("RGB").quantize(palette=pal_img, dither=Image.Dither.NONE)
        q_px = q_rgb.load()
        a_px = alpha.load()
        p_im = Image.new("P", (w, h), 255)
        p_im.putpalette(pal_data)
        p_px = p_im.load()
        for y in range(h):
            for x in range(w):
                p_px[x, y] = 255 if a_px[x, y] < 128 else min(254, q_px[x, y])
        p_frames.append(p_im)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    p_frames[0].save(
        out_path,
        save_all=True,
        append_images=p_frames[1:],
        duration=durations_ms,
        loop=0,
        transparency=255,
        disposal=2,
        optimize=False,
    )


def load_pixel_kit(kit_path_str: str):
    kit_path = Path(kit_path_str).resolve()
    if not kit_path.exists():
        raise FileNotFoundError(f"pixel_kit.py not found: {kit_path}")
    parent = str(kit_path.parent)
    if parent not in sys.path:
        sys.path.insert(0, parent)
    import pixel_kit  # type: ignore
    return pixel_kit


def detect_content_box(img: Image.Image):
    """Trim uniform black/white border or corner padding using saturation+contrast mask."""
    rgb = img.convert("RGB")
    w, h = rgb.size
    if w < 16 or h < 16:
        return None
    px = rgb.load()
    row_hits = []
    for y in range(h):
        cnt = 0
        for x in range(w):
            r, g, b = px[x, y]
            if max(r, g, b) - min(r, g, b) > 28 or (12 < (r + g + b) / 3 < 244):
                cnt += 1
        if cnt / w > 0.15:
            row_hits.append(y)
    col_hits = []
    for x in range(w):
        cnt = 0
        for y in range(h):
            r, g, b = px[x, y]
            if max(r, g, b) - min(r, g, b) > 28 or (12 < (r + g + b) / 3 < 244):
                cnt += 1
        if cnt / h > 0.15:
            col_hits.append(x)
    if not row_hits or not col_hits:
        return None
    x0, x1 = col_hits[0], col_hits[-1] + 1
    y0, y1 = row_hits[0], row_hits[-1] + 1
    if x1 - x0 < w * 0.4 or y1 - y0 < h * 0.4:
        return None
    if x0 == 0 and y0 == 0 and x1 == w and y1 == h:
        return None
    return (x0, y0, x1, y1)


def apply_bayer_dither_grid(img: Image.Image, pixel_kit, levels: int = 32):
    """Apply 4x4 ordered Bayer bias on a grid-resolution image before palette quantization."""
    w, h = img.size
    c = pixel_kit.Canvas(w, h)
    rgb = img.convert("RGB")
    px = rgb.load()
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            c.r[y * w + x] = float(r)
            c.g[y * w + x] = float(g)
            c.b[y * w + x] = float(b)
    return c.to_grid(levels=levels, dither=True)


def run_quantize(payload: dict, pixel_kit):
    src = Path(payload["src"]).resolve()
    if not src.exists():
        raise FileNotFoundError(f"Source image not found: {src}")
    out_path = Path(payload["out"]).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    grid_size = max(16, min(512, int(payload.get("gridSize", 128))))
    colors = max(4, min(256, int(payload.get("colors", 44))))
    scale = max(1, min(16, int(payload.get("scale", 4))))
    dither = bool(payload.get("dither", False))
    levels = max(4, min(64, int(payload.get("levels", 32))))
    auto_crop = bool(payload.get("autoCrop", False))

    img = Image.open(src).convert("RGB")
    cropped = False
    if auto_crop:
        box = detect_content_box(img)
        if box:
            img = img.crop(box)
            cropped = True

    ow, oh = img.size
    if ow >= oh:
        gw = grid_size
        gh = max(16, int(round(grid_size * oh / ow)))
    else:
        gh = grid_size
        gw = max(16, int(round(grid_size * ow / oh)))

    grid = img.resize((gw, gh), Image.Resampling.BOX)
    if dither:
        grid = apply_bayer_dither_grid(grid, pixel_kit, levels=levels)

    quantized = grid.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).convert("RGB")
    final_img = quantized.resize((gw * scale, gh * scale), Image.Resampling.NEAREST)
    final_img.save(out_path, format="PNG")

    score, defects, metrics, summary = pixel_kit.critique(quantized)
    return {
        "ok": True,
        "src": str(src),
        "out": str(out_path),
        "sourceSize": [ow, oh],
        "gridSize": [gw, gh],
        "outputSize": [gw * scale, gh * scale],
        "scale": scale,
        "colors": colors,
        "dither": dither,
        "cropped": cropped,
        "critique": {
            "score": score,
            "summary": summary,
            "defects": [{"code": c, "severity": round(s, 4), "hint": h} for c, s, h in defects],
            "metrics": {k: round(float(v), 4) for k, v in metrics.items()},
        },
    }


def run_critique(payload: dict, pixel_kit):
    src = Path(payload["src"]).resolve()
    if not src.exists():
        raise FileNotFoundError(f"Image not found: {src}")
    scale = int(payload.get("scale", 0) or 0)
    img = Image.open(src).convert("RGB")
    ow, oh = img.size
    if scale > 1 and ow >= scale * 16 and oh >= scale * 16:
        grid = img.resize((max(1, ow // scale), max(1, oh // scale)), Image.Resampling.NEAREST)
    elif ow > 512 or oh > 512:
        factor = max(2, int(round(max(ow, oh) / 256)))
        grid = img.resize((max(1, ow // factor), max(1, oh // factor)), Image.Resampling.BOX)
    else:
        grid = img
    score, defects, metrics, summary = pixel_kit.critique(grid)
    return {
        "ok": True,
        "src": str(src),
        "imageSize": [ow, oh],
        "evaluatedGrid": [grid.size[0], grid.size[1]],
        "score": score,
        "summary": summary,
        "defects": [{"code": c, "severity": round(s, 4), "hint": h} for c, s, h in defects],
        "metrics": {k: round(float(v), 4) for k, v in metrics.items()},
    }


def run_blueprint(payload: dict):
    """Run dsh-aseprite-inspired local passive blueprints: key_bg -> trim -> grid_norm -> palette_snap -> outline -> upscale."""
    src = Path(payload["src"]).resolve()
    if not src.exists():
        raise FileNotFoundError(f"Source image not found: {src}")
    out_path = Path(payload["out"]).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    img = Image.open(src).convert("RGBA")
    ops = payload.get("ops") or ["trim"]
    scale = max(1, min(16, int(payload.get("scale", 1))))
    grid_size = int(payload.get("gridSize", 0) or 0)
    outline_color = parse_hex_color(payload.get("outlineColor", "#FFFFFF"))
    outline_conn = 8 if int(payload.get("outlineConnectivity", 4)) == 8 else 4
    palette_name = str(payload.get("palette", "") or "").lower().strip()
    custom_palette = payload.get("customPalette") or []
    trim_pad = max(0, int(payload.get("trimPad", 0)))
    key_tol = max(4, min(90, int(payload.get("keyTolerance", 28))))

    applied = []
    for op in ops:
        if op == "key_bg":
            img = key_border_bg(img, tol=key_tol)
            applied.append("key_bg")
        elif op == "trim":
            img = trim_transparent(img, pad=trim_pad)
            applied.append("trim")
        elif op == "grid_norm" and grid_size >= 8:
            # Fit inside grid_size x grid_size preserving alpha crispness
            w, h = img.size
            s = min((grid_size - 2) / max(1, w), (grid_size - 2) / max(1, h))
            nw, nh = max(1, int(round(w * s))), max(1, int(round(h * s)))
            small = img.resize((nw, nh), Image.Resampling.BOX)
            canvas = Image.new("RGBA", (grid_size, grid_size), (0, 0, 0, 0))
            canvas.paste(small, ((grid_size - nw) // 2, (grid_size - nh) // 2))
            px = canvas.load()
            for y in range(grid_size):
                for x in range(grid_size):
                    r, g, b, a = px[x, y]
                    px[x, y] = (r, g, b, 255) if a >= 128 else (0, 0, 0, 0)
            img = canvas
            applied.append(f"grid_norm({grid_size})")
        elif op == "palette_snap":
            pal = []
            if custom_palette:
                pal = [parse_hex_color(c)[:3] for c in custom_palette]
            elif palette_name in PALETTE_PRESETS:
                pal = PALETTE_PRESETS[palette_name]
            if pal:
                img = snap_rgba_to_palette(img, pal)
                applied.append(f"palette_snap({palette_name or len(pal)})")
            else:
                colors = max(4, min(128, int(payload.get("colors", 24))))
                alpha = img.split()[3]
                q = img.convert("RGB").quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).convert("RGBA")
                q.putalpha(alpha.point(lambda a: 255 if a >= 128 else 0))
                img = q
                applied.append(f"palette_snap(mediancut:{colors})")
        elif op == "outline":
            img = add_pixel_outline(img, color=outline_color, connectivity=outline_conn)
            applied.append(f"outline({outline_conn}w)")

    native_size = list(img.size)
    if scale > 1:
        img = img.resize((img.width * scale, img.height * scale), Image.Resampling.NEAREST)
    img.save(out_path, format="PNG")
    return {
        "ok": True,
        "src": str(src),
        "out": str(out_path),
        "applied": applied,
        "nativeSize": native_size,
        "outputSize": list(img.size),
        "scale": scale,
    }


def run_gif_to_sheet(payload: dict):
    """Decompose an animated GIF into a horizontal sprite sheet PNG + timing metadata."""
    src = Path(payload["src"]).resolve()
    if not src.exists():
        raise FileNotFoundError(f"GIF not found: {src}")
    out_path = Path(payload["out"]).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    im = Image.open(src)
    nf = getattr(im, "n_frames", 1)
    frames = []
    durations = []
    for i in range(nf):
        im.seek(i)
        durations.append(int(im.info.get("duration", 100)))
        frames.append(im.convert("RGBA"))
    fw, fh = frames[0].size
    sheet = Image.new("RGBA", (fw * nf, fh), (0, 0, 0, 0))
    for i, fr in enumerate(frames):
        sheet.paste(fr, (i * fw, 0))
    sheet.save(out_path, format="PNG")
    return {
        "ok": True,
        "src": str(src),
        "out": str(out_path),
        "frameSize": [fw, fh],
        "frameCount": nf,
        "durations": durations,
        "sheetSize": [sheet.width, sheet.height],
    }


def run_sheet_to_gif(payload: dict):
    """Assemble horizontal sprite sheet PNG (or frame list) into crisp transparent locked-palette GIF + optional onion-skin strip."""
    out_path = Path(payload["out"]).resolve()
    scale = max(1, min(16, int(payload.get("scale", 4))))
    outline_color = payload.get("outlineColor")
    frames_in = payload.get("frames") or []
    raw_frames: list[Image.Image] = []

    if frames_in:
        for p in frames_in:
            raw_frames.append(Image.open(Path(p).resolve()).convert("RGBA"))
    else:
        src = Path(payload["src"]).resolve()
        if not src.exists():
            raise FileNotFoundError(f"Sprite sheet not found: {src}")
        sheet = Image.open(src).convert("RGBA")
        fw = int(payload.get("frameWidth", 0) or 0)
        fc = int(payload.get("frameCount", 0) or 0)
        if fw <= 0 and fc > 0:
            fw = sheet.width // fc
        elif fw <= 0:
            fw = sheet.height
            fc = max(1, sheet.width // fw)
        else:
            fc = max(1, sheet.width // fw)
        for i in range(fc):
            raw_frames.append(sheet.crop((i * fw, 0, (i + 1) * fw, sheet.height)))

    if not raw_frames:
        raise ValueError("No frames provided")

    if outline_color:
        oc = parse_hex_color(outline_color)
        raw_frames = [add_pixel_outline(fr, color=oc, connectivity=4) for fr in raw_frames]

    nf = len(raw_frames)
    durs = payload.get("durations")
    if isinstance(durs, list) and len(durs) == nf:
        durations_ms = [max(20, int(d)) for d in durs]
    else:
        default_ms = max(20, int(payload.get("durationMs", 100)))
        durations_ms = [default_ms] * nf

    upscaled = [
        fr.resize((fr.width * scale, fr.height * scale), Image.Resampling.NEAREST) if scale > 1 else fr
        for fr in raw_frames
    ]
    save_locked_palette_gif(upscaled, out_path, durations_ms)

    onion_out = payload.get("onionSkinOut")
    if onion_out:
        ow, oh = upscaled[0].size
        strip = Image.new("RGBA", (ow * nf, oh), (30, 34, 42, 255))
        for i, fr in enumerate(upscaled):
            cell = Image.new("RGBA", (ow, oh), (40, 45, 56, 255))
            if i > 0:
                prev = upscaled[i - 1].copy()
                r, g, b, a = prev.split()
                ghost = Image.merge("RGBA", (r.point(lambda v: int(v * 0.45)), g.point(lambda v: int(v * 0.85)), b.point(lambda v: min(255, int(v * 1.1 + 40))), a.point(lambda v: int(v * 0.35))))
                cell.alpha_composite(ghost)
            cell.alpha_composite(fr)
            strip.paste(cell, (i * ow, 0))
        op = Path(onion_out).resolve()
        op.parent.mkdir(parents=True, exist_ok=True)
        strip.save(op, format="PNG")

    return {
        "ok": True,
        "out": str(out_path),
        "frameCount": nf,
        "nativeFrameSize": list(raw_frames[0].size),
        "outputSize": list(upscaled[0].size),
        "durations": durations_ms,
        "onionSkinOut": str(Path(onion_out).resolve()) if onion_out else None,
    }


def main():
    raw = sys.stdin.read().strip()
    payload = json.loads(raw) if raw else {}
    action = payload.get("action")
    if action == "blueprint":
        res = run_blueprint(payload)
    elif action == "gif_to_sheet":
        res = run_gif_to_sheet(payload)
    elif action == "sheet_to_gif":
        res = run_sheet_to_gif(payload)
    else:
        kit_path = payload.get("pixelKitPath") or os.environ.get("PIXEL_KIT_PATH", "")
        pixel_kit = load_pixel_kit(kit_path)
        if action == "quantize":
            res = run_quantize(payload, pixel_kit)
        elif action == "critique":
            res = run_critique(payload, pixel_kit)
        else:
            raise ValueError(f"Unsupported action: {action}")
    print(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        sys.exit(1)
