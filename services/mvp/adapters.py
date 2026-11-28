import os
import secrets
import subprocess
import time
from pathlib import Path
from services.agent.voice.local_asr import LocalASR
from services.agent.providers.base import credential_get,credential_set
from services.agent.voice.tts import AudioResult


class EdgeTTS:
    id='edge'
    async def synthesize(self,text,options):
        import edge_tts
        from aiohttp import ClientError
        chunks=[]
        try:
            async for part in edge_tts.Communicate(text,options['name'],rate=f"{round((options.get('speed',1)-1)*100):+d}%",pitch=f"{options.get('edge_pitch',0):+d}Hz").stream():
                if part['type']=='audio':
                    chunks.append(part['data'])
        except (ClientError, edge_tts.exceptions.EdgeTTSException, TimeoutError) as error:
            raise ValueError('Edge TTS 暂时无法合成，请检查网络后重试。') from error
        return AudioResult(b''.join(chunks),'edge','audio/mpeg')


def asr_environment(models,state,port):
    # Windows environment keys are case-insensitive; os.environ commonly exposes SYSTEMROOT.
    env={key:value for key,value in os.environ.items() if key.upper() in {'PATH','SYSTEMROOT','WINDIR','TEMP','TMP','APPDATA','LOCALAPPDATA','USERPROFILE'}}
    env.update(PORT=str(port),PYTHONUTF8='1',PYTHONIOENCODING='utf-8',MYPET_ASR_MODELS=str(models),MYPET_ASR_STATE=str(state),HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1',MODELSCOPE_OFFLINE='1')
    return env


class LocalSpeechASR(LocalASR):
    def __init__(self,root):super().__init__(root)

    def ensure_ready(self,config,generation=None):
        generation=self.generation if generation is None else generation
        with self.lock:
            if generation!=self.generation:raise ValueError('识别启动已取消。')
            if self.ready:return
            health=self.health(config)
            if health is None:
                external=Path(config.get('local_asr_root',''))
                python=external/'.runtime/asr/Scripts/python.exe'
                models=external/'models/funasr'
                if not python.is_file() or not (models/'final/model.pt').is_file():raise ValueError('请在语音设置中选择已准备 FunASR 的项目目录。')
                if not credential_get('local_asr.token'):credential_set('local_asr.token',secrets.token_urlsafe(32))
                state=self.root/'.runtime/asr-state';state.mkdir(parents=True,exist_ok=True)
                self.log=(state/'service.log').open('a',encoding='utf-8')
                env=asr_environment(models,state,config['local_asr_port'])
                self.process=subprocess.Popen([str(python),'-u',str(self.root/'services/local_asr/server.py')],cwd=self.root,env=env,stdin=subprocess.DEVNULL,stdout=self.log,stderr=self.log,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
            deadline=time.monotonic()+120
            while time.monotonic()<deadline:
                if generation!=self.generation:raise ValueError('识别启动已取消。')
                if self.process and self.process.poll() is not None:raise ValueError('本地 ASR 启动失败，请查看 .runtime/asr-state/service.log。')
                health=self.health(config)
                if health and health.get('ready'):
                    self.ready=True;self.instance=health.get('instance');return
                time.sleep(.25)
            raise ValueError('本地识别模型加载超时。')
