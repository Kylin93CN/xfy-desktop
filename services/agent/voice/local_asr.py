import json
import os
import secrets
import subprocess
import threading
import time
from pathlib import Path

import httpx
from ..providers.base import credential_get,credential_set


MODEL_FILES = ('model.pt','configuration.json','config.yaml','am.mvn','seg_dict','tokens.json')


class LocalASR:
    def __init__(self,root,bundle):
        self.root=Path(root);self.process=None;self.ready=False;self.instance=None;self.lock=threading.Lock();self.log=None;self.generation=0
        self.bundle=bundle
        self.allow_project_installation=True

    def url(self,config):
        return 'http://127.0.0.1:'+str(config.get('local_asr_port',17434))

    def installation(self):
        bundle=self.bundle()
        if bundle:
            return bundle['path']/'runtime/python.exe',bundle['path']/'models/funasr'
        if not self.allow_project_installation:
            return None
        return self.root/'.runtime/asr/Scripts/python.exe',self.root/'models/funasr'

    def installed(self):
        installation = self.installation()
        if installation is None:
            return False
        python, models = installation
        return python.is_file() and all((models/'final'/name).is_file() for name in MODEL_FILES)

    def headers(self):
        token=credential_get('local_asr.token')
        if not token:raise ValueError('本地 ASR 凭据尚未初始化。')
        return {'Authorization':'Bearer '+token}

    def health(self,config):
        url=self.url(config)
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
            if not self.allow_project_installation and not self.installed():
                raise ValueError('请在「语音与模型」导入 FunASR 离线 ZIP。')
            health=self.health(config)
            if health and not self.allow_project_installation and (self.process is None or self.process.poll() is not None):
                raise ValueError('本地 FunASR 端口已被其他识别服务占用。')
            if not health:
                if not self.installed():raise ValueError('请在「语音与模型」导入 FunASR 离线 ZIP。')
                python, models = self.installation()
                if not credential_get('local_asr.token'):credential_set('local_asr.token',secrets.token_urlsafe(32))
                state=self.root/'.runtime/asr-state';state.mkdir(parents=True,exist_ok=True)
                self.log=(state/'service.log').open('a',encoding='utf-8')
                env={k:v for k,v in os.environ.items() if k.upper() in {'PATH','SYSTEMROOT','WINDIR','TEMP','TMP','APPDATA','LOCALAPPDATA','USERPROFILE'}}
                env.update(PYTHONUTF8='1',PYTHONIOENCODING='utf-8',HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1',MODELSCOPE_OFFLINE='1',
                           MYPET_ASR_STATE=str(state),XFY_ASR_MODELS=str(models),PORT=str(config.get('local_asr_port',17434)))
                self.process=subprocess.Popen([str(python),'-B','-u',str(self.root/'services/local_asr/server.py')],cwd=self.root,env=env,stdin=subprocess.DEVNULL,stdout=self.log,stderr=self.log,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
            deadline=time.monotonic()+120
            while time.monotonic()<deadline:
                if generation!=self.generation:raise ValueError('本地 ASR 请求已取消。')
                if self.process and self.process.poll() is not None:raise ValueError('本地 ASR 启动失败，请查看其服务日志。')
                health=self.health(config)
                if health and health.get('ready'):
                    self.ready=True;self.instance=health.get('instance');return
                time.sleep(.25)
            raise ValueError('本地 ASR 模型加载超时。')

    def transcribe(self,config,samples,words,generation):
        import numpy as np
        self.ensure_ready(config,generation);url=self.url(config)
        if generation!=self.generation:raise ValueError('本地 ASR 请求已取消。')
        headers=self.headers()
        headers['X-ASR-Hotwords']=json.dumps(words[:64],ensure_ascii=True)
        content=np.asarray(samples,dtype='<f4').tobytes()
        try:
            with httpx.Client(timeout=60,trust_env=False) as client:
                response=client.post(url+'/v1/final',content=content,headers=headers)
                if response.status_code!=200:raise ValueError('本地 ASR 未能完成识别，请检查服务状态。')
                if generation!=self.generation:raise ValueError('本地 ASR 请求已取消。')
                return response.json()
        except httpx.HTTPError:
            if generation==self.generation:self.ready=False
            raise ValueError('本地 FunASR 连接失败或超时。') from None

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
                                url=self.url(config)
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
