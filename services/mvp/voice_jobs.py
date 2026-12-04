import asyncio
from array import array
from contextlib import asynccontextmanager
import errno
import io
import json
import logging
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
import time
from uuid import uuid4
import wave

import numpy as np

from services.diagnostics import DiagnosticFailure, reason_message, remember_reason
from .bundles import CancelledImport, activate_bundle, child_environment, install_archive, package_options, wav_pcm, write_json


LOG = logging.getLogger(__name__)
MAX_RECORDING = 12 << 20
VERIFY_LINE = '阳台上的风慢慢停了，我们一起看看今天的天空吧。'


def normalize_recording(payload):
    import av

    frames = bytearray()
    resampler = av.AudioResampler(format='s16', layout='mono', rate=24000)
    try:
        with av.open(io.BytesIO(payload)) as media:
            if not media.streams.audio:
                raise ValueError('录音中没有音轨。')
            for source in media.decode(audio=0):
                for frame in resampler.resample(source):
                    frames.extend(frame.to_ndarray().tobytes())
                if len(frames)>24_000*2*13:
                    raise ValueError('请选择 3 到 10 秒的干净录音。')
            for frame in resampler.resample(None):
                frames.extend(frame.to_ndarray().tobytes())
    except av.FFmpegError:
        raise ValueError('无法读取录音，请尝试重新录制或导入 WAV。') from None
    seconds = len(frames)/(24_000*2)
    if not 3<=seconds<=10:
        raise ValueError('请选择 3 到 10 秒的干净录音。')
    if not audible(frames):
        raise ValueError('录音太安静，请重新录制。')
    return wav_pcm(frames)


def audible(payload):
    data = array('h')
    data.frombytes(payload)
    return bool(data) and max(map(abs,data))>=900 and math.sqrt(sum(value*value for value in data)/len(data))>=130


def character_error(expected, observed):
    first, second = [re.findall(r'[\u3400-\u9fff]', value) for value in (expected, observed)]
    row = list(range(len(second)+1))
    for index, character in enumerate(first,1):
        nxt=[index]
        for other_index,other in enumerate(second,1):
            nxt.append(min(nxt[-1]+1,row[other_index]+1,row[other_index-1]+int(character!=other)))
        row=nxt
    return row[-1]/max(1,len(first))


def voice_job_error(kind, error):
    message = str(error)
    code = f'VOICE_{kind.upper()}'
    if (isinstance(error, OSError) and error.errno == errno.ENOSPC
            or message.startswith(('目标磁盘空间不足', '训练需要至少'))):
        return f'{code}_DISK'
    if kind == 'import' and message.startswith(('ZIP 为空', 'ZIP 无法读取', '无法识别 ZIP')):
        return 'VOICE_IMPORT_ARCHIVE'
    return f'{code}_FAILED'


def import_reason(error):
    if isinstance(error, DiagnosticFailure):return error.code
    if isinstance(error, OSError):
        winerror = getattr(error, 'winerror', None)
        if winerror in (32, 33):return 'IMPORT_IN_USE'
        if winerror == 206 or error.errno == errno.ENAMETOOLONG:return 'IMPORT_PATH_LONG'
        if winerror in (39, 112) or error.errno == errno.ENOSPC:return 'IMPORT_DISK'
        if isinstance(error, PermissionError):return 'IMPORT_ACCESS'
        if isinstance(error, FileNotFoundError):return 'IMPORT_FILE'
    return 'IMPORT_FAILED'


