"""FrameRonin ordinary-user API client. Python 3.10+, Pillow for image operations."""
import argparse
import base64
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import subprocess
import urllib.error
import urllib.parse
import urllib.request
import uuid

DEFAULT_HOST = 'https://api.geminironin.com'
LINES = {'sol': 'high', 'terra': 'medium', 'luna': 'low', 'optus': 'optus', 'astra': 'astra'}
DEFAULT_LINE = 'optus'
CONFIG = Path.home() / '.config' / 'frameronin' / 'credentials.json'
ASSETS = {'image': 'sequence', 'animation': 'animation', 'originalImage': 'original-sequence', 'originalAnimation': 'original-animation'}
MIMES = {'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif'}
DURATIONS = {'half-second': 6, 'one-second': 24, 'one-half-seconds': 36, 'two-seconds': 54,
             'astra-90': 90, 'astra-126': 126, 'astra-156': 156, 'astra-192': 192}


def read_json(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def write_json(path, data):
    path = Path(path)
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
    temporary.replace(path)


def origin(value):
    parsed = urllib.parse.urlsplit(value)
    if (parsed.scheme != 'https' and not (parsed.scheme == 'http' and parsed.hostname in ('localhost', '127.0.0.1', '::1'))
            or not parsed.netloc or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ('', '/')):
        raise ValueError('Use an HTTPS service origin (HTTP allowed only on loopback)')
    return value.rstrip('/')


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError('API redirect refused; check the configured service origin')


class Client:
    def __init__(self, host, key):
        self.host, self.key = origin(host), key.strip()
        if not self.key or any(c in self.key for c in '\r\n'):
            raise ValueError('Configure a valid recharge API Key first')
        self.opener = urllib.request.build_opener(NoRedirect())

    def request(self, path, body=None, headers=None, binary=False, timeout=60):
        if not path.startswith('/') or path.startswith('//'):
            raise ValueError('Invalid API path')
        request = urllib.request.Request(self.host + path,
            data=json.dumps(body).encode() if body is not None else None,
            headers={'Content-Type': 'application/json', 'User-Agent': 'FrameRonin-Codex/1.9.0',
                     'Authorization': 'Bearer ' + self.key, **(headers or {})})
        try:
            with self.opener.open(request, timeout=timeout) as response:
                data = response.read()
                return (data, response.status, response.headers) if binary else json.loads(data)
        except urllib.error.HTTPError as error:
            # Never print a response body: some upstreams echo credentials.
            try:
                code = json.loads(error.read()).get('code', '')
            except (ValueError, AttributeError):
                code = ''
            code = code if isinstance(code, str) and re.fullmatch('[a-z_]{1,64}', code) else 'request_rejected'
            raise ValueError(f'HTTP {error.code}: {code}; do not resubmit an uncertain generation') from None
        except (urllib.error.URLError, TimeoutError, OSError):
            raise ValueError('Network interrupted; keep the run directory and query the same task, do not resubmit') from None


def client():
    # Read only the dedicated user-created configuration, never browser storage.
    config = read_json(CONFIG) if CONFIG.exists() else {}
    return Client(os.environ.get('FRAMERONIN_API_HOST') or config.get('host', DEFAULT_HOST),
                  os.environ.get('FRAMERONIN_API_KEY') or config.get('apiKey', ''))


def save_credentials(host, key):
    host = origin(host)
    key = key.strip()
    Client(host, key)
    if any(c.isspace() for c in key):
        raise ValueError('API Key must not contain whitespace')
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    temporary = CONFIG.with_name(str(uuid.uuid4()) + '.tmp')
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, 'w', encoding='utf-8') as output:
        json.dump({'host': host, 'apiKey': key}, output)
    temporary.replace(CONFIG)
    return {'configured': True, 'saved': True, 'host': host}


