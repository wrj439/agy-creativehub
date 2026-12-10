"""Prepare, submit, and recover ordinary-user One Image Max batches."""
import base64
from contextlib import contextmanager
import hashlib
import io
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import time
import uuid

from PIL import Image

from frameronin import read_json, write_json

TEMPLATES = {1: ('yitu-pro', (384, 832)), 2: ('wushui-v2', (640, 896))}
SLOTS = ('front', 'side', 'back')
FORMATS = {'PNG': 'png', 'JPEG': 'jpeg', 'WEBP': 'webp'}
JOBS = '/api/perfect-cut/jobs'
IMAGE_LIMIT = 4 * 1024 * 1024


def reference(path):
    with path.open('rb') as file:
        data = file.read(IMAGE_LIMIT + 1)
    if len(data) > IMAGE_LIMIT:
        raise ValueError('Reference must be at most 4 MiB')
    with Image.open(io.BytesIO(data)) as image:
        if image.format not in FORMATS or image.n_frames != 1 or image.width * image.height > 16_000_000:
            raise ValueError('Use a single PNG, JPEG, or WebP up to 16 million pixels')
        width, height = image.size
        if image.getexif().get(274) in (5, 6, 7, 8):
            width, height = height, width
        if width > 20 * height:
            raise ValueError('Reference is too wide for One Image Max')
        mime = FORMATS[image.format]
        image.load()
    return f'data:image/{mime};base64,' + base64.b64encode(data).decode('ascii')


def prepare(args):
    source = Path(args.request).resolve()
    options = read_json(source)
    if not isinstance(options, dict) or set(options) - {'versions', 'items'} or not isinstance(options.get('items'), list) or not options['items']:
        raise ValueError('Provide a nonempty list of One Image Max batch items')
    out = Path(args.out).resolve()
    if out.exists():
        raise ValueError('Use a new batch directory')
    out.parent.mkdir(parents=True, exist_ok=True)
    jobs = []
    with TemporaryDirectory(prefix='.max-batch-', dir=out.parent) as temporary:
        staged = Path(temporary) / 'batch'
        for index, item in enumerate(options['items'], 1):
            if not isinstance(item, dict) or set(item) - {'name', 'prompt', 'versions', 'references', 'backgroundColor', 'noWeapons'}:
                raise ValueError(f'Unknown fields in item {index}')
            name, prompt = item.get('name', f'角色 {index}'), item.get('prompt', '')
            versions, refs = item.get('versions', options.get('versions')), item.get('references', {})
            color, no_weapons = item.get('backgroundColor', '#FFFFFF'), item.get('noWeapons', True)
            if (not isinstance(name, str) or not name.strip() or len(name) > 120
                    or not isinstance(prompt, str) or len(prompt.strip().encode('utf-16-le')) > 4000
                    or not isinstance(versions, list) or not versions
                    or any(type(v) is not int or v not in TEMPLATES for v in versions)
                    or len(set(versions)) != len(versions)
                    or not isinstance(refs, dict) or set(refs) - set(SLOTS)
                    or any(not isinstance(value, str) or not value.strip() for value in refs.values())
                    or not (prompt.strip() or refs)
                    or not isinstance(color, str) or not re.fullmatch(r'#[a-fA-F0-9]{6}', color)
                    or type(no_weapons) is not bool):
                raise ValueError(f'Invalid One Image Max input in item {index}')
            images = [reference(source.parent / refs[slot]) for slot in SLOTS if slot in refs]
            item_dir = staged / f'{index:03}'
            item_dir.mkdir(parents=True)
            write_json(item_dir / 'input.json', dict(prompt=prompt.strip(), images=images,
                       generationOptions=dict(backgroundColor=color.upper(), noWeapons=no_weapons)))
            for version in versions:
                jobs.append(dict(item=index, name=name.strip(), version=version, requestId=str(uuid.uuid4())))
        write_json(staged / 'batch.json', {'jobs': jobs})
        staged.rename(out)
    return {'directory': str(out), 'plannedJobs': len(jobs), 'jobs': jobs}


@contextmanager
def batch_lock(directory):
    with (directory / '.batch-lock').open('a+b') as lock:
        try:
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise ValueError('This batch is already running in another process') from None
        yield


def job_id(key, request_id):
    fingerprint = hashlib.sha256(key.strip().encode()).hexdigest()
    return 'cut_' + hashlib.sha256((fingerprint + request_id).encode()).hexdigest()[:40]


