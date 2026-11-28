import asyncio
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import socket
import stat
import subprocess
import tempfile
from urllib.parse import urlsplit
from uuid import uuid4
import wave
from zipfile import ZipFile

import httpx

from services.agent.voice.tts import AudioResult
from services.agent.voice.local_asr import MODEL_FILES


class CancelledImport(ValueError):
    pass


NAMES = {'breeze': 'Breeze TTS 2', 'sovits': 'GPT-SoVITS V2'}
IO_UNIT = 4 << 20
MAX_AUDIO = 20 << 20
CATALOG = Path(__file__).with_name('voice_catalog.json')
TTS_FILES = ('app.py', 'runtime/python.exe', 'voice/reference.wav', 'voice/reference.txt')
ASR_FILES = ('runtime/python.exe', 'runtime/python311.dll', 'runtime/python311._pth',
             *(f'models/funasr/final/{name}' for name in MODEL_FILES))


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix('.part')
    temporary.write_text(json.dumps(value, ensure_ascii=False), 'utf-8')
    temporary.replace(path)


def read_json(path, default):
    try:
        return json.loads(path.read_text('utf-8'))
    except (OSError, ValueError):
        return default


def local_file(value, suffix):
    path = Path(value)
    if not path.is_absolute() or str(path).startswith(('\\\\', '//')) or path.suffix.lower() != suffix:
        raise ValueError(f'请选择本机的 {suffix} 文件。')
    return path.resolve(strict=True)


def safe_members(archive, root):
    seen = set()
    for entry in archive.infolist():
        name = entry.filename
        parts = PurePosixPath(name).parts
        if (len(parts) < 2 or parts[0] != root or '\\' in name or ':' in name or name.startswith('/')
                or any(part == '..' or part != part.rstrip(' .') for part in parts)
                or stat.S_ISLNK(entry.external_attr >> 16)):
            raise ValueError('ZIP 含无效文件路径。')
        # Reject case-insensitive collisions before affecting a Windows install.
        relative = Path(*parts[1:])
        identity = relative.as_posix().casefold()
        if identity in seen or any(part.split('.')[0].casefold() in ('con','prn','aux','nul','com1','lpt1') for part in parts[1:]):
            raise ValueError('ZIP 含重复或保留文件名。')
        seen.add(identity)
        yield entry, relative


def installed_bundles(store):
    catalog = read_json(CATALOG, {})
    active = read_json(store / 'active.json', {})
    result = {}
    for engine, digest in active.items():
        spec = catalog.get(digest) if isinstance(digest, str) else None
        if not spec or spec['engine'] != engine:
            continue
        root = store / 'bundles' / engine / digest[:16]
        if (root / '.verified').is_file() and (root / 'runtime/python.exe').is_file():
            result[engine] = {**spec, 'path':root, 'sha256':digest}
    return result


def package_options(tts_store, asr_store):
    stores = {'breeze': tts_store, 'sovits': tts_store, 'funasr': asr_store}
    selected = {store: read_json(store / 'active.json', {}) for store in (tts_store, asr_store)}
    options = []
    for digest, spec in read_json(CATALOG, {}).items():
        engine = spec['engine']
        store = stores[engine]
        root = store / 'bundles' / engine / digest[:16]
        required = ASR_FILES if engine == 'funasr' else TTS_FILES
        cached = (root / '.verified').is_file() and all((root / name).is_file() for name in required)
        url = spec.get('quark_url', '')
        if not isinstance(url, str) or not url.startswith('https://pan.quark.cn/s/') or len(urlsplit(url).path) <= 3:
            url = ''
        options.append({'sha256': digest, 'engine': engine, 'training': spec.get('training', False),
                        'cached': cached, 'active': cached and selected[store].get(engine) == digest,
                        'quark_url': url})
    return options


def activate_bundle(store, engine, digest):
    active = read_json(store / 'active.json', {})
    active[engine] = digest
    write_json(store / 'active.json', active)


def clear_active_bundles(*stores):
    cleared = []
    try:
        for store in stores:
            path = store / 'active.json'
            if path.is_file():
                value = read_json(path, {})
                write_json(path, {})
                cleared.append((path, value))
    except OSError as error:
        for path, value in reversed(cleared):
            write_json(path, value)
        raise ValueError('无法清除语音包配置，请检查数据目录是否可写后重试。') from error


