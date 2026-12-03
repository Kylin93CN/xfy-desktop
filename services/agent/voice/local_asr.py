import json
import os
import secrets
import subprocess
import threading
import time
from pathlib import Path

import httpx
from services.diagnostics import DiagnosticFailure
from ..providers.base import credential_get,credential_set


MODEL_FILES = ('model.pt','configuration.json','config.yaml','am.mvn','seg_dict','tokens.json')


class LocalASR:
    def __init__(self,root,bundle):
        self.root=Path(root);self.process=None;self.ready=False;self.instance=None;self.lock=threading.Lock();self.log=None;self.generation=0
        self.bundle=bundle
        self.allow_project_installation=True
        self.log_start=0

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
        if not token:raise DiagnosticFailure('ASR_AUTH')
        return {'Authorization':'Bearer '+token}

    def health(self,config):
        url=self.url(config)
        try:
            response=httpx.get(url+'/api/service/health',timeout=1,trust_env=False)
            response.raise_for_status();value=response.json()
            if not isinstance(value,dict) or value.get('service')!='xiaofeiyu-local-asr':raise DiagnosticFailure('ASR_PORT')
            return value
        except (httpx.ConnectError,httpx.ConnectTimeout):return None
        except (httpx.HTTPError,ValueError) as error:
            if isinstance(error,DiagnosticFailure):raise
            raise DiagnosticFailure('ASR_CONNECT') from error

    def startup_failure(self, log, returncode):
        text=''
        try:
            with log.open('rb') as source:
                source.seek(max(self.log_start, source.seek(0,2)-65536))
                text=source.read().decode('utf-8','replace').lower()
        except OSError:
            pass
        status=returncode & 0xffffffff
        if 'asr port is unavailable' in text or 'already owns this runtime' in text:return 'ASR_PORT'
        if '模型尚未安装' in text:return 'ASR_PACKAGE'
        if ('dll load failed' in text or any(f'winerror {code}]' in text for code in (126,127,1114))
                or status in (0xc0000135,0xc000007b)):return 'ASR_DLL'
        if 'modulenotfounderror' in text or 'importerror:' in text:return 'ASR_DEPENDENCY'
        if ('memoryerror' in text or 'out of memory' in text or 'winerror 1455' in text or 'paging file is too small' in text
                or status in (0xc0000017,0xc000012d)):return 'ASR_MEMORY'
        if 'permissionerror' in text or 'winerror 5]' in text:return 'ASR_ACCESS'
        if '[xfy_asr_stage=model]' in text:return 'ASR_MODEL'
        return 'ASR_START'

    def ensure_ready(self,config,generation=None):
        generation=self.generation if generation is None else generation
        with self.lock:
            if generation!=self.generation:raise ValueError('本地 ASR 请求已取消。')
            if self.ready:return
            if not self.allow_project_installation and not self.installed():
                raise DiagnosticFailure('ASR_PACKAGE')
            health=self.health(config)
            running=self.process is not None and self.process.poll() is None
            if health and not self.allow_project_installation and not running:
                raise DiagnosticFailure('ASR_PORT')
            log_path=self.root/'.runtime/asr-state/service.log'
            if not health and not running:
                if not self.installed():raise DiagnosticFailure('ASR_PACKAGE')
                python, models = self.installation()
                if not credential_get('local_asr.token'):credential_set('local_asr.token',secrets.token_urlsafe(32))
                state=log_path.parent
                env={k:v for k,v in os.environ.items() if k.upper() in {'PATH','SYSTEMROOT','WINDIR','TEMP','TMP','APPDATA','LOCALAPPDATA','USERPROFILE'}}
                env.update(PYTHONUTF8='1',PYTHONIOENCODING='utf-8',HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1',MODELSCOPE_OFFLINE='1',
                           MYPET_ASR_STATE=str(state),XFY_ASR_MODELS=str(models),PORT=str(config.get('local_asr_port',17434)))
                if self.log:self.log.close();self.log=None
                try:
                    state.mkdir(parents=True,exist_ok=True)
                    self.log=log_path.open('a',encoding='utf-8');self.log_start=self.log.tell()
                    self.process=subprocess.Popen([str(python),'-B','-u',str(self.root/'services/local_asr/server.py')],cwd=self.root,env=env,stdin=subprocess.DEVNULL,stdout=self.log,stderr=self.log,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
                except OSError as error:
                    if self.log:self.log.close();self.log=None
                    raise DiagnosticFailure('ASR_ACCESS' if isinstance(error,PermissionError) else 'ASR_PACKAGE' if isinstance(error,FileNotFoundError) else 'ASR_START') from error
            deadline=time.monotonic()+120
            while time.monotonic()<deadline:
                if generation!=self.generation:raise ValueError('本地 ASR 请求已取消。')
                if self.process and (code:=self.process.poll()) is not None:
                    raise DiagnosticFailure(self.startup_failure(log_path,code))
                health=self.health(config)
                if health and health.get('ready'):
                    self.ready=True;self.instance=health.get('instance');return
                time.sleep(.25)
            raise DiagnosticFailure('ASR_TIMEOUT')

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
                if response.status_code==401:raise DiagnosticFailure('ASR_AUTH')
                if response.status_code!=200:raise DiagnosticFailure('ASR_INFERENCE')
                if generation!=self.generation:raise ValueError('本地 ASR 请求已取消。')
                return response.json()
        except httpx.HTTPError:
            if generation==self.generation:self.ready=False
            raise DiagnosticFailure('ASR_CONNECT') from None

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