def configure(host=None, terminal=False):
    if not terminal and os.name == 'nt':
        command = ['powershell.exe', '-NoProfile', '-STA', '-WindowStyle', 'Hidden',
                   '-ExecutionPolicy', 'Bypass', '-File', str(Path(__file__).with_name('configure-api.ps1'))]
        if host:
            command += ['-ServiceHost', origin(host)]
        result = subprocess.run(command, capture_output=True, check=True, creationflags=subprocess.CREATE_NO_WINDOW)
        return json.loads(result.stdout.decode('utf-8-sig'))
    existing = read_json(CONFIG) if CONFIG.exists() else {}
    host = origin(host or existing.get('host') or DEFAULT_HOST)
    if terminal:
        if not sys.stdin.isatty():
            raise ValueError('Terminal mode requires an interactive terminal; use configure for a window')
        return save_credentials(host, getpass.getpass('Recharge API Key (hidden): '))
    try:
        import tkinter as tk
        from tkinter import ttk
    except ImportError:
        raise ValueError('A desktop Python with Tk is needed for the configuration window; terminal mode is optional') from None
    window = tk.Tk()
    window.title('FrameRonin · 连接代充 API')
    window.resizable(False, False)
    panel = ttk.Frame(window, padding=24)
    panel.grid()
    ttk.Label(panel, text='粘贴代充 API Key，即可开始创作', font=('', 16)).grid(row=0, column=0, columnspan=2, sticky='w', pady=(0, 20))
    entry = ttk.Entry(panel, width=46, show='•')
    entry.grid(row=1, column=0, pady=8)
    status = tk.StringVar(value='已配置，关闭会保留原配置。' if existing.get('apiKey') else '仅保存到本机。保存不会发起生成或扣费。')
    visible = tk.BooleanVar(value=False)
    ttk.Checkbutton(panel, text='显示 Key', variable=visible, command=lambda: entry.configure(show='' if visible.get() else '•')).grid(row=2, column=0, sticky='w')
    def paste():
        try:
            text = window.clipboard_get().strip()
            entry.delete(0, 'end')
            entry.insert(0, text)
        except tk.TclError:
            status.set('剪贴板中没有文字，请复制 API Key 后再粘贴。')
    ttk.Button(panel, text='粘贴', command=paste).grid(row=1, column=1, padx=(10, 0))
    ttk.Label(panel, text='连接服务：' + host).grid(row=3, column=0, columnspan=2, sticky='w', pady=16)
    ttk.Label(panel, textvariable=status).grid(row=4, column=0, columnspan=2, sticky='w')
    result = {'configured': bool(existing.get('apiKey')), 'saved': False, 'host': host}
    saving = False
    def save():
        nonlocal saving
        if saving or result['saved']:
            return
        saving = True
        save_button.state(['disabled'])
        try:
            result.update(save_credentials(host, entry.get()))
            entry.delete(0, 'end')
            window.destroy()
        except (ValueError, OSError):
            status.set('保存失败，请检查 Key 是否为空或包含空白字符，以及目录权限。')
        finally:
            saving = False
            if not result['saved']:
                save_button.state(['!disabled'])
    save_button = ttk.Button(panel, text='保存并继续', command=save)
    save_button.grid(row=5, column=1, pady=(20, 0))
    ttk.Button(panel, text='取消', command=window.destroy).grid(row=5, column=0, sticky='w', pady=(20, 0))
    entry.focus_set()
    window.mainloop()
    return result


def presets():
    return read_json(Path(__file__).parent.parent / 'assets' / 'starter-presets.json')


def new_run(path, host, kind):
    directory = Path(path).resolve()
    directory.mkdir(parents=True, exist_ok=False)
    write_json(directory / 'run.json', {'kind': kind, 'host': host, 'status': 'prepared'})
    return directory


