import gc
import threading
import time
import re
from pathlib import Path
from .local_asr import LocalASR


class ASRManager:
    def __init__(self,db,root=None):
        self.db=db
        self.lock=threading.Lock()
        self.model=None
        self.identity=None
        self.last_used=0
        self.simplifier=None
        self.local=LocalASR(Path(root or Path(__file__).resolve().parents[3]))
        self.context_words=lambda:[]

    def words(self):
        config=self.db.get('voice_config',{})
        values=config.get('asr_hotwords',[])+config.get('wake_words',['小肥鱼','小鱼'])+list(self.context_words())
        return list(dict.fromkeys(w for w in values if isinstance(w,str) and 1<=len(w)<=30))[:64]

    def prepare(self,generation=None):
        config=self.db.get('voice_config',{})
        if config.get('asr_backend')=='funasr':self.local.ensure_ready(config,generation)

    def partial(self,id,samples):
        generation=self.local.generation
        if self.db.get('voice_config',{}).get('asr_backend')!='funasr':return ''
        self.last_used=time.monotonic()
        text=self.local.request(self.db.get('voice_config',{}),'/v1/partial/'+id,samples,generation=generation).get('text','')
        return self.corrected(text)[0]

    def reset(self,id):self.local.reset(self.db.get('voice_config',{}),id)

    def corrected(self,text):
        if self.simplifier is None:
            from opencc import OpenCC
            self.simplifier=OpenCC('t2s')
        text=re.sub(r'(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])','',self.simplifier.convert(text))
        raw=text
        for source,target in sorted(self.db.get('voice_config',{}).get('asr_corrections',{}).items(),key=lambda item:-len(item[0])):
            text=text.replace(source,target)
        return raw,text

    def transcribe(self,samples):
        generation=self.local.generation
        with self.lock:
            config=self.db.get('voice_config',{})
            if config.get('asr_backend')=='funasr':
                started=time.monotonic()
                try:
                    result=self.local.request(config,'/v1/final',samples,self.words(),generation=generation)
                    raw,text=self.corrected(result['text'])
                    return {**result,'raw_text':raw,'text':text,'backend':'funasr','duration_ms':round(len(samples)*1000/16000),'latency_ms':round((time.monotonic()-started)*1000)}
                finally:self.last_used=time.monotonic()
            from faster_whisper import WhisperModel
            path=config.get('asr_model','')
            if not path or not (Path(path)/'model.bin').is_file():
                raise ValueError('请先配置本地 faster-whisper small 模型。')
            identity=(path,config.get('asr_device','cpu'))
            if self.identity!=identity or self.model is None:
                self.model=None
                self.model=WhisperModel(path,device=identity[1],compute_type='int8',cpu_threads=4,local_files_only=True)
                self.identity=identity
            started=time.monotonic()
            try:
                language=config.get('language','zh')
                segments,info=self.model.transcribe(samples,language=None if language=='auto' else language,beam_size=3,hotwords=' '.join(self.words()))
                raw,text=self.corrected(''.join(s.text for s in segments).strip())
                return {'text':text,'raw_text':raw,'language':info.language,
                        'duration_ms':round(len(samples)*1000/16000),'latency_ms':round((time.monotonic()-started)*1000)}
            finally:self.last_used=time.monotonic()

    def unload(self,force=False):
        if not self.lock.acquire(blocking=force):return False
        try:
            limit=self.db.get('voice_config',{}).get('asr_idle_seconds',300)
            if (self.model is not None or self.local.ready) and (force or time.monotonic()-self.last_used>=limit):
                self.local.close(self.db.get('voice_config',{}))
                self.model=None
                self.identity=None
                gc.collect()
                return True
            return False
        finally:self.lock.release()

    def close(self):
        self.local.close(self.db.get('voice_config',{}));self.unload(True)
