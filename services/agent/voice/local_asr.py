import json
import os
import secrets
import subprocess
import threading
import time
from pathlib import Path

import httpx
from ..providers.base import credential_get,credential_set


class LocalASR:
    def __init__(self,root):
        self.root=Path(root);self.process=None;self.ready=False;self.instance=None;self.lock=threading.Lock();self.log=None;self.generation=0

    def settings(self,config):
        root=Path(config.get('local_asr_root') or self.root)
        if not root.is_absolute() or str(root).startswith(('\\\\','//')):raise ValueError('本地 ASR 项目目录必须为本机绝对路径。')
        return root,'http://127.0.0.1:'+str(config.get('local_asr_port',17324))

    def installed(self,config):
        root,_=self.settings(config)
        return all(path.is_file() for path in [root/'.runtime/asr/Scripts/python.exe',root/'services/local_asr/server.py',root/'models/funasr/streaming/model.pt',root/'models/funasr/final/model.pt'])

    def headers(self):
        token=credential_get('local_asr.token')
        if not token:raise ValueError('本地 ASR 凭据尚未初始化。')
        return {'Authorization':'Bearer '+token}

    def health(self,config):
        _,url=self.settings(config)
        try:
            response=httpx.get(url+'/api/service/health',timeout=1,trust_env=False)
            response.raise_for_status();value=response.json()
            if value.get('service')!='xiaofeiyu-local-asr':raise ValueError('ASR 端口被其他服务占用。')
            return value
        except (httpx.ConnectError,httpx.ConnectTimeout):return None

    def ensure_ready(self,config,generation=None):
        generation=self.generation if generation is None else generation
        with self.lock:
            if generation!=self.generation:raise ValueError('本地 ASR 请求已取消。')
            if self.ready:return
            health=self.health(config)
            if not health:
                if not self.installed(config):raise ValueError('请先准备本地 FunASR 环境与模型，并配置项目目录。')
                if not credential_get('local_asr.token'):credential_set('local_asr.token',secrets.token_urlsafe(32))
                root,_=self.settings(config)
                self.log=(root/'.runtime/asr/service.log').open('a',encoding='utf-8')
                env={k:v for k,v in os.environ.items() if k in {'PATH','SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','APPDATA','LOCALAPPDATA','USERPROFILE'}}
                env.update(PYTHONUTF8='1',PYTHONIOENCODING='utf-8',HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1',MODELSCOPE_OFFLINE='1',PORT=str(config.get('local_asr_port',17324)))
                self.process=subprocess.Popen([str(root/'.runtime/asr/Scripts/python.exe'),'-u',str(root/'services/local_asr/server.py')],cwd=root,env=env,stdin=subprocess.DEVNULL,stdout=self.log,stderr=self.log,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
            deadline=time.monotonic()+120
            while time.monotonic()<deadline:
                if generation!=self.generation:raise ValueError('本地 ASR 请求已取消。')
                if self.process and self.process.poll() is not None:raise ValueError('本地 ASR 启动失败，请查看其服务日志。')
                health=self.health(config)
                if health and health.get('ready'):
                    self.ready=True;self.instance=health.get('instance');return
                time.sleep(.25)
            raise ValueError('本地 ASR 模型加载超时。')

    def request(self,config,path,samples=None,words=None,method='POST',generation=None):
        import numpy as np
        generation=self.generation if generation is None else generation
        self.ensure_ready(config,generation);_,url=self.settings(config)
        if generation!=self.generation:raise ValueError('本地 ASR 请求已取消。')
        headers=self.headers()
        if words is not None:headers['X-ASR-Hotwords']=json.dumps(words[:64],ensure_ascii=True)
        content=np.asarray(samples,dtype='<f4').tobytes() if samples is not None else b''
        try:
            with httpx.Client(timeout=60 if path=='/v1/final' else 8,trust_env=False) as client:
                response=client.request(method,url+path,content=content,headers=headers)
                if response.status_code!=200:raise ValueError('本地 ASR 未能完成识别，请检查服务状态。')
                if generation!=self.generation:raise ValueError('本地 ASR 请求已取消。')
                return response.json()
        except httpx.HTTPError:
            if generation==self.generation:self.ready=False
            raise ValueError('本地 ASR 连接失败或超时，不会自动切换识别模型。') from None

    def reset(self,config,id):
        generation=self.generation
        if not self.ready:return
        try:self.request(config,'/v1/partial/'+id,method='DELETE',generation=generation)
        except (ValueError,httpx.HTTPError):pass

    def close(self,config):
        self.generation+=1
        with self.lock:
            process=self.process;was_ready=self.ready;self.process=None;self.ready=False
            try:
                if process and process.poll() is None:
                    if was_ready:
                        try:
                            health=self.health(config)
                            if health and health.get('instance')==self.instance:
                                _,url=self.settings(config)
                                httpx.post(url+'/api/service/shutdown',headers=self.headers(),timeout=3,trust_env=False).raise_for_status()
                                process.wait(timeout=8)
                                return
                        except (ValueError,httpx.HTTPError,subprocess.TimeoutExpired):
                            pass
                    if process.poll() is None:
                        process.terminate()
                    process.wait(timeout=5)
            finally:
                self.instance=None
                if self.log:self.log.close();self.log=None