def save_data_url(value, directory, stem):
    match = re.fullmatch(r'data:(image/(?:png|jpeg|gif));base64,([A-Za-z0-9+/=\s]+)', value or '')
    if not match:
        raise ValueError('Invalid result image')
    data = base64.b64decode(match[2], validate=False)
    from PIL import Image
    import io
    with Image.open(io.BytesIO(data)) as image:
        if Image.MIME.get(image.format) != match[1]:
            raise ValueError('Result MIME does not match its image')
        image.verify()
    name = stem + MIMES[match[1]]
    (directory / name).write_bytes(data)
    return name


def starter(api, args):
    from frameronin_images import starter_reference, contact_sheet
    prompt = Path(args.prompt_file).read_text(encoding='utf-8-sig').strip() if args.prompt_file else ''
    if len(prompt) > 1000 or not prompt and not args.reference:
        raise ValueError('Provide a description (up to 1000 characters) or reference')
    if not re.fullmatch('[A-Fa-f0-9]{6}', args.background):
        raise ValueError('Background must be six hex digits')
    images = [starter_reference(args.reference)] if args.reference else []
    if api.request('/api/starter-character/capabilities').get('croppedResults') is not True:
        raise ValueError('Backend must support cropped character results')
    directory = new_run(args.out, api.host, 'starter')
    state = {'kind': 'starter', 'host': api.host, 'status': 'submission-uncertain'}
    write_json(directory / 'run.json', state)
    result = api.request('/api/starter-character/generate', {'apiKey': api.key, 'prompt': prompt,
                         'userImages': images, 'backgroundHex': args.background}, timeout=1800)
    items = result.get('characters', [])
    if not 1 <= len(items) <= 6:
        raise ValueError('Backend did not return 1..6 characters')
    characters, seen = [], set()
    for item in items:
        index = item.get('index')
        if type(index) is not int or not 0 <= index < 6 or index in seen:
            raise ValueError('Invalid character index')
        seen.add(index)
        number = index + 1
        characters.append({'number': number,
            'image': save_data_url(item['image'], directory, f'character-{number}'),
            'original': save_data_url(item['original'], directory, f'character-{number}-original')})
    contact_sheet(characters, directory)
    state.update(status='awaiting-selection', characters=characters, background=result.get('background'))
    write_json(directory / 'run.json', state)
    return {'run': str(directory), 'preview': str(directory / 'choices.png'), 'characters': characters,
            'next': 'Use select with the character number from the active workflow.'}


def select(args):
    directory = Path(args.run).resolve()
    state = read_json(directory / 'run.json')
    if state.get('kind') != 'starter' or not any(c['number'] == args.number for c in state.get('characters', [])):
        raise ValueError('Choose one of the returned character numbers')
    state.update(selected=args.number, status='selected')
    write_json(directory / 'run.json', state)
    return {'selected': args.number, 'run': str(directory)}


def regular_uses(duration, quality):
    if duration.startswith('astra-'):
        return {'astra-90': 18, 'astra-126': 25, 'astra-156': 30, 'astra-192': 35}[duration]
    if quality == 'astra':
        return {'one-second': 4, 'one-half-seconds': 8, 'two-seconds': 12}[duration]
    return {'half-second': 1, 'one-second': 1, 'one-half-seconds': 2, 'two-seconds': 3}[duration] * {'low': 1, 'medium': 2, 'high': 3, 'optus': 3}[quality]


def sequence_line(options):
    line = options.get('line')
    quality = options.get('quality')
    if line is not None:
        if not isinstance(line, str) or line.strip().lower() not in LINES:
            raise ValueError('Unknown line; choose Sol, Terra, Luna, Optus, or Astra')
        line = line.strip().lower()
        if quality is not None and quality != LINES[line]:
            raise ValueError('line and quality disagree; choose one consistent line')
        return line, LINES[line]
    if quality is not None:
        line = next((name for name, value in LINES.items() if value == quality), None)
        if line is None:
            raise ValueError('Invalid sequence quality')
        return line, quality
    return DEFAULT_LINE, LINES[DEFAULT_LINE]


