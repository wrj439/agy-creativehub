"""Remote quick reskin: prepare locally, submit once, recover the same task."""
import base64
import hashlib
import io
import math
from pathlib import Path
import re

from PIL import Image, ImageDraw, ImageSequence

from frameronin import read_json, write_json, new_run, save_data_url
from frameronin_images import png_data, starter_reference

ENDPOINT = '/api/simple-one-click'


def integer(value, low, high, label):
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f'{label} must be an integer in {low}..{high}')
    return value


def frame_size_warnings(width, height):
    if max(width, height) > 64:
        raise ValueError(f'单帧尺寸 {width}×{height} 像素，宽或高超过 64。请提供宽和高均不超过 64 像素的原尺寸素材')
    return []


def prepare(args):
    request_path = Path(args.request).resolve()
    options = read_json(request_path)
    allowed = {'sequence', 'prompt', 'columns', 'rows', 'frames', 'fps', 'drawCount', 'maxPages',
               'front', 'back', 'side', 'effect', 'backgroundColor', 'removeBackground', 'noHeldItems'}
    if not isinstance(options, dict) or options.keys() - allowed:
        raise ValueError('Unknown reskin option; see reskin-remote.md')
    prompt = options.get('prompt', '')
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 4000:
        raise ValueError('Provide an appearance prompt of 1..4000 characters')
    def local(name):
        value = options.get(name)
        if not isinstance(value, str) or not value:
            raise ValueError(f'Provide a local {name} file')
        return request_path.parent / value
    fps = integer(options.get('fps', 12), 1, 60, 'fps')
    draws = integer(options.get('drawCount', 1), 1, 20, 'drawCount')
    pages = integer(options.get('maxPages', 1), 1, 8, 'maxPages')
    background = options.get('backgroundColor', 'white')
    if background not in ('white', 'green', 'blue', 'purple', 'red', 'yellow', 'cyan', 'magenta'):
        raise ValueError('Unsupported reskin background color')
    for name in ('removeBackground', 'noHeldItems'):
        if name in options and type(options[name]) is not bool:
            raise ValueError(f'{name} must be boolean')
    with Image.open(local('sequence')) as source:
        if source.width * source.height > 16_000_000:
            raise ValueError('Sequence exceeds 16 million pixels')
        if source.format == 'GIF':
            warnings = frame_size_warnings(*source.size)
            count = integer(source.n_frames, 1, 192, 'GIF frames')
            if 'rows' in options or 'frames' in options:
                raise ValueError('GIF uses its actual frame count and timing; omit rows and frames')
            columns = integer(options.get('columns', min(8, count)), 1, count, 'columns')
            if source.width * source.height * columns * math.ceil(count / columns) > 16_000_000:
                raise ValueError('Decoded GIF sheet exceeds 16 million pixels')
            frames, delays = [], []
            for frame in ImageSequence.Iterator(source):
                frames.append(frame.convert('RGBA'))
                delays.append(max(10, int(frame.info.get('duration', round(1000 / fps)))))
            width, height = source.size
            rows = math.ceil(count / columns)
            sheet = Image.new('RGBA', (columns * width, rows * height))
            for index, frame in enumerate(frames):
                sheet.paste(frame, (index % columns * width, index // columns * height))
        elif source.format == 'PNG':
            columns = integer(options.get('columns'), 1, 192, 'columns')
            rows = integer(options.get('rows'), 1, 192, 'rows')
            count = integer(options.get('frames', rows * columns), 1, min(192, rows * columns), 'frames')
            if source.width % columns or source.height % rows:
                raise ValueError('PNG dimensions must divide exactly into the supplied grid')
            width, height = source.width // columns, source.height // rows
            warnings = frame_size_warnings(width, height)
            sheet = source.convert('RGBA')
            # A frame count may omit only truly empty trailing cells, never visible poses.
            for index in range(count, rows * columns):
                cell = sheet.crop((index % columns * width, index // columns * height,
                                   (index % columns + 1) * width, (index // columns + 1) * height))
                if cell.getchannel('A').getbbox():
                    raise ValueError('Trailing grid cells contain pixels; include them or remove them explicitly')
            delays = [round(1000 / fps)] * count
        else:
            raise ValueError('Use a PNG sprite sheet or GIF')
    if sheet.width * sheet.height > 16_000_000:
        raise ValueError('Sequence exceeds 16 million pixels; provide an original-size sequence within this limit')
    if not sheet.getchannel('A').getbbox():
        raise ValueError('Sequence is empty')
    refs = {view: starter_reference(local(view)) for view in ('front', 'back', 'side') if options.get(view)}
    effect = ''
    if options.get('effect'):
        with Image.open(local('effect')) as image:
            if image.size != sheet.size:
                raise ValueError('Effect overlay must match the prepared sequence dimensions')
            effect = png_data(image.convert('RGBA'))
    payload = {'prompt': prompt.strip(), 'sequenceName': 'source.png', 'sequenceImage': png_data(sheet),
               'roleReferenceImages': refs, 'effectImage': effect, 'backgroundColor': background,
               'splitMode': 'grid', 'rows': rows, 'cols': columns, 'alphaThreshold': 0,
               'trimPaddingPx': 0, 'gapPx': 5, 'marginPx': 2, 'maxPages': pages,
               'connectedBackgroundRemoval': options.get('removeBackground', True), 'connectedRestore': True,
               'noHeldItems': options.get('noHeldItems', False), 'aspectRatio': 'auto', 'imageSize': '1K',
               'serverBatch': True, 'drawCount': draws,
               'sequenceScaleInfo': {'mode': 'global', 'scaleFactor': 1, 'normalized': False,
                                     'originalWidth': sheet.width, 'originalHeight': sheet.height,
                                     'normalizedWidth': sheet.width, 'normalizedHeight': sheet.height}}
    directory = new_run(args.out, None, 'reskin')
    sheet.save(directory / 'source.png')
    preview = sheet.copy()
    draw = ImageDraw.Draw(preview)
    for index in range(count):
        x, y = index % columns * width, index // columns * height
        draw.rectangle((x, y, x + width - 1, y + height - 1), outline='#ff00ff')
        draw.text((x + 2, y + 2), str(index + 1), fill='white', stroke_width=1, stroke_fill='black')
    preview.save(directory / 'preview.png')
    write_json(directory / 'request.json', payload)
    state = {'kind': 'reskin', 'status': 'prepared', 'host': None,
             'layout': {'columns': columns, 'rows': rows, 'frames': count, 'frameWidth': width, 'frameHeight': height},
             'delays': delays, 'drawCount': draws, 'maxPages': pages,
             'estimatedCreditsCeiling': 1200 * pages * draws,
             'pricingNote': 'Website estimate: 1200 credits per atlas page per draw; not a server-enforced price cap or bill. Verification may cost 1 extra credit.',
             'requestSha256': hashlib.sha256((directory / 'request.json').read_bytes()).hexdigest(),
             'warnings': warnings}
    write_json(directory / 'run.json', state)
    return {'directory': str(directory), **state}


def submit(api, args):
    directory = Path(args.run).resolve()
    state = read_json(directory / 'run.json')
    if state.get('kind') != 'reskin' or state.get('status') != 'prepared':
        raise ValueError('This run was already submitted or is uncertain; query its original task, never resubmit')
    if not args.confirm_charge or not args.allow_verification_credit:
        raise ValueError('User authorization for generation and possible verification credit is required')
    if hashlib.sha256((directory / 'request.json').read_bytes()).hexdigest() != state.get('requestSha256'):
        raise ValueError('Prepared request changed; prepare a new preview before submission')
    payload = read_json(directory / 'request.json')
    # Recheck actual submitted pixels so older prepared runs obey the current limit.
    columns = integer(payload.get('cols'), 1, 192, 'columns')
    rows = integer(payload.get('rows'), 1, 192, 'rows')
    image_data = payload.get('sequenceImage', '')
    if not image_data.startswith('data:image/png;base64,'):
        raise ValueError('Prepared sequence must be a PNG')
    with Image.open(io.BytesIO(base64.b64decode(image_data.split(',', 1)[1], validate=True))) as image:
        if image.width % columns or image.height % rows:
            raise ValueError('Prepared sequence dimensions do not match the grid')
        state['warnings'] = frame_size_warnings(image.width // columns, image.height // rows)
    # Save before the first network call that can cause billing. No automatic retry.
    state.update(host=api.host, status='submission-uncertain')
    write_json(directory / 'run.json', state)
    response = api.request(ENDPOINT, {**payload, 'apiKey': api.key}, timeout=180)
    data = response.get('data', {})
    if response.get('ok') is not True or not re.fullmatch(r'[\w-]{1,100}', str(data.get('id', ''))):
        raise ValueError('Submission outcome is uncertain; do not generate again')
    state.update(id=data['id'], status='processing')
    write_json(directory / 'run.json', state)
    return consume(directory, state, data)


def export_result(directory, result, state, index):
    target = directory / f'draw-{index:02}'
    target.mkdir(exist_ok=True)
    name = save_data_url(result.get('image', {}).get('dataUrl'), target, 'sequence')
    layout = state['layout']
    w, h, cols, rows, count = (layout[key] for key in ('frameWidth', 'frameHeight', 'columns', 'rows', 'frames'))
    with Image.open(target / name) as image:
        if image.size != (w * cols, h * rows):
            raise ValueError('Returned sheet dimensions differ from source; original result saved for inspection')
        sheet = image.convert('RGBA')
    frames = []
    for i in range(count):
        frame = sheet.crop((i % cols * w, i // cols * h, (i % cols + 1) * w, (i // cols + 1) * h))
        frame.save(target / f'frame-{i + 1:03}.png')
        indexed = frame.convert('RGB').quantize(colors=255, dither=Image.Dither.NONE)
        indexed.paste(255, mask=frame.getchannel('A').point(lambda alpha: 255 if alpha < 128 else 0))
        indexed.info['transparency'] = 255
        frames.append(indexed)
    frames[0].save(target / 'animation.gif', save_all=True, append_images=frames[1:], duration=state['delays'],
                   loop=0, disposal=2, transparency=255, optimize=False)
    with Image.open(target / 'animation.gif') as gif:
        gif_frames = gif.n_frames
    metadata = {'layout': layout, 'durationsMs': state['delays'], 'gifFrames': gif_frames,
                'note': 'PNG frames preserve every source slot. GIF may merge identical frames and rounds timing to 10 ms.'}
    write_json(target / 'animation.json', metadata)
    return {'index': index, 'status': 'succeeded', 'directory': target.name,
            'image': f'{target.name}/{name}', 'animation': f'{target.name}/animation.gif', 'gifFrames': gif_frames}


def consume(directory, state, data):
    status = data.get('status', 'processing')
    if status not in ('queued', 'processing', 'succeeded', 'failed'):
        raise ValueError('Invalid reskin task status')
    draws = data.get('draws')
    if draws is None and data.get('result'):
        draws = [{'index': 1, 'status': status, 'result': data['result']}]
    if not isinstance(draws, list):
        draws = []
    results = {item['index']: item for item in state.get('results', [])}
    seen = set()
    for draw in draws:
        index = integer(draw.get('index'), 1, state['drawCount'], 'draw index')
        if index in seen:
            raise ValueError('Duplicate draw index in response')
        seen.add(index)
        old = results.get(index, {})
        if old.get('status') == 'succeeded' and (directory / old['animation']).is_file() and (directory / old['image']).is_file():
            continue
        if draw.get('status') == 'succeeded' and draw.get('result'):
            results[index] = export_result(directory, draw['result'], state, index)
        else:
            results[index] = {'index': index, 'status': draw.get('status') if draw.get('status') in ('queued', 'processing', 'failed') else 'processing'}
        state['results'] = list(sorted(results.values(), key=lambda item: item['index']))
        write_json(directory / 'run.json', state)
    state['status'] = status
    state['results'] = list(sorted(results.values(), key=lambda item: item['index']))
    if status == 'succeeded':
        if len(results) != state['drawCount'] or any(item['status'] not in ('succeeded', 'failed') for item in results.values()):
            state['status'] = 'incomplete-results'
        elif any(item['status'] == 'failed' for item in results.values()):
            state['status'] = 'partial-success'
    write_json(directory / 'run.json', state)
    return {'directory': str(directory), **state}


def status(api, args):
    directory = Path(args.run).resolve()
    state = read_json(directory / 'run.json')
    if state.get('host') != api.host or not re.fullmatch(r'[\w-]{1,100}', state.get('id', '')):
        raise ValueError('No recoverable reskin task ID or service mismatch; do not resubmit')
    # Completed local results remain usable beyond the server's one-hour expiry.
    if state.get('status') in ('succeeded', 'partial-success') and len(state.get('results', [])) == state['drawCount'] and all(
        item.get('status') == 'failed' or item.get('status') == 'succeeded' and (directory / item['animation']).is_file() and (directory / item['image']).is_file()
        for item in state['results']):
        return {'directory': str(directory), **state}
    response = api.request(ENDPOINT + '/result', {'apiKey': api.key, 'id': state['id']})
    data = response.get('data', {})
    if response.get('ok') is not True or data.get('id') != state['id']:
        raise ValueError('Invalid reskin result; retain run directory and query the same task')
    return consume(directory, state, data)