def install_archive(path, store, update, cancelled, catalog=None, *, asr_store=None):
    path = local_file(path, '.zip')
    catalog = read_json(CATALOG, {}) if catalog is None else catalog
    size = path.stat().st_size
    if size not in {spec['bytes'] for spec in catalog.values()}:
        raise ValueError('文件大小与支持的离线 ZIP 不一致，请检查下载是否完整。')
    digest = hashlib.sha256()
    total = 0
    with path.open('rb') as source:
        for block in iter(lambda: source.read(IO_UNIT), b''):
            if cancelled():
                raise CancelledImport('已取消导入。')
            digest.update(block)
            total += len(block)
            update('校验 ZIP', total * 35 // size)
        fingerprint = digest.hexdigest()
        spec = catalog.get(fingerprint)
        if spec is None:
            raise ValueError('SHA-256 与发布目录不匹配，未运行 ZIP 里的程序。')
        engine = spec['engine']
        required = TTS_FILES
        if engine == 'funasr':
            if asr_store is None:
                raise ValueError('当前入口不支持 FunASR。')
            store = asr_store
            required = ASR_FILES
        destination = store / 'bundles' / engine / fingerprint[:16]
        if (destination / '.verified').is_file() and all((destination / name).is_file() for name in required):
            return engine, fingerprint, spec
        destination.parent.mkdir(parents=True, exist_ok=True)
        with ZipFile(source) as bundle, tempfile.TemporaryDirectory(dir=destination.parent, prefix='extract-') as stage:
            members = list(safe_members(bundle, spec['root']))
            expanded = sum(item.file_size for item, _ in members)
            if expanded > shutil.disk_usage(destination.parent).free - (256 << 20):
                raise ValueError('目标磁盘空间不足，解压至少需要可用空间 %.1f GB。' % (expanded / 1e9))
            payload = Path(stage) / 'payload'
            payload.mkdir()
            total = 0
            for entry, relative in members:
                if cancelled():
                    raise CancelledImport('已取消导入。')
                target = payload / relative
                if entry.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                with bundle.open(entry) as material, target.open('xb') as output:
                    for block in iter(lambda: material.read(IO_UNIT), b''):
                        if cancelled():
                            raise CancelledImport('已取消导入。')
                        output.write(block)
                        total += len(block)
                        update('正在解压', 35 + total * 64 // max(expanded, 1))
            if any(not (payload / name).is_file() for name in required):
                raise ValueError('离线包缺少运行时或模型文件。')
            (payload / '.verified').write_text(fingerprint, 'ascii')
            payload.replace(destination)
        return engine, fingerprint, spec


def child_environment(work, port=None):
    system = {key: value for key, value in os.environ.items() if key.upper() in
              {'PATH','SYSTEMROOT','WINDIR','TEMP','TMP','APPDATA','LOCALAPPDATA','USERPROFILE','USERNAME','COMSPEC'}}
    system.update(PYTHONNOUSERSITE='1', PYTHONUTF8='1', HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1',
                  HF_HOME=str(work/'hf'), TORCH_HOME=str(work/'torch'), MODELSCOPE_OFFLINE='1',
                  TORCHINDUCTOR_CACHE_DIR=str(work/'torchinductor'))
    system.setdefault('USERNAME', 'xfy-desktop')
    if port:
        system['PORT'] = str(port)
    return system


def available_loopback_port():
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        return listener.getsockname()[1]


class PortableVoices:
    def __init__(self, data):
        self.data = data / 'tts'
        self.bundle_store = self.data
        self.client = httpx.AsyncClient(trust_env=False, follow_redirects=False)
        self.lock = asyncio.Lock()
        self.process = None
        self.owner = None

    def installed(self):
        return {engine:bundle for engine,bundle in installed_bundles(self.bundle_store).items() if engine in NAMES}

    def activate(self, engine, digest):
        activate_bundle(self.bundle_store, engine, digest)

    def custom_voices(self):
        voices = self.data/'voices'
        result = []
        for file in sorted(voices.glob('*/voice.json')):
            entry = read_json(file, None)
            if entry and entry.get('id') == file.parent.name and entry.get('state') == 'ready':
                if entry.get('name')=='可莉 · 训练验证':
                    entry['name']='可莉（自训练）'
                result.append(entry)
        return result

    def voice_path(self, identifier):
        if not identifier or not re.fullmatch(r'[a-f0-9]{32}', identifier):
            raise ValueError('音色标识无效。')
        path = self.data/'voices'/identifier
        if not path.joinpath('voice.json').is_file():
            raise ValueError('训练音色不存在。')
        return path

    def status(self):
        owner=self.owner if self.process and self.process.returncode is None else None
        running=owner['engine'] if owner and owner.get('instance') and not owner.get('stopping') else None
        state='stopping' if owner and owner.get('stopping') else 'running' if running else 'starting'
        return {'engines': {engine: {'name': NAMES[engine], 'training': value['training'],
                                     'sha256': value['sha256'], 'voice': '可莉',
                                     'state':state if owner and owner['engine']==engine else 'stopped'}
                            for engine, value in self.installed().items()},
                'voices': self.custom_voices(), 'running': running}

    async def stop(self):
        process, owner = self.process, self.owner
        if not process or process.returncode is not None:
            self.process=None
            self.owner=None
            return
        owner['stopping']=True
        try:
            record = read_json(owner['path']/'.runtime/service-manager.json', {})
            if record.get('port') == owner['port'] and record.get('instance') == owner.get('instance'):
                try:
                    await self.client.post(owner['url'] + '/api/service/shutdown', headers={
                        'X-Service-Control-Token': record['token']}, timeout=8)
                    await asyncio.wait_for(process.wait(), 12)
                    return
                except (httpx.HTTPError, TimeoutError, KeyError):
                    pass
            if process.returncode is None:
                try:
                    process.kill()
                except ProcessLookupError:
                    pass
            await process.wait()
        finally:
            owner.pop('stopping',None)
            if process.returncode is not None:
                self.process=None
                self.owner=None

    async def start(self, engine, voice=None):
        spec = self.installed().get(engine)
        if not spec:
            raise ValueError('请先在语音与模型导入对应的离线 ZIP。')
        key = (spec['sha256'], voice or '')
        if self.owner and self.owner['key'] == key and self.process and self.process.returncode is None:
            return self.owner['url']
        await self.stop()
        root = spec['path']
        python = root/'runtime/python.exe'
        port = available_loopback_port()
        url = f'http://127.0.0.1:{port}'
        args = [str(python), '-B', '-u', str(Path(__file__).with_name('bundle_runner.py')), str(root)]
        if voice:
            args.append(str(self.voice_path(voice)))
        with (root/'xfy-voice.log').open('wb') as log:
            self.process = await asyncio.create_subprocess_exec(*args, cwd=root, env=child_environment(root/'.runtime', port),
                stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
        self.owner = {'engine':engine, 'path':root, 'port':port, 'url':url, 'key':key}
        expected = 'breeze-tts-webui' if engine == 'breeze' else 'pet-offline-gpt-sovits'
        try:
            for _ in range(600):
                if self.process.returncode is not None:
                    raise ValueError(f'{NAMES[engine]} 启动失败，请检查显卡或语音运行日志。')
                try:
                    response = await self.client.get(url + '/api/service/health', timeout=1)
                    record = read_json(root/'.runtime/service-manager.json', {})
                    state = response.json()
                    if (response.is_success and record.get('port') == port and state.get('service') == expected
                            and state.get('ready') and state.get('instance') == record.get('instance')):
                        self.owner['instance'] = state['instance']
                        return url
                except (httpx.HTTPError, ValueError):
                    pass
                await asyncio.sleep(.3)
            raise ValueError('离线语音引擎加载超时。')
        except BaseException:
            await self.stop()
            raise

    async def synthesis(self, engine, text, voice=None, sampling=None, reference=None, transcript='', instruction='', speed=1):
        url = await self.start(engine, voice if engine == 'sovits' else None)
        if engine == 'breeze':
            if voice:
                root = self.voice_path(voice)
                reference = root/'breeze-reference.wav'
                transcript = (root/'breeze-reference.txt').read_text('utf-8').strip()
            fields = {'text': text, 'instruction': instruction, 'cfg_scale': '1', 'ref_text': transcript}
            files = {'ref_audio': ('reference.wav', reference.read_bytes(), 'audio/wav')} if reference else None
            method = self.client.stream('POST', url+'/v1/audio/speech', data=fields, files=files, timeout=180)
        else:
            method = self.client.stream('POST', url+'/tts', json={'text':text,'speed':speed, **(sampling or {})}, timeout=120)
        audio = bytearray()
        try:
            async with method as response:
                response.raise_for_status()
                kind = response.headers.get('content-type', '').split(';')[0]
                expected = 'audio/pcm' if engine == 'breeze' else 'audio/wav'
                if kind != expected:
                    raise ValueError('引擎没有返回有效的音频格式。')
                if engine == 'breeze' and (response.headers.get('X-Sample-Rate'), response.headers.get('X-Sample-Format')) != ('24000','s16le'):
                    raise ValueError('Breeze 返回了不支持的 PCM 格式。')
                async for chunk in response.aiter_bytes():
                    audio.extend(chunk)
                    if len(audio) > MAX_AUDIO:
                        raise ValueError('语音响应超过了大小上限。')
        except httpx.HTTPError:
            raise ValueError(f'{NAMES[engine]} 未能完成合成，请检查运行状态。') from None
        if engine == 'breeze':
            audio = wav_pcm(audio)
        if not audio or not audio.startswith(b'RIFF'):
            raise ValueError('合成结果为空。')
        return AudioResult(bytes(audio), engine)

    async def close(self):
        async with self.lock:
            await self.stop()
            await self.client.aclose()


def wav_pcm(data, rate=24000):
    if not data or len(data) % 2:
        raise ValueError('音频数据不完整。')
    result = io.BytesIO()
    with wave.open(result,'wb') as audio:
        audio.setparams((1, 2, rate, 0, 'NONE', ''))
        audio.writeframes(data)
    return result.getvalue()
