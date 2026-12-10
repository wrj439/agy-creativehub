"""Validated direction references before per-direction character animation."""
import hashlib
import io
from pathlib import Path
import re
import uuid

from PIL import Image

from frameronin import new_run, read_json, write_json
from frameronin_images import png_data

# Public result layout: rear row, side/original row, front row. Never use center.
CELLS = {'front': 7, 'back': 1, 'left': 3, 'right': 5,
         'frontLeft': 6, 'frontRight': 8, 'backLeft': 0, 'backRight': 2}
CARDINALS = ['front', 'back', 'left', 'right']
PACK_SOURCES = ['front', 'back', 'left', 'frontLeft', 'backLeft']


def selected_character(directory):
    directory = Path(directory).resolve()
    state = read_json(directory / 'run.json')
    selected = next((c for c in state.get('characters', []) if c['number'] == state.get('selected')), None)
    if state.get('kind') != 'starter' or not selected:
        raise ValueError('Ask the user to choose a character size, then run select')
    image = directory / selected['image']
    return state, image, hashlib.sha256(image.read_bytes()).hexdigest()


def submit(api, args):
    count = getattr(args, 'count', None)
    if type(count) is not int or count not in (4, 8):
        raise ValueError('Ask the user to choose 4 or 8 directions; there is no default')
    if not getattr(args, 'confirm_charge', False):
        raise ValueError('Authorize the perfect-eight-direction generation before submission')
    source = Path(args.character_run).resolve()
    chosen, image, digest = selected_character(source)
    if chosen.get('host') != api.host:
        raise ValueError('Character belongs to another service')
    with Image.open(image) as original:
        reference = original.convert('RGBA')
        if not reference.getchannel('A').getbbox() or max(reference.size) > 512:
            raise ValueError('Direction source must be nonempty and at most 512 pixels per side; prepare size explicitly')
        # Tiny sprites need a legal canvas, without scaling the selected character.
        canvas = Image.new('RGBA', (max(16, reference.width), max(16, reference.height)))
        canvas.alpha_composite(reference, ((canvas.width - reference.width) // 2, (canvas.height - reference.height) // 2))
        data = png_data(canvas)
    directory = new_run(args.out, api.host, 'directions')
    state = dict(kind='directions', host=api.host, status='submission-uncertain',
                 source=str(source), selected=chosen['selected'], sourceSha256=digest,
                 count=count, directions=CARDINALS if count == 4 else list(CELLS), requestId=str(uuid.uuid4()))
    write_json(directory / 'run.json', state)
    job = api.request('/api/perfect-directions/jobs', dict(requestId=state['requestId'], image=data,
                      backgroundColor='#ffffff', nonPixel=False, keepBackground=False))
    if not re.fullmatch(r'pd_[a-f0-9]{40}', str(job.get('id', ''))) or job.get('status') not in ('queued', 'running', 'completed', 'failed'):
        raise ValueError('Invalid direction task response; keep the run directory, do not resubmit')
    state.update(id=job['id'], status=job['status'])
    write_json(directory / 'run.json', state)
    return state | {'run': str(directory), 'next': 'Query status on this directory; do not submit directions again.'}


def status(api, args):
    directory = Path(args.run).resolve()
    state = read_json(directory / 'run.json')
    if state.get('method') in ('turnaround', 'action-pack'):
        if state.get('host') != api.host or state.get('status') != 'completed' or not state.get('files') or not all((directory / name).is_file() for name in state['files'].values()):
            raise ValueError('Local directions are incomplete or belong to another service')
        return state | {'run': str(directory)}
    if state.get('kind') != 'directions' or state.get('host') != api.host or not re.fullmatch(r'pd_[a-f0-9]{40}', str(state.get('id', ''))):
        raise ValueError('Direction run has no recoverable task ID or belongs to another service')
    expected = CARDINALS if state.get('count') == 4 else list(CELLS) if state.get('count') == 8 else None
    if not expected or state.get('directions') != expected:
        raise ValueError('Invalid direction selection')
    job = api.request('/api/perfect-directions/jobs/' + state['id'])
    if job.get('id') != state['id'] or job.get('status') not in ('queued', 'running', 'completed', 'failed'):
        raise ValueError('Invalid direction task status')
    state.update(status=job['status'])
    state.pop('files', None)
    write_json(directory / 'run.json', state)
    if job['status'] == 'completed':
        sheet_path = directory / 'directions.png'
        if not sheet_path.exists():
            data, code, headers = api.request('/api/perfect-directions/jobs/' + state['id'] + '/image', binary=True)
            if code != 200 or not headers.get('Content-Type', '').startswith('image/png'):
                raise ValueError('Direction download is not a PNG; retry status, not generation')
            with Image.open(io.BytesIO(data)) as image:
                if image.format != 'PNG':
                    raise ValueError('Direction download is not a PNG')
                image.verify()
            temporary = sheet_path.with_suffix('.part')
            temporary.write_bytes(data)
            temporary.replace(sheet_path)
        with Image.open(sheet_path) as image:
            if image.width % 3 or image.height % 3 or min(image.size) < 3:
                raise ValueError('Direction result must be a 3 by 3 sheet')
            sheet = image.convert('RGBA')
        w, h = sheet.width // 3, sheet.height // 3
        frames = {}
        for direction in expected:
            cell = CELLS[direction]
            x, y = cell % 3 * w, cell // 3 * h
            frame = sheet.crop((x, y, x + w, y + h))
            if not frame.getchannel('A').getbbox():
                raise ValueError('Missing direction in result; do not submit sequences')
            frames[direction] = frame
        for direction, frame in frames.items():
            frame.save(directory / (direction + '.png'))
        state.update(files={direction: direction + '.png' for direction in expected}, preview='directions.png',
                     frameWidth=w, frameHeight=h)
        write_json(directory / 'run.json', state)
    return state | {'run': str(directory)}


def sequence_reference(api, args):
    if not getattr(args, 'directions_run', None):
        raise ValueError('Choose 4 or 8 directions and complete direction preparation before sequence')
    directory = Path(args.directions_run).resolve()
    state = read_json(directory / 'run.json')
    chosen, _, digest = selected_character(args.character_run)
    expected = CARDINALS if state.get('count') == 4 else list(CELLS) if state.get('count') == 8 else None
    if state.get('method') == 'action-pack' and state.get('count') == 8:
        expected = PACK_SOURCES
    if (state.get('kind') != 'directions' or state.get('status') != 'completed' or state.get('host') != api.host
            or chosen.get('host') != api.host or state.get('source') != str(Path(args.character_run).resolve())
            or state.get('selected') != chosen['selected'] or state.get('sourceSha256') != digest
            or not expected or state.get('directions') != expected
            or state.get('files') != {d: d + '.png' for d in expected}
            or not all((directory / (d + '.png')).is_file() for d in expected)):
        raise ValueError('Complete direction preparation for the currently selected character before sequence')
    direction = getattr(args, 'direction', None)
    if direction not in expected:
        raise ValueError('Select a direction from the user-approved 4 or 8 direction set')
    return directory / (direction + '.png')
