import re
from datetime import datetime
from pydantic import BaseModel, Field, ConfigDict,field_validator


class Trait(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    strength: float = Field(default=.6, ge=0, le=1)
    triggers: list[str] = Field(default_factory=list, max_length=8)
    behavior: str = Field(default='', max_length=200)
    avoid: list[str] = Field(default_factory=list, max_length=8)


class Personality(BaseModel):
    base: Trait = Field(default_factory=lambda: Trait(name='活泼自然'))
    accents: list[Trait] = Field(default_factory=list, max_length=2)


class Persona(BaseModel):
    model_config = ConfigDict(extra='forbid')
    schema_version: int = Field(default=1, ge=1, le=1)
    identity: dict[str, str] = Field(default_factory=lambda: {'name': '小肥鱼', 'self_reference': '我', 'role': '和你一起生活的桌宠'})
    personality: Personality = Field(default_factory=Personality)
    relationship: dict[str, str] = Field(default_factory=lambda: {'relation': '搭档', 'address': '你'})
    style: dict[str, str] = Field(default_factory=lambda: {'length': '简短', 'emoji': '少量', 'punctuation': '自然', 'teasing': '轻微'})
    voice: dict[str, str] = Field(default_factory=lambda: {'provider': 'edge', 'name': 'zh-CN-XiaoyiNeural', 'rate': '+0%'})
    behavior: dict[str, str] = Field(default_factory=lambda: {'proactivity': '只响应', 'animation': '普通'})

    @field_validator('identity')
    @classmethod
    def validate_birthday(cls,value):
        birthday=value.get('birthday','')
        if birthday:
            if not re.fullmatch(r'(?:\d{4}-)?\d{2}-\d{2}',birthday):raise ValueError('生日请使用 YYYY-MM-DD，例如 2024-05-20；旧记录可保留 MM-DD。')
            try:datetime.strptime(birthday if len(birthday)==10 else '2000-'+birthday,'%Y-%m-%d')
            except ValueError:raise ValueError('请输入有效的公历生日。') from None
        return value

    def validate_accents(self):
        if any(not t.triggers or not t.behavior or not t.avoid for t in self.personality.accents):
            raise ValueError('性格点缀必须填写触发条件、表现与禁忌场景。')


def get_persona(db):
    rows = db.rows('SELECT profile FROM persona_profiles WHERE id=?', ('default',))
    return Persona.model_validate_json(rows[0]['profile']) if rows else Persona()


def spoken_text(text):
    text = re.sub(r'```[\s\S]*?```', '这里有一段代码，请在聊天窗口查看。', text)
    text = re.sub(r'!\[[^\]]*\]\([^)]*\)', '', text)
    text = re.sub(r'\[([^\]]+)\]\([^)]*\)', r'\1', text)
    text = re.sub(r'https?://\S+', '', text)
    return re.sub(r'[#*_`>]', '', text).strip()


def render_response(text, channel, group=False):
    return {'text': text, 'spoken': spoken_text(text),
            'bubbles': [p.strip() for p in text.split('\n\n') if p.strip()][:3 if group else 12]}
