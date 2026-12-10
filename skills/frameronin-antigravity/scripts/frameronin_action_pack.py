"""Prepare and export a default eight-direction character action pack."""
import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image, ImageDraw, ImageOps, ImageSequence

from frameronin import (DURATIONS, free_sequence_offer, presets, read_json, regular_uses,
                        sequence_line, sequence_offer, write_json)
from frameronin_directions import CELLS, PACK_SOURCES
from frameronin_images import COLORS, matte, save_animation

MIRRORS = {'right': 'left', 'frontRight': 'frontLeft', 'backRight': 'backLeft'}
ACTIONS = {
    'walk': ('双足行走', 'one-half-seconds', '自然地原地走路，左右脚交替承重，步幅适中，首尾衔接成循环。'),
    'run': ('双足奔跑', 'one-half-seconds', '原地奔跑，步幅和摆臂比走路明显，表现蹬地和腾空，首尾衔接成循环。'),
    'idle': ('待机', 'one-half-seconds', '原地待机，脚保持不动，只有轻微呼吸和衣摆摆动，首尾衔接成循环。'),
    'attack': (None, 'one-second', '朝当前方向做一次攻击，清晰表现蓄力、出手、收招并回到待机。使用参考图已有武器，空手角色用拳击。'),
}
KEEP_CHARACTER = '保持参考图的朝向、角色身份、服装、装备、比例和像素风。固定镜头和脚底基准，保留完整身体与动作范围。背景保持纯白。'


def plan(args, api=None):
    actions = list(dict.fromkeys(args.action or ACTIONS))
    line, quality = sequence_line({'line': args.line})
    paid = args.paid_mode if args.paid_mode is not None else line in ('optus', 'astra')
    if not paid and line in ('optus', 'astra'):
        raise ValueError('Optus and Astra require paid mode')
    offer = sequence_offer(api, paid) if api is not None else None
    free_now = free_sequence_offer(offer, paid) if offer is not None else None
    tokens = {preset['name']: preset['token'] for preset in presets()}
    required = {tokens[ACTIONS[action][0]] for action in actions if ACTIONS[action][0]}
    if offer is not None and not required.issubset(offer.get('promptPresets', [])):
        raise ValueError('Current offer does not support the planned action presets')
    directory = Path(args.out).resolve()
    directory.mkdir(parents=True, exist_ok=False)
    jobs = []
    for action in actions:
        preset, duration, prompt = ACTIONS[action]
        request = dict(prompt=KEEP_CHARACTER + prompt, duration=duration, line=line,
                       paidMode=paid, backgroundColor='white')
        if preset:
            request['preset'] = preset
        request_name = f'{action}.json'
        write_json(directory / request_name, request)
        uses = regular_uses(duration, quality)
        for direction in PACK_SOURCES:
            jobs.append(dict(action=action, direction=direction, request=request_name,
                             out=f'jobs/{action}/{direction}', regularUses=uses, frames=DURATIONS[duration]))
    state = dict(actions=actions, line=line, paidMode=paid, offerChecked=offer is not None,
                 freeOfferAvailableNow=free_now, regularActionUses=sum(job['regularUses'] for job in jobs),
                 jobs=jobs, mirrors=MIRRORS)
    write_json(directory / 'plan.json', state)
    return state | {'directory': str(directory)}


def transparent_frame(frame, background):
    alpha = frame.getchannel('A')
    if alpha.getextrema()[0] == 255:
        # Remove only background connected to a border. Keep enclosed colors in the character.
        candidates = ImageOps.invert(matte(frame, background).getchannel('A'))
        border = ImageOps.expand(candidates, border=1, fill=255)
        ImageDraw.floodfill(border, (0, 0), 128)
        mask = border.crop((1, 1, frame.width + 1, frame.height + 1))
        alpha = mask.point(lambda value: 0 if value == 128 else 255)
        if alpha.getextrema()[0] == 255:
            raise ValueError('Opaque frame has no matching border background; inspect the original')
        frame.putalpha(alpha)
    if not alpha.getbbox():
        raise ValueError('An action-pack frame is empty after background removal')
    return frame


