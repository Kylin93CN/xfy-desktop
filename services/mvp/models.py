import re
from functools import cache
from pathlib import Path
from urllib.parse import urlsplit
from typing import Literal
from pydantic import BaseModel,ConfigDict,Field,field_validator,field_serializer,model_validator
from services.agent.persona.profile import Persona
from services.agent.memory.service import SECRET
from services.agent.voice.remote_sovits import lan_tts_url
from .breeze_tts import breeze_url

ROLE_ANIMATION_STATES = {"idle","listening","thinking","speaking","happy","picked"}
EdgeVoiceName = Literal['zh-CN-XiaoyiNeural','zh-CN-XiaoxiaoNeural','zh-CN-YunxiNeural','zh-CN-YunjianNeural']

class StrictModel(BaseModel):
    model_config=ConfigDict(extra='forbid',allow_inf_nan=False)


class SovitsSampling(StrictModel):
    temperature:float=Field(default=1,ge=.1,le=2)
    top_p:float=Field(default=1,ge=.01,le=1)
    top_k:int=Field(default=5,ge=1,le=100)


class BreezeVoice(StrictModel):
    url:str=Field(default='http://127.0.0.1:17876',max_length=2048)
    instruction:str=Field(default='',max_length=2000)
    dynamic_instruction:bool=False
    reference:str=Field(default='',max_length=4096)
    prompt:str=Field(default='',max_length=2000)
    cfg_scale:float=Field(default=1,gt=0,le=10)
    seed:int=Field(default=42,ge=0,le=4294967295)

    @model_validator(mode='after')
    def validate_voice(self):
        self.url=breeze_url(self.url)
        if bool(self.reference.strip())!=bool(self.prompt.strip()):
            raise ValueError('Breeze 参考音频与对应逐字稿需要一起填写，也可以同时留空使用声音设计。')
        return self


class Voice(SovitsSampling):
    enabled:bool=True
    provider:str=Field(default='edge',pattern=r'^(auto|edge|windows|gpt_sovits|remote_gpt_sovits|breeze)$')
    breeze:BreezeVoice=Field(default_factory=BreezeVoice)
    edge_name:EdgeVoiceName='zh-CN-XiaoyiNeural'
    speed:float=Field(default=1,ge=.5,le=2)
    pitch:int=Field(default=0,ge=-100,le=100)
    root:str=Field(default='',max_length=4096)
    gpt:str=Field(default='',max_length=4096)
    sovits:str=Field(default='',max_length=4096)
    reference:str=Field(default='',max_length=4096)
    prompt:str=Field(default='',max_length=2000)
    device:str=Field(default='auto',pattern=r'^(auto|cpu|cuda)$')
    idle_seconds:int=Field(default=180,ge=10,le=3600)
    keep_warm:bool=True
    remote_url:str=Field(default='',max_length=2048)
    custom_id:str=Field(default='',pattern=r'^([a-f0-9]{32})?$')
    speaker:str=Field(default='瑶瑶',max_length=50)

    @model_validator(mode='after')
    def remote(self):
        if self.remote_url:self.remote_url=lan_tts_url(self.remote_url)
        if self.provider=='remote_gpt_sovits' and not self.remote_url:raise ValueError('请填写远端音色地址。')
        return self

    def options(self):
        return dict(name=self.edge_name,speed=self.speed,edge_pitch=self.pitch,speaker=self.speaker,
            tts_enabled=[self.provider],tts_order=[self.provider],gpt_sovits_root=self.root,gpt_sovits_gpt=self.gpt,
            gpt_sovits_sovits=self.sovits,gpt_sovits_reference=self.reference,gpt_sovits_prompt=self.prompt,
            gpt_sovits_device=self.device,gpt_sovits_idle_seconds=self.idle_seconds,
            remote_gpt_sovits_url=self.remote_url,temperature=self.temperature,top_p=self.top_p,top_k=self.top_k,
            breeze=self.breeze.model_dump(),tts_timeout=185 if self.provider=='breeze' else 30 if self.provider=='edge' else 10)


class IdleAnimation(StrictModel):
    animation:str=Field(min_length=1,max_length=200)
    weight:int=Field(default=1,ge=0,le=100,strict=True)


class Role(StrictModel):
    id:str=Field(pattern=r'^(default|[a-f0-9]{32})$')
    persona:Persona=Field(default_factory=Persona)
    wake_words:list[str]=Field(default_factory=list,max_length=8)
    visible:bool=True
    animations:dict[str,str]=Field(default_factory=dict,max_length=len(ROLE_ANIMATION_STATES))
    animation_ids:list[str]=Field(default_factory=list,max_length=512)
    idle_animations:list[IdleAnimation]=Field(default_factory=list,max_length=64)
    voice:Voice=Field(default_factory=Voice)
    audio:bool=False
    animation_scale:float=Field(default=1,ge=.5,le=2,strict=True)
    x:int|None=Field(default=None,ge=-30000,le=30000)
    y:int|None=Field(default=None,ge=-30000,le=30000)

    @model_validator(mode='after')
    def content(self):
        if not 1<=len(self.persona.identity.get('name','').strip())<=80:raise ValueError('名字需为 1–80 字。')
        self.persona.validate_accents()
        if SECRET.search(self.persona.model_dump_json()):raise ValueError('人设不能包含凭据。')
        self.wake_words=list(dict.fromkeys(word.strip() for word in self.wake_words))
        if any(not 1<=len(word)<=20 or SECRET.search(word) for word in self.wake_words):raise ValueError('唤醒词需为 1–20 字。')
        if any(key not in ROLE_ANIMATION_STATES or len(value)>200 for key,value in self.animations.items()):raise ValueError('动画映射无效。')
        if len({item.animation for item in self.idle_animations})!=len(self.idle_animations):raise ValueError('待机动画不能重复。')
        if self.idle_animations and not any(item.weight>0 for item in self.idle_animations):raise ValueError('至少一个待机动画的频率权重需大于 0。')
        return self


class Settings(StrictModel):
    model:str=Field(default='deepseek-flash',min_length=1,max_length=120)
    asr_backend:str=Field(default='funasr',pattern=r'^(funasr|whisper)$')
    asr_root:str=Field(default='',max_length=4096)
    whisper_path:str=Field(default='',max_length=4096)
    asr_hotwords:list[str]=Field(default_factory=list,max_length=64)
    silence_seconds:float=Field(default=.8,ge=.3,le=3)
    threshold:float=Field(default=.015,ge=.003,le=.2)
    continuous_seconds:int=Field(default=60,ge=10,le=300)
    bubble_seconds:int=Field(default=20,ge=0,le=3600)


def keyword(text):return ''.join(c for c in text.casefold() if c.isalnum())


def strip_wake(text,word):
    # Preserve the remaining utterance instead of splitting at normalized offsets.
    pattern=r'[\s，,。.!！?？:：]*'.join(re.escape(c) for c in word)
    return re.sub(pattern,'',text,count=1,flags=re.I).strip(' ，,。!！?？:：')
