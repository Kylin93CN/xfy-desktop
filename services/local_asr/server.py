import asyncio
import gc
import json
import os
import secrets
import socket
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

import numpy as np
from fastapi import FastAPI,HTTPException,Request

ROOT=Path(__file__).resolve().parents[2]
SERVICE='xiaofeiyu-local-asr'


class ASREngine:
    def __init__(self,models=None):
        self.directory=Path(models or os.environ.get('MYPET_ASR_MODELS') or ROOT/'models/funasr')
        self.online=None;self.final=None;self.ready=False
        self.lock=threading.Lock();self.sessions={}

    def load(self):
        from funasr import AutoModel
        options=dict(device='cpu',ncpu=4,disable_update=True,disable_log=True,disable_pbar=True,trust_remote_code=False)
        for folder in ('streaming','final'):
            if not (self.directory/folder/'model.pt').is_file():raise ValueError('请先运行本地 ASR 准备脚本，模型尚未安装。')
        self.online=AutoModel(model=str(self.directory/'streaming'),**options)
        self.final=AutoModel(model=str(self.directory/'final'),**options)
        self.ready=True

    @staticmethod
    def text(results):return ''.join(str(r.get('text','')) for r in results if isinstance(r,dict)).strip()

    def transcribe(self,samples,words):
        with self.lock:
            result=self.final.generate(input=samples,hotword=' '.join(words),disable_pbar=True,disable_log=True,batch_size=1)
            return self.text(result)

    def partial(self,id,samples):
        with self.lock:
            current=time.monotonic()
            self.sessions={k:v for k,v in self.sessions.items() if current-v['used']<90}
            if id not in self.sessions:
                if len(self.sessions)>=8:raise ValueError('实时识别会话已满。')
                self.sessions[id]={'cache':{},'buffer':np.empty(0,dtype=np.float32),'text':'','used':current,'samples':0}
            session=self.sessions[id];session['used']=current;session['samples']+=len(samples)
            if session['samples']>16000*65:
                self.sessions.pop(id,None);raise ValueError('单次识别超过时长限制。')
            session['buffer']=np.concatenate([session['buffer'],samples])
            while len(session['buffer'])>=9600:
                chunk=session['buffer'][:9600];session['buffer']=session['buffer'][9600:]
                result=self.online.generate(input=chunk,cache=session['cache'],is_final=False,chunk_size=[0,10,5],encoder_chunk_look_back=4,decoder_chunk_look_back=1,disable_pbar=True,disable_log=True)
                session['text']+=self.text(result)
            return session['text']

    def reset(self,id):
        with self.lock:self.sessions.pop(id,None)

    def close(self):
        with self.lock:
            self.ready=False;self.sessions.clear();self.online=None;self.final=None;gc.collect()