def clean_directions(args):
    source = Path(args.run).resolve()
    state = read_json(source / 'run.json')
    if (state.get('kind') != 'directions' or state.get('status') != 'completed'
            or state.get('method') or state.get('count') != 8
            or state.get('files') != {direction: direction + '.png' for direction in CELLS}):
        raise ValueError('Download a completed perfect-eight-directions result first')
    width, height = state['frameWidth'], state['frameHeight']
    preview = Image.new('RGBA', (width * 3, height * 3))
    frames = {}
    for direction in PACK_SOURCES:
        with Image.open(source / state['files'][direction]) as image:
            if image.size != (width, height):
                raise ValueError('Perfect directions must share a common canvas')
            frame = transparent_frame(image.convert('RGBA'), COLORS['white'])
        cell = CELLS[direction]
        preview.paste(frame, (cell % 3 * width, cell // 3 * height))
        frames[direction] = frame
    output = Path(args.out).resolve()
    output.mkdir(parents=True, exist_ok=False)
    for direction, frame in frames.items():
        frame.save(output / (direction + '.png'))
    preview.save(output / 'directions.png')
    state.update(method='action-pack', directions=PACK_SOURCES,
                 files={direction: direction + '.png' for direction in PACK_SOURCES}, preview='directions.png')
    write_json(output / 'run.json', state)
    return state | {'run': str(output)}


def job_frames(run, job, directions, expected):
    state = read_json(run / 'run.json')
    if (state.get('kind') != 'sequence' or state.get('status') != 'succeeded'
            or state.get('direction') != job['direction'] or state.get('directionsRun') != str(directions)
            or state.get('requestSha256') != expected or not state.get('layout')):
        raise ValueError(f"Missing checked result for {job['action']}/{job['direction']}")
    layout, files = state['layout'], state['files']
    count, columns = layout['frames'], layout['columns']
    width, height = layout['frameWidth'], layout['frameHeight']
    if count != job['frames'] or layout['rows'] != (count + columns - 1) // columns:
        raise ValueError(f"Unexpected frame count or layout for {job['action']}/{job['direction']}")
    with Image.open(run / (files.get('animation') or files['originalAnimation'])) as gif:
        if gif.n_frames != count or gif.size != (width, height):
            raise ValueError('Action GIF does not match the downloaded layout')
        delays = [frame.info['duration'] for frame in ImageSequence.Iterator(gif)]
    background = COLORS[state['backgroundColor']]
    with Image.open(run / (files.get('image') or files['originalImage'])) as image:
        if image.size != (columns * width, layout['rows'] * height):
            raise ValueError('Action sheet does not match the downloaded layout')
        sheet = image.convert('RGBA')
    frames = []
    for i in range(count):
        x, y = i % columns * width, i // columns * height
        frames.append(transparent_frame(sheet.crop((x, y, x + width, y + height)), background))
    return frames, delays, columns


def export(args):
    plan_dir = Path(args.plan).resolve()
    state = read_json(plan_dir / 'plan.json')
    directions = Path(args.directions_run).resolve()
    reference = read_json(directions / 'run.json')
    if reference.get('method') != 'action-pack' or reference.get('status') != 'completed':
        raise ValueError('Use the locally cleaned action-pack directions')
    actions = state['actions']
    jobs = {(job['action'], job['direction']): job for job in state['jobs']}
    if (not actions or any(action not in ACTIONS for action in actions)
            or set(jobs) != {(action, direction) for action in actions for direction in PACK_SOURCES}):
        raise ValueError('Action pack plan is incomplete')
    output = Path(args.out).resolve()
    if output.exists():
        raise ValueError('Action pack output must be a new directory')
    output.parent.mkdir(parents=True, exist_ok=True)
    manifest = {'actions': {}, 'mirrors': MIRRORS}
    with TemporaryDirectory(prefix='.action-pack-', dir=output.parent) as temporary:
        staged = Path(temporary) / 'result'
        for action in actions:
            request = hashlib.sha256((plan_dir / f'{action}.json').read_bytes()).hexdigest()
            results = {}
            manifest['actions'][action] = results
            for direction in PACK_SOURCES:
                job = jobs[action, direction]
                frames, delays, columns = job_frames(plan_dir / 'jobs' / action / direction, job, directions, request)
                copies = {direction: frames}
                for target, source in MIRRORS.items():
                    if direction == source:
                        copies[target] = [ImageOps.mirror(frame) for frame in frames]
                for target, items in copies.items():
                    relative = Path(action) / target
                    loop = action != 'attack'
                    result = save_animation(items, delays, columns, staged / relative, loop)
                    result.update(directory=relative.as_posix(), durationsMs=delays, loop=loop,
                                  mirroredFrom=MIRRORS.get(target))
                    write_json(staged / relative / 'animation.json', result)
                    results[target] = result
        write_json(staged / 'manifest.json', manifest)
        staged.rename(output)
    return manifest | {'directory': str(output)}
