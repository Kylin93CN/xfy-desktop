import hashlib
import io
import wave
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from services.agent.voice.tts import AudioResult


MAX_AUDIO=20*1024*1024


def breeze_url(value):
    try:
        parsed=urlsplit(value.strip())
        if (parsed.scheme!='http' or parsed.hostname not in {'127.0.0.1','localhost','::1'}
                or parsed.username or parsed.password or parsed.path not in {'','/'}
                or parsed.query or parsed.fragment or parsed.port is not None and not 1<=parsed.port<=65535):
            raise ValueError()
    except ValueError:
        raise ValueError('Breeze 地址需为本机 HTTP 地址，例如 http://127.0.0.1:17876。') from None
    return value.strip().rstrip('/')


class BreezeTTS:
    id='breeze'

    def __init__(self,client):
        self.client=client

    async def status(self,options):
        url=breeze_url(options['breeze']['url'])
        try:
            response=await self.client.get(url+'/health',timeout=2)
            data=response.json()
            if response.headers.get('X-Breeze-WebUI')!='1' or not isinstance(data,dict):
                raise ValueError()
            ready=response.status_code==200 and data.get('status')=='ok' and data.get('sample_rate')==24000
            return {'state':'ready' if ready else 'loading','loaded':ready}
        except (httpx.HTTPError,ValueError):
            return {'state':'offline','loaded':False,'last_error':'本机 Breeze 服务未就绪，请检查地址并在服务管家启动 Breeze TTS 2。'}

    async def cache_options(self,options):
        settings=options['breeze']
        if (await self.status(options))['state']!='ready':
            raise ValueError('本机 Breeze 服务未就绪，请在服务管家启动 Breeze TTS 2。')
        try:
            response=await self.client.get(breeze_url(settings['url'])+'/v1/model',timeout=3)
            response.raise_for_status()
            digest=response.json()['model_digest']
            if not isinstance(digest,str) or len(digest)!=64 or any(c not in '0123456789abcdef' for c in digest):
                raise ValueError()
        except (httpx.HTTPError,ValueError,KeyError,TypeError):
            raise ValueError('无法核验 Breeze 模型，请检查本机服务版本。') from None
        reference=self.reference(settings)
        return {**options,'breeze_model':digest,'breeze_reference':hashlib.sha256(reference).hexdigest()}

    def reference(self,settings):
        if not settings['reference']:return b''
        path=Path(settings['reference'])
        try:
            if path.suffix.casefold() not in {'.wav','.mp3','.flac','.ogg'} or not 0<path.stat().st_size<=MAX_AUDIO:
                raise ValueError()
            with path.open('rb') as source:audio=source.read(MAX_AUDIO+1)
            if not audio or len(audio)>MAX_AUDIO:raise ValueError()
            return audio
        except (OSError,ValueError):
            raise ValueError('Breeze 参考音频不可读，支持 20 MB 以内的 WAV、MP3、FLAC 或 OGG。') from None

    async def synthesize(self,text,options):
        settings=options['breeze']
        reference=self.reference(settings)
        if hashlib.sha256(reference).hexdigest()!=options['breeze_reference']:
            raise ValueError('Breeze 参考音频刚被修改，请重新试听。')
        fields={'text':text,'instruction':settings['instruction'],'cfg_scale':str(settings['cfg_scale']),
                'seed':str(settings['seed']),'ref_text':settings['prompt']}
        files={'ref_audio':(Path(settings['reference']).name,reference,'application/octet-stream')} if reference else None
        audio=bytearray()
        try:
            async with self.client.stream('POST',breeze_url(settings['url'])+'/v1/audio/speech',
                    data=fields,files=files,timeout=httpx.Timeout(180,connect=3)) as response:
                if response.status_code==409:raise ValueError('Breeze 正在处理其他合成，请稍后重试。')
                response.raise_for_status()
                if (response.headers.get('content-type','').split(';')[0]!='audio/pcm'
                        or response.headers.get('X-Sample-Format')!='s16le'
                        or response.headers.get('X-Sample-Rate')!='24000'):
                    raise ValueError('Breeze 返回的音频格式不正确，需要 24 kHz、s16le PCM。')
                async for chunk in response.aiter_bytes():
                    audio.extend(chunk)
                    if len(audio)>MAX_AUDIO:raise ValueError('Breeze 返回的音频超过 20 MB。')
        except httpx.TimeoutException:
            raise ValueError('Breeze 合成等待超时，请检查本机服务状态。') from None
        except httpx.HTTPError:
            raise ValueError('Breeze 合成连接失败，请检查服务状态、参考音频和逐字稿。') from None
        if not audio or len(audio)%2:raise ValueError('Breeze 返回了空音频或不完整的 PCM。')
        output=io.BytesIO()
        with wave.open(output,'wb') as wav:
            wav.setparams((1,2,24000,0,'NONE',''))
            wav.writeframes(audio)
        return AudioResult(output.getvalue(),self.id)
