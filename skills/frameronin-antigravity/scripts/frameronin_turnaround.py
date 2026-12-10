"""Export turning frames for visual inspection and extract the selected directions.

This module uses frame selections based on visual inspection.
"""
import hashlib
from pathlib import Path

from PIL import Image, ImageDraw

from frameronin import read_json, write_json
from frameronin_directions import CARDINALS, CELLS, selected_character


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def completed_turn(directory):
    directory = Path(directory).resolve()
    state = read_json(directory / 'run.json')
    if (state.get('kind') != 'sequence' or state.get('purpose') != 'turnaround'
            or state.get('status') != 'succeeded' or type(state.get('count')) is not int or state['count'] not in (4, 8)):
        raise ValueError('Finish the selected character turnaround before selecting frames')
    chosen, _, source_hash = selected_character(state['source'])
    if chosen.get('host') != state.get('host') or chosen['selected'] != state.get('selected') or source_hash != state.get('sourceSha256'):
        raise ValueError('Turnaround belongs to a different character selection')
    image = state.get('files', {}).get('image') or state.get('files', {}).get('originalImage')
    if not image:
        raise ValueError('Download the original turnaround sheet before previewing')
    return state, directory / image


def preview(args):
    source = Path(args.run).resolve()
    state, sheet_path = completed_turn(source)
    layout = state.get('layout', {})
    values = [layout.get(k) for k in ('frames', 'columns', 'rows', 'frameWidth', 'frameHeight')]
    if any(type(n) is not int or n <= 0 for n in values):
        raise ValueError('Missing verified turnaround layout; run status first')
    count, columns, rows, width, height = values
    if not state['count'] <= count <= 192 or rows != (count + columns - 1) // columns:
        raise ValueError('Turnaround does not contain enough frames or has an invalid grid')
    with Image.open(sheet_path) as source_image:
        if source_image.size != (columns * width, rows * height):
            raise ValueError('Turnaround sheet does not match its verified layout')
        sheet = source_image.convert('RGBA')
    output = Path(args.out).resolve()
    output.mkdir(parents=True, exist_ok=False)
    entries, previews = [], []
    for page_start in range(0, count, 24):
        page_count = min(24, count - page_start)
        contact = Image.new('RGB', (6 * 160, ((page_count + 5) // 6) * 184), '#e9e5df')
        draw = ImageDraw.Draw(contact)
        for index in range(page_start, page_start + page_count):
            x, y = index % columns * width, index // columns * height
            frame = sheet.crop((x, y, x + width, y + height))
            filename = f'frame-{index + 1:03}.png'
            frame.save(output / filename)
            entries.append({'number': index + 1, 'file': filename, 'sha256': digest(output / filename)})
            scale = min(144 / width, 156 / height)
            thumb = frame.resize((max(1, round(width * scale)), max(1, round(height * scale))), Image.Resampling.NEAREST)
            slot = index - page_start
            tx, ty = slot % 6 * 160, slot // 6 * 184
            contact.paste(thumb, (tx + (160 - thumb.width) // 2, ty + (160 - thumb.height) // 2), thumb)
            draw.text((tx + 8, ty + 165), f'Frame {index + 1}', fill='#302820')
        filename = f'preview-{page_start // 24 + 1:02}.png'
        contact.save(output / filename)
        previews.append(str(output / filename))
    record = dict(kind='turnaround-preview', turnRun=str(source), sheetSha256=digest(sheet_path),
                  taskId=state.get('id'), count=state['count'], frames=entries, previews=previews)
    write_json(output / 'run.json', record)
    return record | {'run': str(output), 'next': 'View the numbered previews and select distinct frames by observed facing.'}


def select_frames(args):
    preview_dir = Path(args.preview_run).resolve()
    record = read_json(preview_dir / 'run.json')
    if record.get('kind') != 'turnaround-preview':
        raise ValueError('Use the numbered turnaround preview directory')
    state, sheet_path = completed_turn(record['turnRun'])
    if record.get('sheetSha256') != digest(sheet_path) or record.get('taskId') != state.get('id') or record.get('count') != state['count']:
        raise ValueError('Turnaround changed after preview; inspect new previews before selection')
    expected = CARDINALS if state['count'] == 4 else list(CELLS)
    selection = read_json(args.selection)
    if not isinstance(selection, dict) or set(selection) != set(expected):
        raise ValueError('Visually select exactly the approved direction set')
    frames, numbers, hashes = {}, set(), set()
    for direction in expected:
        item = selection[direction]
        if (not isinstance(item, dict) or set(item) != {'frame', 'reason'} or type(item['frame']) is not int
                or not isinstance(item['reason'], str) or not item['reason'].strip()):
            raise ValueError('Each direction requires an observed frame number and visual reason')
        number = item['frame']
        if number in numbers or not 1 <= number <= len(record['frames']):
            raise ValueError('Direction frame numbers must be distinct and within the actual sequence')
        entry = record['frames'][number - 1]
        path = preview_dir / entry['file']
        if entry['number'] != number or digest(path) != entry['sha256']:
            raise ValueError('Preview frame changed; inspect original frames again')
        with Image.open(path) as image:
            frame = image.convert('RGBA')
        if not frame.getchannel('A').getbbox():
            raise ValueError('Selected direction frame is empty')
        pixel_hash = hashlib.sha256(frame.tobytes()).hexdigest()
        if pixel_hash in hashes:
            raise ValueError('Identical frames cannot stand in for different directions')
        numbers.add(number)
        hashes.add(pixel_hash)
        frames[direction] = frame
    output = Path(args.out).resolve()
    output.mkdir(parents=True, exist_ok=False)
    contact = Image.new('RGB', (4 * 160, ((len(expected) + 3) // 4) * 184), '#e9e5df')
    draw = ImageDraw.Draw(contact)
    for i, (direction, frame) in enumerate(frames.items()):
        frame.save(output / (direction + '.png'))
        scale = min(144 / frame.width, 156 / frame.height)
        thumb = frame.resize((max(1, round(frame.width * scale)), max(1, round(frame.height * scale))), Image.Resampling.NEAREST)
        x, y = i % 4 * 160, i // 4 * 184
        contact.paste(thumb, (x + (160 - thumb.width) // 2, y + (160 - thumb.height) // 2), thumb)
        draw.text((x + 4, y + 165), f'{direction}: {selection[direction]["frame"]}', fill='#302820')
    contact.save(output / 'directions.png')
    result = {key: state[key] for key in ('host', 'source', 'selected', 'sourceSha256', 'count')}
    result.update(kind='directions', method='turnaround', status='completed', turnRun=record['turnRun'],
                  turnTaskId=state.get('id'), sheetSha256=record['sheetSha256'], selection=selection,
                  directions=expected, files={d: d + '.png' for d in expected}, preview='directions.png')
    write_json(output / 'run.json', result)
    return result | {'run': str(output), 'next': 'Show direction preview, then generate walking separately for every selected direction.'}
