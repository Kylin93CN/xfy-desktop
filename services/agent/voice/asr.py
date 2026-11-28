import threading
import time
import re
from pathlib import Path
from .local_asr import LocalASR
from .speech_activity import speech_span


class ASRManager:
    def __init__(self,db,root,bundle):
        self.db=db
        self.lock=threading.Lock()
        self.simplifier=None
        self.local=LocalASR(Path(root),bundle)
        self.test_config={}
        self.context_words=lambda:[]

    def config(self):
        return {**self.db.get('voice_config',{}), **self.test_config}

    def words(self):
        config=self.db.get('voice_config',{})
        values=config.get('wake_words',['小肥鱼','小鱼'])+config.get('asr_hotwords',[])+list(self.context_words())
        return list(dict.fromkeys(w for w in values if isinstance(w,str) and 1<=len(w)<=30))[:64]

    def prepare(self,generation=None):
        self.local.ensure_ready(self.config(),generation)

    def installed(self):
        return self.local.installed()

    def transcribe_microphone(self,samples):
        speech=speech_span(samples)
        return self.transcribe(speech) if len(speech) else {'text':''}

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
            config=self.config()
            started=time.monotonic()
            result=self.local.transcribe(config,samples,self.words(),generation)
            raw,text=self.corrected(result['text'])
            return {**result,'raw_text':raw,'text':text,'backend':'funasr','duration_ms':round(len(samples)*1000/16000),
                    'latency_ms':round((time.monotonic()-started)*1000)}

    def close(self):
        self.local.close(self.config())
