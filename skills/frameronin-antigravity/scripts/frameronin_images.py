"""Local, deterministic image operations; requires Pillow. Never calls generation APIs."""
import base64
import io
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageSequence

COLORS = dict(white='#ffffff', green='#00b140', blue='#1683ff', purple='#7b3fc6',
              magenta='#ff00a8', cyan='#00cfd1', black='#111111', gray='#808080', red='#e53935', yellow='#f3cf36')


def png_data(image):
    stream = io.BytesIO()
    image.save(stream, format='PNG')
    return 'data:image/png;base64,' + base64.b64encode(stream.getvalue()).decode('ascii')


def matte(image, color, tolerance=30):
    if not 0 <= tolerance <= 120:
        raise ValueError('Tolerance must be between 0 and 120')
    color = color.lstrip('#')
    if len(color) != 6:
        raise ValueError('Background must be a six-digit RGB color')
    rgb = tuple(int(color[i:i + 2], 16) for i in (0, 2, 4))
    result = image.convert('RGBA')
    pixels = result.get_flattened_data() if hasattr(result, 'get_flattened_data') else result.getdata()
    result.putdata([(*p[:3], 0) if sum((p[i] - rgb[i]) ** 2 for i in range(3)) <= tolerance ** 2 else p
                    for p in pixels])
    return result


def reference(path, background='white', high_resolution=False, size=None):
    """Center unscaled sequence references on a shared, square 32-pixel grid."""
    with Image.open(path) as source:
        image = source.convert('RGBA')
    width, height = image.size
    if width > (1080 if high_resolution else 768) or height > (1280 if high_resolution else 768):
        raise ValueError('Reference exceeds this quality limit at its original pixel size')
    if not image.getchannel('A').getbbox():
        raise ValueError('Reference is empty')
    side = max(32, math.ceil(max(width, height) / 32) * 32)
    size = size if size is not None else (side, side)
    if len(size) != 2 or size[0] != size[1] or any(type(n) is not int or n < 32 or n % 32 for n in size):
        raise ValueError('Sequence canvas must be square (1:1) with sides divisible by 32')
    if size[0] > (1088 if high_resolution else 768):
        raise ValueError('Square reference canvas exceeds this quality limit at its original pixel size')
    if width > size[0] or height > size[1]:
        raise ValueError('End reference must fit the starting canvas without cropping')
    canvas = Image.new('RGBA', size, COLORS[background])
    canvas.alpha_composite(image, ((size[0] - width) // 2, (size[1] - height) // 2))
    return png_data(canvas), size


def starter_reference(path):
    with Image.open(path) as source:
        if source.width * source.height > 40_000_000:
            raise ValueError('Reference exceeds 40 million pixels')
        image = source.convert('RGBA')
    image.thumbnail((1024, 1024))
    while True:
        data = png_data(image)
        if len(base64.b64decode(data.split(',')[1])) <= 300 * 1024:
            return data
        if min(image.size) <= 32:
            raise ValueError('Unable to compress reference to 300 KB')
        image = image.resize((max(1, image.width * 3 // 4), max(1, image.height * 3 // 4)))


def contact_sheet(characters, directory):
    canvas = Image.new('RGB', (180 * len(characters), 280), '#e9e5df')
    draw = ImageDraw.Draw(canvas)
    for position, item in enumerate(characters):
        with Image.open(directory / item['image']) as source:
            image = source.convert('RGBA')
        scale = min(160 / image.width, 240 / image.height)
        image = image.resize((max(1, round(image.width * scale)), max(1, round(image.height * scale))), Image.Resampling.NEAREST)
        canvas.paste(image, (position * 180 + (180 - image.width) // 2, (250 - image.height) // 2), image)
        draw.text((position * 180 + 75, 260), str(item['number']), fill='#302820')
    canvas.save(directory / 'choices.png')


def process(source, output, background=None, tolerance=30, scale=1, colors=None, columns=None, frames=None, fps=24):
    """Keep a common canvas for all frames: never trim individual animation frames."""
    if not 0.125 <= scale <= 8 or colors is not None and not 2 <= colors <= 255:
        raise ValueError('Scale must be 0.125..8 and colors 2..255')
    if not 1 <= fps <= 60:
        raise ValueError('FPS must be 1..60')
    with Image.open(source) as image:
        if image.format == 'GIF':
            items = [frame.convert('RGBA') for frame in ImageSequence.Iterator(image)]
            delays = [frame.info.get('duration', round(1000 / fps)) for frame in ImageSequence.Iterator(image)]
            cols = columns or min(8, len(items))
        elif frames is not None:
            if not columns or not 1 <= columns <= frames <= 192:
                raise ValueError('Provide valid --columns and --frames for a sheet')
            cols = columns
            rows = math.ceil(frames / cols)
            if image.width % cols or image.height % rows:
                raise ValueError('Sheet dimensions do not match the supplied grid')
            w, h = image.width // cols, image.height // rows
            items = [image.crop((i % cols * w, i // cols * h, (i % cols + 1) * w, (i // cols + 1) * h)).convert('RGBA') for i in range(frames)]
            delays = [round(1000 / fps)] * frames
        else:
            items, delays, cols = [image.convert('RGBA')], [round(1000 / fps)], 1
    if not 1 <= cols <= 192:
        raise ValueError('Columns must be 1..192')
    processed = []
    for item in items:
        if background:
            item = matte(item, background, tolerance)
        if scale != 1:
            item = item.resize((max(1, round(item.width * scale)), max(1, round(item.height * scale))), Image.Resampling.NEAREST)
        if colors:
            item = item.quantize(colors=colors, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE).convert('RGBA')
        processed.append(item)
    return save_animation(processed, delays, cols, output)


def save_animation(processed, delays, cols, output, loop=True):
    output = Path(output).resolve()
    output.mkdir(parents=True, exist_ok=False)
    w, h = processed[0].size
    sheet = Image.new('RGBA', (cols * w, math.ceil(len(processed) / cols) * h))
    for i, item in enumerate(processed):
        item.save(output / f'frame-{i + 1:03}.png')
        sheet.paste(item, (i % cols * w, i // cols * h))
    sheet.save(output / 'sequence.png')
    if len(processed) > 1:
        palette_frames = []
        for item in processed:
            indexed = item.convert('RGB').quantize(colors=255, dither=Image.Dither.NONE)
            indexed.paste(255, mask=item.getchannel('A').point(lambda alpha: 255 if alpha < 128 else 0))
            indexed.info['transparency'] = 255
            palette_frames.append(indexed)
        palette_frames[0].save(output / 'animation.gif', save_all=True, append_images=palette_frames[1:],
                               duration=delays, disposal=2, transparency=255, optimize=False,
                               **({'loop': 0} if loop else {}))
    return {'directory': str(output), 'frames': len(processed), 'columns': cols, 'frameWidth': w, 'frameHeight': h}