def update_job(directory, state, response, template):
    if (not isinstance(response, dict) or response.get('id') != state['id']
            or response.get('template') != template or response.get('status') not in ('queued', 'running', 'completed', 'failed')):
        raise ValueError('Invalid One Image Max job response; query the same job')
    state['status'] = response['status']
    write_json(directory / 'run.json', state)


def download(api, directory, state, expected_size):
    data, status, headers = api.request(f"{JOBS}/{state['id']}/image", binary=True)
    if status != 200 or not headers.get('Content-Type', '').lower().startswith('image/png'):
        raise ValueError('One Image Max download is not PNG; retry status for the same job')
    try:
        with Image.open(io.BytesIO(data)) as image:
            if image.format != 'PNG' or image.n_frames != 1:
                raise ValueError('One Image Max result is not a single PNG')
            size = image.size
            image.verify()
    except (OSError, SyntaxError):
        raise ValueError('One Image Max returned a damaged PNG; retry the same download') from None
    temporary = directory / 'result.part'
    temporary.write_bytes(data)
    temporary.replace(directory / 'result.png')
    state.update(file='result.png', size=list(size), sha256=hashlib.sha256(data).hexdigest())
    if size != expected_size:
        state['warning'] = 'Result dimensions differ from the standard atlas; inspect the saved original'
    else:
        state.pop('warning', None)
    write_json(directory / 'run.json', state)


def saved(directory, state):
    path = directory / 'result.png'
    return state.get('file') == path.name and path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == state.get('sha256')


def collect(api, directory, state, template, expected_size, deadline):
    while True:
        if state['status'] == 'completed':
            download(api, directory, state, expected_size)
            return
        if state['status'] == 'failed' or deadline is not None and time.monotonic() >= deadline:
            return
        update_job(directory, state, api.request(f"{JOBS}/{state['id']}"), template)
        if state['status'] in ('completed', 'failed'):
            continue
        if deadline is None:
            return
        time.sleep(max(0, min(8, deadline - time.monotonic())))


def drive(api, args, submit=False):
    directory = Path(args.run).resolve()
    jobs = read_json(directory / 'batch.json')['jobs']
    if submit:
        if not args.confirm_charge or len(jobs) > args.max_jobs:
            raise ValueError(f'Batch has {len(jobs)} jobs; the complete batch must be authorized')
        if not 1 <= args.wait_minutes <= 60:
            raise ValueError('Wait time must be 1 to 60 minutes')
    deadline = time.monotonic() + args.wait_minutes * 60 if submit else None
    outcomes = []
    paused = False
    with batch_lock(directory):
        for job in jobs:
            item_dir = directory / f"{job['item']:03}"
            task_dir = item_dir / f"max{job['version']}"
            identifier = job_id(api.key, job['requestId'])
            template, expected_size = TEMPLATES[job['version']]
            outcome = job | {'status': 'prepared'}
            outcomes.append(outcome)
            body = None
            if task_dir.exists():
                state = read_json(task_dir / 'run.json')
                if state['id'] != identifier or state['host'] != api.host:
                    raise ValueError('Resume with the same FrameRonin service and Key')
                if state['status'] == 'failed' or state['status'] == 'completed' and saved(task_dir, state):
                    outcome.update(state)
                    continue
            elif submit and not paused and time.monotonic() < deadline:
                body = read_json(item_dir / 'input.json') | {'template': template, 'requestId': job['requestId']}
                task_dir.mkdir()
                state = {'id': identifier, 'host': api.host, 'status': 'submission-uncertain'}
                write_json(task_dir / 'run.json', state)
            else:
                continue

            try:
                if state.get('file') and (task_dir / 'result.png').is_file():
                    raise ValueError('Local result was modified; preserve it before downloading the original again')
                if body is not None:
                    update_job(task_dir, state, api.request(JOBS, body), template)
                collect(api, task_dir, state, template, expected_size, deadline)
            except ValueError as error:
                outcome['error'] = str(error)
                paused = True
            outcome.update(state)
            if state['status'] != 'completed':
                paused = True
    for outcome in outcomes:
        if outcome.get('file'):
            outcome['file'] = f"{outcome['item']:03}/max{outcome['version']}/result.png"
    unfinished = any(outcome['status'] == 'prepared' for outcome in outcomes)
    return {'directory': str(directory), 'plannedJobs': len(jobs), 'paused': paused or submit and unfinished, 'jobs': outcomes}