def sequence_offer(api, paid):
    offer = api.request('/partner/v1/pixel-create/offer', {'paidMode': paid})['data']
    if offer.get('pricingVersion') != 'rh-pricing-v2':
        raise ValueError('Unknown pricing version; update skill before submitting')
    return offer


def free_sequence_offer(offer, paid):
    return (not paid and offer.get('free') is True and offer.get('eligible') is True
            and offer.get('campaign', {}).get('state') == 'active')


def sequence(api, args, turnaround=False):
    from frameronin_images import reference, COLORS
    from frameronin_directions import sequence_reference, selected_character
    source = Path(args.character_run).resolve()
    chosen = read_json(source / 'run.json')
    selected = next((c for c in chosen.get('characters', []) if c['number'] == chosen.get('selected')), None)
    if chosen.get('kind') != 'starter' or not selected:
        raise ValueError('Ask the user to choose a character, then run select before sequence')
    if turnaround:
        if type(args.count) is not int or args.count not in (4, 8):
            raise ValueError('Ask the user to choose 4 or 8 directions; there is no default')
        _, direction_image, source_digest = selected_character(source)
        if chosen.get('host') != api.host:
            raise ValueError('Character belongs to another service')
    else:
        direction_image = sequence_reference(api, args)
    request_data = Path(args.request).read_bytes()
    options = json.loads(request_data.decode('utf-8-sig'))
    allowed = {'prompt', 'preset', 'duration', 'line', 'quality', 'renderQuality', 'backgroundColor', 'paidMode', 'endReference'}
    if not isinstance(options, dict) or set(options) - allowed:
        raise ValueError('Unknown sequence option; see starter-remote.md')
    prompt = options.get('prompt', '').strip()
    preset_choice = options.get('preset')
    if preset_choice == '自转多向（八方向）':
        preset_choice = '##自转多项8'
    preset = next((p for p in presets() if preset_choice in (p['token'], p['name'])), None)
    if preset_choice and not preset:
        raise ValueError('Unknown preset; run presets to list the website presets')
    if turnaround and (not preset or preset['token'] not in ('##自转多项8', '##迈步转身8') or options.get('endReference')):
        raise ValueError('Turnaround requires an eight-direction turning preset and no end reference')
    if preset:
        prompt = (prompt + '\n' + preset['token']).strip()
    if not prompt or len(prompt) > 8000:
        raise ValueError('Provide an action prompt or preset (up to 8000 characters)')
    duration = options.get('duration', preset['duration'] if preset else 'two-seconds')
    line, quality = sequence_line(options)
    background = options.get('backgroundColor', 'white')
    paid, render = options.get('paidMode', line == 'optus'), options.get('renderQuality', 'ultra')
    if duration not in DURATIONS or quality not in ('low', 'medium', 'high', 'astra', 'optus') or background not in COLORS or type(paid) is not bool or render not in ('high', 'ultra'):
        raise ValueError('Invalid sequence settings')
    if turnaround and DURATIONS[duration] < 8:
        raise ValueError('Turnaround needs at least eight frames to cover the direction set')
    if duration.startswith('astra-') and quality not in ('astra', 'optus') or quality == 'astra' and duration == 'half-second':
        raise ValueError('Duration is unavailable for this quality')
    if quality in ('astra', 'optus') and not paid:
        raise ValueError('Astra/Optus require paidMode; respect explicit false and do not switch lines automatically')
    image, size = reference(direction_image, background, quality in ('astra', 'optus'))
    end = reference(options['endReference'], background, quality in ('astra', 'optus'), size)[0] if options.get('endReference') else None
    offer = sequence_offer(api, paid)
    tokens = re.findall(r'(?<!\S)##\S+', prompt)
    if len(tokens) > 1 or any(token not in offer.get('promptPresets', []) for token in tokens):
        raise ValueError('Use one supported preset per generation')
    regular = regular_uses(duration, quality)
    free = free_sequence_offer(offer, paid)
    uses = 0 if free else regular
    if uses > args.max_uses or args.max_uses < 0:
        raise ValueError(f'Current generation requires {uses} uses, above the authorized maximum')
    body = dict(prompt=prompt, referenceImage=image, duration=duration, quality=quality,
                renderQuality=render, backgroundColor=background, pixelStyle=True, internalBackgroundMinPixels=64,
                shrink=0, traditionalBackgroundRemoval=False, edgeProtection='strong', pixelGridAlign=True,
                fanBenefitLine=False, expectedUses=regular)
    if end:
        body['endReferenceImage'] = end
    if free:
        body['expectedCampaignId'] = offer['campaign']['id']
    if paid:
        body['paidMode'] = True
    directory = new_run(args.out, api.host, 'sequence')
    state = dict(kind='sequence', host=api.host, status='submission-uncertain', selected=chosen['selected'],
                 source=str(source), duration=duration, frames=DURATIONS[duration], line=line, quality=quality, backgroundColor=background,
                 paidMode=paid, expectedUses=uses, maxUses=args.max_uses)
    if turnaround:
        state.update(purpose='turnaround', count=args.count, sourceSha256=source_digest, preset=preset['token'])
    else:
        state.update(directionsRun=str(Path(args.directions_run).resolve()), direction=args.direction,
                     requestSha256=hashlib.sha256(request_data).hexdigest())
    write_json(directory / 'run.json', state)
    task = api.request('/partner/v1/pixel-create', body)['data']
    if not isinstance(task.get('id'), str) or not re.fullmatch(r'[\w-]{1,100}', task['id']):
        raise ValueError('Submission response lacks a valid task ID; do not resubmit')
    state.update(id=task['id'], status=task['status'], billing=task.get('billing'))
    write_json(directory / 'run.json', state)
    return state | {'run': str(directory), 'next': 'Run status on this directory; never repeat sequence to poll.'}