class VoiceJobs:
    def __init__(self, runtime):
        self.runtime = runtime
        self.voices = runtime.portable
        self.current = None
        self.task = None
        self.cancelled = threading.Event()
        self.worker = None
        self.changing_packages = False

    @property
    def running(self):
        return self.task is not None and not self.task.done()

    def update(self, phase, progress):
        self.current = {**self.current, 'phase':phase, 'progress':progress}

    def status(self):
        if not self.runtime.local_voice_supported:
            return {'engines':{}, 'voices':[], 'running':None, 'job':None, 'asr_installed':False, 'packages':[]}
        return {**self.voices.status(), 'job':self.current, 'asr_installed':self.runtime.asr.installed(),
                'packages': package_options(self.voices.data, self.runtime.asr_store)}

    @asynccontextmanager
    async def change_packages(self):
        if self.running or self.changing_packages:
            raise ValueError('请先等待语音任务完成，再修改语音配置。')
        self.changing_packages = True
        try:
            yield
        finally:
            self.changing_packages = False

    async def use_cached(self, engine, digest):
        self.runtime.require_local_voice()
        async with self.change_packages():
            options = package_options(self.voices.data, self.runtime.asr_store)
            if not any(item['engine'] == engine and item['sha256'] == digest and item['cached'] for item in options):
                raise ValueError('本地语音包缺少文件，请重新导入 ZIP。')
            if engine == 'funasr':
                await asyncio.to_thread(self.runtime.asr.close)
                activate_bundle(self.runtime.asr_store, engine, digest)
                await self.runtime.emit('state', self.runtime.snapshot())
            else:
                async with self.voices.lock:
                    await self.voices.stop()
                    self.voices.activate(engine, digest)
        return self.status()

    def start(self, kind, operation, **details):
        if self.running or self.changing_packages:
            raise ValueError('另一个语音任务正在运行。')
        self.current = {'id':uuid4().hex, 'kind':kind, 'state':'running', 'phase':'准备中', 'progress':0, **details}
        self.cancelled.clear()

        async def execute():
            try:
                result = await operation()
                self.current = {**self.current, 'state':'done', 'phase':'已完成', 'progress':100, 'result':result}
            except (CancelledImport, asyncio.CancelledError):
                self.current = {**self.current, 'state':'cancelled', 'phase':'已取消'}
            except Exception as error:
                logger = LOG.warning if isinstance(error, DiagnosticFailure) else LOG.exception
                logger('Local %s failed [XFY_DIAGNOSTIC=%s]', kind, voice_job_error(kind, error))
                message = str(error) if isinstance(error, ValueError) else '任务失败，请检查本机磁盘和语音运行日志。'
                if kind == 'import':
                    reason = import_reason(error)
                    remember_reason(self.runtime.db, reason, self.current.get('engine') or 'voice')
                    if not isinstance(error, DiagnosticFailure):message = reason_message(reason)
                self.current = {**self.current, 'state':'error', 'message':message, 'failed_at':time.time()}

        self.task = asyncio.create_task(execute())
        return self.current

    def check(self):
        if self.cancelled.is_set():
            raise CancelledImport('已取消。')

    def import_zip(self, path, expected_engine=None):
        self.runtime.require_local_voice()
        def warn(message):
            self.current = {**self.current, 'warning':message}

        async def perform():
            engine, fingerprint, spec = await asyncio.to_thread(install_archive, path, self.voices.data,
                self.update, self.cancelled.is_set, asr_store=self.runtime.asr_store, warn=warn,
                expected_engine=expected_engine)
            self.current = {**self.current, 'engine':engine}
            self.check()
            if spec.get('sha256_mismatch'):
                return {'engine':engine, 'sha256':fingerprint, 'awaiting_activation':True}
            if engine=='funasr':
                await asyncio.to_thread(self.runtime.asr.close)
                self.check()
                activate_bundle(self.runtime.asr_store,engine,fingerprint)
                await self.runtime.emit('state',self.runtime.snapshot())
                return {'engine':engine}
            async with self.voices.lock:
                await self.voices.stop()
                self.voices.activate(engine, fingerprint)
            return {'engine':engine, 'training':spec['training']}
        return self.start('import', perform, engine=expected_engine)

    async def terminate_training(self):
        worker = self.worker
        if worker and worker.returncode is None:
            if os.name == 'nt':
                executable = Path(os.environ['SystemRoot'])/'System32/taskkill.exe'
                command = await asyncio.create_subprocess_exec(str(executable), '/pid', str(worker.pid), '/t', '/f',
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
                await command.wait()
            else:
                worker.kill()
            await worker.wait()

    async def cancel(self):
        if self.running:
            self.cancelled.set()
            await self.terminate_training()

    def train(self, raw, transcript, name):
        self.runtime.require_local_voice()
        packages = self.voices.installed()
        if 'breeze' not in packages or not packages.get('sovits', {}).get('training'):
            raise ValueError('训练需要 Breeze TTS 2 ZIP 和包含训练组件的 GPT-SoVITS ZIP。')

        async def perform():
            if shutil.disk_usage(self.voices.data).free < (5<<30):
                raise ValueError('训练需要至少 5 GB 可用空间。')
            recording = await asyncio.to_thread(normalize_recording, raw)
            work = self.voices.data/'training'/self.current['id']
            work.mkdir(parents=True)
            reference = work/'reference.wav'
            reference.write_bytes(recording)
            (work/'reference.txt').write_text(transcript,'utf-8')
            async with self.voices.lock:
                self.check()
                await self.generate(work, reference, transcript)
                await self.voices.stop()
                await self.fit(work, packages['sovits']['path'])
                self.check()
                return await self.save_voice(work, name)
        return self.start('train', perform)

    async def generate(self, work, reference, transcript):
        lines = (Path(__file__).with_name('training_lines.txt')).read_text('utf-8-sig').splitlines()
        target = work/'wav'
        target.mkdir(exist_ok=True)
        self.update('加载 Breeze', 2)
        url = await self.voices.start('breeze')
        dataset = []
        candidates = []
        has_asr = self.runtime.asr.installed()
        for start in range(0,len(lines),4):
            self.check()
            group = lines[start:start+4]
            data = {'texts':json.dumps(group,ensure_ascii=False),'ref_text':transcript,'cfg_scale':'1',
                    'seed':str(6900+start),'max_new_tokens':'380'}
            response = await self.voices.client.post(url+'/v1/audio/speech/batch', data=data,
                    files={'ref_audio':('reference.wav', reference.read_bytes(),'audio/wav')}, timeout=190)
            response.raise_for_status()
            sizes = [int(value) for value in response.headers['X-Segment-Bytes'].split(',')]
            if (len(sizes)!=len(group) or sum(sizes)!=len(response.content)
                    or (response.headers.get('X-Sample-Rate'),response.headers.get('X-Sample-Format'))!=('24000','s16le')):
                raise ValueError('Breeze 的批量音频格式无效。')
            offset = 0
            for index,(size,line) in enumerate(zip(sizes,group),start+1):
                clip = response.content[offset:offset+size]
                offset += size
                duration = size/48000
                if size%2 or not 1.2<=duration<=14 or not audible(clip):
                    continue
                score = 0
                if has_asr:
                    raw = np.frombuffer(clip,dtype='<i2').astype(np.float32)/32768
                    samples = np.interp(np.arange(0,len(raw),1.5),np.arange(len(raw)),raw).astype(np.float32)
                    score = character_error(line,(await asyncio.to_thread(self.runtime.asr.transcribe,samples))['text'])
                if score>.13:
                    continue
                path = target/f'voice_{index:03d}.wav'
                path.write_bytes(wav_pcm(clip))
                dataset.append(f'{path.as_posix()}|voice|zh|{line}')
                if 3.3<=duration<=6:
                    candidates.append((score,abs(duration-4.4),path,line))
            self.update(f'生成并检查语料 {min(start+4,len(lines))}/{len(lines)}', 5 + 48*min(start+4,len(lines))//len(lines))
        if len(dataset)<60 or not candidates:
            raise ValueError('通过检查的训练素材不足，请换一段更清晰的录音。')
        (work/'screened.list').write_text('\n'.join(dataset)+'\n','utf-8')
        _, _, chosen, line = min(candidates)
        shutil.copyfile(chosen, work/'fit-reference.wav')
        (work/'fit-reference.txt').write_text(line,'utf-8')
        write_json(work/'dataset.json', {'clips':len(dataset),'asr_screened':has_asr})

    async def fit(self, work, bundle):
        env = child_environment(work/'.cache')
        self.worker = await asyncio.create_subprocess_exec(str(bundle/'runtime/python.exe'), '-B', '-u',
            str(Path(__file__).with_name('train_worker.py')), str(bundle/'engine'), str(work),
            cwd=bundle/'engine', env=env, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
        worker = self.worker
        try:
            with (work/'train.log').open('wb') as log:
                async for raw in worker.stdout:
                    log.write(raw)
                    log.flush()
                    line = raw.decode('utf-8','replace').strip()
                    if line.startswith('phase:'):
                        phase = line[6:]
                        self.update(phase, {'特征提取':58,'训练 SoVITS':68,'训练 GPT':82}.get(phase,58))
            status = await worker.wait()
            self.check()
            if status:
                raise ValueError('GPT-SoVITS 训练失败，请查看训练任务目录中的日志。')
        finally:
            await self.terminate_training()
            self.worker = None

    async def save_voice(self, work, name):
        self.update('试听校验', 94)
        identifier = work.name
        ready = self.voices.data/'voices'/identifier
        ready.mkdir(parents=True)
        for original, filename in (('fit-reference.wav','reference.wav'),('fit-reference.txt','reference.txt'),
                                   ('voice.ckpt','voice.ckpt'),('voice.pth','voice.pth')):
            shutil.copyfile(work/original, ready/filename)
        shutil.copyfile(work/'reference.wav', ready/'breeze-reference.wav')
        shutil.copyfile(work/'reference.txt', ready/'breeze-reference.txt')
        meta = {'id':identifier,'name':name,'state':'verifying','license':'BreezeBlue non-commercial'}
        write_json(ready/'voice.json', meta)
        try:
            audio = await self.voices.synthesis('sovits',VERIFY_LINE,identifier)
            with wave.open(io.BytesIO(audio.audio),'rb') as preview:
                if not audible(preview.readframes(preview.getnframes())):
                    raise ValueError('训练产物已生成，验证试听未通过。')
            (ready/'preview.wav').write_bytes(audio.audio)
            self.check()
            meta['state']='ready'
            write_json(ready/'voice.json', meta)
            return meta
        except BaseException:
            meta['state']='failed'
            write_json(ready/'voice.json', meta)
            await self.voices.stop()
            raise