def create_app(engine=None,token=None):
    engine=engine or ASREngine()
    if token is None:
        import keyring
        token=keyring.get_password('xfy-desktop','local_asr.token')
        if not token:
            token=secrets.token_urlsafe(32);keyring.set_password('xfy-desktop','local_asr.token',token)

    @asynccontextmanager
    async def lifespan(app):
        await asyncio.to_thread(engine.load)
        try:yield
        finally:await asyncio.to_thread(engine.close)

    app=FastAPI(lifespan=lifespan);app.state.engine=engine;app.state.instance=secrets.token_hex(16);app.state.shutdown=None

    @app.middleware('http')
    async def guard(request,call_next):
        from fastapi.responses import JSONResponse
        host=request.headers.get('host','').split(':')[0]
        if host not in {'127.0.0.1','localhost','testserver'} or request.headers.get('origin'):
            return JSONResponse({'detail':'拒绝此来源。'},status_code=403)
        if request.url.path!='/api/service/health' and not secrets.compare_digest(request.headers.get('authorization',''),'Bearer '+token):
            return JSONResponse({'detail':'需要本机 ASR 授权。'},status_code=401)
        return await call_next(request)

    async def audio(request,maximum):
        data=bytearray()
        async for chunk in request.stream():
            data.extend(chunk)
            if len(data)>maximum*4:raise HTTPException(413,'音频超过本次限制。')
        if not data or len(data)%4:raise HTTPException(400,'需要 16kHz 单声道 float32 音频。')
        samples=np.frombuffer(data,dtype='<f4').copy()
        if not np.isfinite(samples).all() or np.abs(samples).max()>1.01:raise HTTPException(400,'音频采样值无效。')
        return samples

    @app.get('/api/service/health')
    async def health():return {'service':SERVICE,'instance':app.state.instance,'ready':engine.ready,'backend':'funasr-2pass','device':'cpu'}

    @app.post('/v1/final')
    async def final(request:Request):
        raw=request.headers.get('x-asr-hotwords','[]')
        try:
            if len(raw)>16384:raise ValueError()
            words=json.loads(raw)
            if not isinstance(words,list) or len(words)>64 or not all(isinstance(w,str) and 1<=len(w)<=30 for w in words):raise ValueError()
        except (ValueError,TypeError):raise HTTPException(400,'热词格式无效。') from None
        samples=await audio(request,16000*60)
        started=time.monotonic()
        try:text=await asyncio.to_thread(engine.transcribe,samples,words)
        except Exception:raise HTTPException(503,'本地句尾复核失败。') from None
        return {'text':text,'language':'zh','latency_ms':round((time.monotonic()-started)*1000)}

    @app.post('/v1/partial/{id}')
    async def partial(id:str,request:Request):
        import re
        if not re.fullmatch('[a-f0-9-]{16,40}',id):raise HTTPException(400,'会话编号无效。')
        samples=await audio(request,16000*2)
        try:text=await asyncio.to_thread(engine.partial,id,samples)
        except Exception:raise HTTPException(503,'实时识别失败。') from None
        return {'text':text}

    @app.delete('/v1/partial/{id}')
    async def reset(id:str):
        if len(id)>40:raise HTTPException(400,'会话编号无效。')
        await asyncio.to_thread(engine.reset,id);return {'ok':True}

    @app.post('/api/service/shutdown')
    async def shutdown():
        if app.state.shutdown:app.state.shutdown()
        return {'stopping':True}

    return app


def main():
    import uvicorn
    text=os.environ.get('PORT','17324')
    if not text.isascii() or not text.isdigit() or not 1<=int(text)<=65535:raise SystemExit('PORT must be 1-65535.')
    port=int(text);app=create_app()
    server=uvicorn.Server(uvicorn.Config(app,host='127.0.0.1',port=port,log_level='warning',access_log=False,timeout_graceful_shutdown=25))
    app.state.shutdown=lambda:setattr(server,'should_exit',True)
    record=Path(os.environ.get('MYPET_ASR_STATE') or ROOT/'.runtime/asr')/'service.json';record.parent.mkdir(parents=True,exist_ok=True)
    instance_lock=(record.parent/'instance.lock').open('a+b')
    instance_lock.seek(0,2)
    if instance_lock.tell()==0:instance_lock.write(b'0');instance_lock.flush()
    instance_lock.seek(0)
    sock=socket.socket(socket.AF_INET,socket.SOCK_STREAM)
    try:
        try:
            if os.name=='nt':
                import msvcrt
                msvcrt.locking(instance_lock.fileno(),msvcrt.LK_NBLCK,1)
            else:
                import fcntl
                fcntl.flock(instance_lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except OSError:raise SystemExit('An ASR instance already owns this runtime; nothing was stopped.') from None
        if os.name=='nt':sock.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
        sock.bind(('127.0.0.1',port))
        record.write_text(json.dumps({'service':SERVICE,'port':port,'instance':app.state.instance,'pid':os.getpid()}),encoding='utf-8')
        server.run(sockets=[sock])
    except OSError:raise SystemExit('ASR port is unavailable; no other process was stopped.') from None
    finally:
        sock.close()
        instance_lock.close()
        try:
            if json.loads(record.read_text(encoding='utf-8')).get('instance')==app.state.instance:record.unlink()
        except (OSError,ValueError):pass


if __name__=='__main__':main()