def status(api, args):
    directory = Path(args.run).resolve()
    state = read_json(directory / 'run.json')
    if state.get('kind') == 'directions':
        from frameronin_directions import status as direction_status
        return direction_status(api, args)
    if state.get('kind') == 'reskin':
        from frameronin_reskin import status as reskin_status
        return reskin_status(api, args)
    if state.get('host') != api.host or not re.fullmatch(r'[\w-]{1,100}', state.get('id', '')):
        raise ValueError('Run has no recoverable task ID or belongs to another service')
    task_id = state['id']
    task = api.request(f'/partner/v1/jobs/{task_id}?statusOnly=1')['data']
    if task.get('id') != task_id or task.get('status') not in ('queued', 'processing', 'succeeded', 'failed', 'cancelled'):
        raise ValueError('Invalid task status')
    state.update(status=task['status'], billing=task.get('billing', state.get('billing')))
    if task.get('errorCode') and re.fullmatch('[a-z_]{1,64}', str(task['errorCode'])):
        state['errorCode'] = task['errorCode']
    if state.get('files') and not all((directory / name).is_file() for name in state['files'].values()):
        state.pop('files')
    write_json(directory / 'run.json', state)
    if task['status'] == 'succeeded' and not state.get('files'):
        if task.get('resultDelivery') == 'files-v1':
            download_files(api, directory, state)
        else:
            result = task.get('result') or api.request(f'/partner/v1/jobs/{task_id}')['data'].get('result', {})
            files = {key: save_data_url(asset.get('dataUrl'), directory, ASSETS[key]) for key, asset in result.items() if key in ASSETS}
            if not any(k in files for k in ('image', 'originalImage')) or not any(k in files for k in ('animation', 'originalAnimation')):
                raise ValueError('Result is missing the sequence or GIF; keep task and retry download')
            state['files'] = files
            write_json(directory / 'run.json', state)
    if state.get('files'):
        from PIL import Image
        image_name = state['files'].get('image') or state['files'].get('originalImage')
        gif_name = state['files'].get('animation') or state['files'].get('originalAnimation')
        with Image.open(directory / image_name) as sheet, Image.open(directory / gif_name) as gif:
            columns = 12 if state['duration'].startswith('astra-') else 6
            rows = (gif.n_frames + columns - 1) // columns
            if sheet.width != columns * gif.width or sheet.height != rows * gif.height:
                raise ValueError('Sequence grid does not match GIF dimensions; retain originals for inspection')
            state['layout'] = {'frames': gif.n_frames, 'columns': columns, 'rows': rows,
                               'frameWidth': gif.width, 'frameHeight': gif.height}
            if gif.n_frames != state['frames']:
                state['warning'] = 'Returned frame count differs from requested count; inspect before delivery'
        write_json(directory / 'run.json', state)
    if state.get('receiptPending') and state.get('files'):
        try:
            api.request(f'/partner/v1/pixel-create/paid-history/{task_id}/receipt', {'digest': state['deliveryDigest']})
            state.pop('receiptPending')
            write_json(directory / 'run.json', state)
        except ValueError:
            pass
    return state | {'run': str(directory), 'queueAhead': task.get('queueAhead')}


