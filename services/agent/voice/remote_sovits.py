import asyncio
import ipaddress
import time
from contextlib import asynccontextmanager
from urllib.parse import urlsplit
import httpx
from .tts import AudioResult,SOVITS_SAMPLING,sovits_sampling

HEALTH_BUDGET=8
HEALTH_RETRY_DELAYS=(.5,1)


class RemoteHealthError(ValueError):
    def __init__(self,reason,attempts,elapsed,cause=None,status=None):
        messages={'connection':'远端连接失败','timeout':'远端健康检查超时','not_ready':'远端模型暂未就绪','http':'远端健康接口返回错误','invalid_response':'远端健康响应无效','wrong_voice':'远端服务或音色身份不正确'}
        super().__init__(messages[reason]+'，请检查推理服务、地址和来源白名单。')
        self.diagnostic={'phase':'health','reason':reason,'attempts':attempts,'elapsed_ms':round(elapsed*1000),'cause_type':type(cause).__name__ if cause else None,'http_status':status}


def lan_tts_url(value):
    try:
        parsed=urlsplit(value.strip())
        address=ipaddress.ip_address(parsed.hostname or '')
        allowed=any(address in ipaddress.ip_network(network) for network in ['10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','127.0.0.0/8'])
        if not allowed or parsed.scheme not in {'http','https'} or parsed.username or parsed.password or parsed.path not in {'','/'} or parsed.query or parsed.fragment:raise ValueError()
        if parsed.port is not None and not 1<=parsed.port<=65535:raise ValueError()
    except ValueError:raise ValueError('远端 TTS 地址必须是局域网 IPv4 的 HTTP/HTTPS 地址，不含路径、账号或参数。') from None
    return value.strip().rstrip('/')


class RemoteGPTSoVITS:
    id='remote_gpt_sovits'

    def __init__(self,db,client=None):
        self.db,self.client=db,client

    @asynccontextmanager
    async def connection(self,timeout):
        if self.client is not None:
            yield self.client,{'timeout':timeout}
        else:
            async with httpx.AsyncClient(timeout=timeout,trust_env=False,follow_redirects=False) as client:
                yield client,{}

    async def status(self,options):
        url=lan_tts_url(options.get('remote_gpt_sovits_url',''))
        try:
            async with self.connection(httpx.Timeout(2,connect=1)) as (client,kwargs):
                response=await client.get(url+'/health',**kwargs)
            data=response.json()
        except (httpx.HTTPError,ValueError):return {'state':'offline','loaded':False}
        if not isinstance(data,dict) or data.get('service')!='xiaofeiyu-gpt-sovits':
            return {'state':'offline','loaded':False,'last_error':'无法核验远端推理服务，请检查地址和来源白名单。'}
        ready=response.status_code==200 and data.get('ready') is True
        return {'state':('synthesizing' if data.get('busy') else 'ready') if ready else 'loading',
                'loaded':ready,'sampling':data.get('sampling') is True}

    async def inspect(self,options):
        url=lan_tts_url(options.get('remote_gpt_sovits_url',''))
        started=time.monotonic();attempt=0;cause=None;status=None;reason='connection'
        try:
            async with asyncio.timeout(HEALTH_BUDGET):
                async with self.connection(httpx.Timeout(3,connect=2)) as (client,kwargs):
                    for attempt in range(1,4):
                        cause=None;status=None
                        try:
                            response=await client.get(url+'/health',**kwargs);status=response.status_code;response.raise_for_status()
                        except httpx.HTTPStatusError as exc:
                            reason='http';cause=exc
                            if status not in {502,503,504}:break
                        except httpx.TransportError as exc:
                            reason='timeout' if isinstance(exc,httpx.TimeoutException) else 'connection';cause=exc
                        else:
                            try:data=response.json()
                            except ValueError as exc:reason='invalid_response';cause=exc;break
                            if not isinstance(data,dict):reason='invalid_response';break
                            identity=data.get('voice_id','')
                            if data.get('service')!='xiaofeiyu-gpt-sovits' or not isinstance(identity,str) or len(identity)!=64 or any(c not in '0123456789abcdef' for c in identity):reason='wrong_voice';break
                            if data.get('ready') is True:return {**options,'remote_gpt_sovits_url':url,
                                'remote_gpt_sovits_identity':identity,'remote_gpt_sovits_sampling':data.get('sampling') is True}
                            reason='not_ready'
                        if attempt<3:await asyncio.sleep(HEALTH_RETRY_DELAYS[attempt-1])
        except TimeoutError as exc:reason='timeout';cause=exc
        raise RemoteHealthError(reason,attempt,time.monotonic()-started,cause,status) from cause

    async def health(self):
        try:
            await self.inspect(self.db.get('voice_config',{}))
            return {'available':True,'message':'远端模型已加载，可通过局域网合成。'}
        except (ValueError,httpx.HTTPError):return {'available':False,'message':'远端未配置、未就绪或连接失败。'}

    async def cache_options(self,options):
        # Check the live voice identity before using cached speech; model changes cannot reuse old audio.
        return await self.inspect(options)

    async def synthesize(self,text,options):
        url=lan_tts_url(options.get('remote_gpt_sovits_url',''))
        payload={'text':text,'speed':options.get('speed',1),'voice_id':options['remote_gpt_sovits_identity']}
        sampling=sovits_sampling(options)
        if options.get('remote_gpt_sovits_sampling'):payload.update(sampling)
        elif sampling!=SOVITS_SAMPLING:raise ValueError('远端推理服务版本过旧，请更新后再使用自定义采样参数。')
        audio=bytearray()
        async with self.connection(httpx.Timeout(options.get('remote_gpt_sovits_timeout',60),connect=2)) as (client,kwargs):
            async with client.stream('POST',url+'/tts',json=payload,**kwargs) as response:
                response.raise_for_status()
                if response.headers.get('content-type','').split(';')[0]!='audio/wav':raise ValueError('远端未返回 WAV 音频。')
                async for chunk in response.aiter_bytes():
                    audio.extend(chunk)
                    if len(audio)>20*1024*1024:raise ValueError('远端音频超过大小上限。')
        return AudioResult(bytes(audio),self.id)