def download_files(api, directory, state):
    endpoint = f"/partner/v1/pixel-create/paid-history/{state['id']}"
    manifest_file = directory / 'delivery.json'
    if manifest_file.exists():
        delivery = read_json(manifest_file)
    else:
        request_id = state.setdefault('downloadRequestId', str(uuid.uuid4()))
        write_json(directory / 'run.json', state)
        task = api.request(endpoint + '/manifest?requestId=' + request_id)['data']
        if task.get('id') != state['id'] or task.get('status') != 'succeeded':
            raise ValueError('Download task mismatch')
        delivery = task['delivery']
        write_json(manifest_file, delivery)
    assets = delivery.get('assets', [])
    if delivery.get('version') != 1 or not re.fullmatch('[a-f0-9]{64}', delivery.get('digest', '')) or not 1 <= len(assets) <= 4:
        raise ValueError('Invalid delivery manifest')
    files = {}
    for asset in assets:
        key, mime, count, digest = (asset.get(k) for k in ('key', 'mimeType', 'bytes', 'sha256'))
        if key not in ASSETS or key in files or mime not in MIMES or type(count) is not int or not 0 < count <= 512 * 1024 * 1024 or not re.fullmatch('[a-f0-9]{64}', digest or ''):
            raise ValueError('Invalid delivery asset')
        filename = ASSETS[key] + MIMES[mime]
        partial = directory / (filename + '.part')
        if not partial.exists():
            partial.touch()
        offset = partial.stat().st_size
        if offset > count:
            raise ValueError('Invalid download checkpoint')
        with partial.open('ab') as output:
            while offset < count:
                end = min(count, offset + 256 * 1024) - 1
                data, code, headers = api.request(endpoint + f'/assets/{key}?sha256={digest}',
                    headers={'Range': f'bytes={offset}-{end}'}, binary=True)
                if code != 206 or headers.get('Content-Range') != f'bytes {offset}-{end}/{count}' or len(data) != end - offset + 1:
                    raise ValueError('Download range mismatch; keep checkpoint')
                output.write(data)
                output.flush()
                offset += len(data)
        if hashlib.sha256(partial.read_bytes()).hexdigest() != digest:
            partial.write_bytes(b'')
            raise ValueError('Download checksum mismatch; retry status to download again')
        # Keep the checkpoint until every asset has committed.
        (directory / filename).write_bytes(partial.read_bytes())
        files[key] = filename
    if not any(k in files for k in ('image', 'originalImage')) or not any(k in files for k in ('animation', 'originalAnimation')):
        raise ValueError('Delivery is missing a sequence or GIF')
    state.update(files=files, deliveryDigest=delivery['digest'])
    write_json(directory / 'run.json', state)
    # A receipt is sent only after all files and the local manifest are saved.
    try:
        api.request(endpoint + '/receipt', {'digest': delivery['digest']})
    except ValueError:
        state['receiptPending'] = True
        write_json(directory / 'run.json', state)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    setup = commands.add_parser('configure', help='Open a beginner-friendly API configuration window')
    setup.add_argument('--host')
    setup.add_argument('--terminal', action='store_true', help='Optional hidden terminal input for advanced users')
    commands.add_parser('presets')
    commands.add_parser('lines', help='List lines; Optus paid mode is the default. Inform the user and check budget before submission.')
    create = commands.add_parser('starter')
    create.add_argument('--prompt-file')
    create.add_argument('--reference')
    create.add_argument('--background', default='FFFFFF')
    create.add_argument('--out', required=True)
    create.add_argument('--confirm-charge', action='store_true', required=True, help='Only after user authorizes one character generation')
    choose = commands.add_parser('select')
    choose.add_argument('--run', required=True)
    choose.add_argument('--number', type=int, required=True)
    directions = commands.add_parser('directions', help='Generate perfect directions after the user chooses 4 or 8')
    directions.add_argument('--character-run', required=True)
    directions.add_argument('--count', type=int, choices=(4, 8), required=True)
    directions.add_argument('--out', required=True)
    directions.add_argument('--confirm-charge', action='store_true', required=True)
    turn = commands.add_parser('turnaround', help='Generate a turning preset before visually selecting direction frames')
    turn.add_argument('--character-run', required=True)
    turn.add_argument('--count', type=int, choices=(4, 8), required=True)
    turn.add_argument('--request', required=True)
    turn.add_argument('--out', required=True)
    turn.add_argument('--max-uses', type=int, required=True)
    turn.add_argument('--allow-verification-credit', action='store_true', required=True)
    turn_preview = commands.add_parser('turnaround-preview', help='Export numbered frame previews for local visual inspection')
    turn_preview.add_argument('--run', required=True)
    turn_preview.add_argument('--out', required=True)
    turn_select = commands.add_parser('turnaround-select', help='Extract the visually identified direction frames without generation')
    turn_select.add_argument('--preview-run', required=True)
    turn_select.add_argument('--selection', required=True)
    turn_select.add_argument('--out', required=True)
    seq = commands.add_parser('sequence')
    seq.add_argument('--character-run', required=True)
    seq.add_argument('--directions-run', required=True)
    seq.add_argument('--direction', choices=('front', 'back', 'left', 'right', 'frontLeft', 'frontRight', 'backLeft', 'backRight'), required=True)
    seq.add_argument('--request', required=True)
    seq.add_argument('--out', required=True)
    seq.add_argument('--max-uses', type=int, required=True)
    seq.add_argument('--allow-verification-credit', action='store_true', required=True, help='User accepts possible first-use 1-credit verification')
    poll = commands.add_parser('status')
    poll.add_argument('--run', required=True)
    prepare_reskin = commands.add_parser('reskin-prepare', help='Prepare a reskin preview locally without API calls')
    prepare_reskin.add_argument('--request', required=True)
    prepare_reskin.add_argument('--out', required=True)
    reskin = commands.add_parser('reskin', help='Submit a prepared quick reskin once')
    reskin.add_argument('--run', required=True)
    reskin.add_argument('--confirm-charge', action='store_true', required=True)
    reskin.add_argument('--allow-verification-credit', action='store_true', required=True)
    edit = commands.add_parser('process')
    edit.add_argument('--input', required=True)
    edit.add_argument('--out', required=True)
    edit.add_argument('--background')
    edit.add_argument('--tolerance', type=int, default=30)
    edit.add_argument('--scale', type=float, default=1)
    edit.add_argument('--colors', type=int)
    edit.add_argument('--columns', type=int)
    edit.add_argument('--frames', type=int)
    edit.add_argument('--fps', type=int, default=24)
    pack = commands.add_parser('action-pack-plan', help='Prepare a five-source, eight-direction action plan')
    pack.add_argument('--out', required=True)
    pack.add_argument('--action', choices=('walk', 'run', 'idle', 'attack'), action='append')
    pack.add_argument('--line', choices=tuple(LINES), default=DEFAULT_LINE)
    pack.add_argument('--paid-mode', action=argparse.BooleanOptionalAction, default=None)
    pack.add_argument('--quote', action='store_true', help='Check the current offer without submitting generation')
    pack_directions = commands.add_parser('action-pack-directions', help='Clean the five source views locally')
    pack_directions.add_argument('--run', required=True)
    pack_directions.add_argument('--out', required=True)
    pack_export = commands.add_parser('action-pack-export', help='Export checked jobs and mirror three directions per action')
    pack_export.add_argument('--plan', required=True)
    pack_export.add_argument('--directions-run', required=True)
    pack_export.add_argument('--out', required=True)
    max_prepare = commands.add_parser('max-batch-prepare', help='Validate and snapshot a One Image Max batch locally')
    max_prepare.add_argument('--request', required=True)
    max_prepare.add_argument('--out', required=True)
    max_run = commands.add_parser('max-batch-run', help='Run or resume an authorized One Image Max batch in order')
    max_run.add_argument('--run', required=True)
    max_run.add_argument('--max-jobs', type=int, required=True)
    max_run.add_argument('--confirm-charge', action='store_true', required=True)
    max_run.add_argument('--wait-minutes', type=int, default=30)
    max_status = commands.add_parser('max-batch-status', help='Check and download existing jobs without submitting generation')
    max_status.add_argument('--run', required=True)
    args = parser.parse_args()
    if args.command == 'configure':
        return configure(args.host, args.terminal)
    if args.command == 'presets':
        return presets()
    if args.command == 'lines':
        return [{'line': line, 'name': line.capitalize(), 'quality': quality, 'default': line == DEFAULT_LINE,
                 'requiresPaidMode': line in ('astra', 'optus'), 'defaultPaidMode': line == 'optus'} for line, quality in LINES.items()]
    if args.command == 'select':
        return select(args)
    if args.command == 'directions':
        from frameronin_directions import submit
        return submit(client(), args)
    if args.command == 'turnaround':
        return sequence(client(), args, turnaround=True)
    if args.command == 'turnaround-preview':
        from frameronin_turnaround import preview
        return preview(args)
    if args.command == 'turnaround-select':
        from frameronin_turnaround import select_frames
        return select_frames(args)
    if args.command == 'reskin-prepare':
        from frameronin_reskin import prepare
        return prepare(args)
    if args.command == 'reskin':
        from frameronin_reskin import submit
        return submit(client(), args)
    if args.command == 'process':
        from frameronin_images import process
        return process(args.input, args.out, args.background, args.tolerance, args.scale, args.colors, args.columns, args.frames, args.fps)
    if args.command == 'action-pack-plan':
        from frameronin_action_pack import plan
        return plan(args, client() if args.quote else None)
    if args.command == 'action-pack-directions':
        from frameronin_action_pack import clean_directions
        return clean_directions(args)
    if args.command == 'action-pack-export':
        from frameronin_action_pack import export
        return export(args)
    if args.command == 'max-batch-prepare':
        from frameronin_max_batch import prepare
        return prepare(args)
    if args.command in ('max-batch-run', 'max-batch-status'):
        from frameronin_max_batch import drive
        return drive(client(), args, submit=args.command == 'max-batch-run')
    return {'starter': starter, 'sequence': sequence, 'status': status}[args.command](client(), args)


if __name__ == '__main__':
    try:
        if hasattr(sys.stdout, 'reconfigure'):
            sys.stdout.reconfigure(encoding='utf-8')
        print(json.dumps(main(), ensure_ascii=False, indent=2))
    except Exception as error:
        # No traceback or arbitrary upstream/file contents in diagnostic output.
        message = str(error) if isinstance(error, ValueError) and not isinstance(error, json.JSONDecodeError) else type(error).__name__ + ': check local input and dependencies'
        print(json.dumps({'error': message}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
