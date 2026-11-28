import re
import math
from datetime import datetime,timezone
from ..storage.db import now, uid

TYPES = {'profile','preference','fact','project','episode','social','task_state','skill_state'}
SECRET = re.compile(r'(?i)(密码|密钥|验证码|口令|password|client[ _-]?secret|private[ _-]?key|api[ _-]?key|access[ _-]?token|refresh[ _-]?token|bearer\s|sk-[a-z0-9_-]{10,}|-----BEGIN .*PRIVATE KEY)')


def safe_text(text):
    return '[敏感内容未保存]' if SECRET.search(text) else text


class Memory:
    def __init__(self, db):
        self.db = db

    def _validate(self,type,content,key):
        content=content.strip();key=key.strip() if key else None
        if type not in TYPES or not content or len(content)>3000 or SECRET.search(content) or (key and (len(key)>160 or SECRET.search(key))):
            raise ValueError('记忆类型无效、内容为空或包含敏感信息。')
        return content,key or None

    def write(self, person, type, content, key=None, source='desktop', confidence=.95, importance=.7, expires_at=None, source_ref=None):
        content,key=self._validate(type,content,key)
        if not all(isinstance(v,(int,float)) and math.isfinite(v) and 0<=v<=1 for v in [confidence,importance]):
            raise ValueError('记忆置信度与重要性必须在 0–1 之间。')
        if expires_at:
            try:
                expiry=datetime.fromisoformat(expires_at)
                expires_at=expiry.replace(tzinfo=expiry.tzinfo or timezone.utc).astimezone(timezone.utc).isoformat()
            except (ValueError,TypeError):raise ValueError('记忆过期时间格式无效。') from None
        existing=self.db.rows("SELECT * FROM memory_records WHERE person_id=? AND type=? AND status='active' AND (expires_at IS NULL OR expires_at>?) AND ((? IS NOT NULL AND key=?) OR (? IS NULL AND key IS NULL AND content=?))",(person,type,now(),key,key,key,content))
        for record in existing:
            if record['content']==content:return record['id']
        id=uid()
        with self.db.conn:
            if key:
                self.db.conn.execute("UPDATE memory_records SET status='superseded',updated_at=? WHERE person_id=? AND type=? AND key=? AND status='active'",(now(),person,type,key))
            self.db.conn.execute('INSERT INTO memory_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                (id,person,type,key,content,'{}',confidence,importance,source,source_ref,now(),now(),expires_at,'active',None))
        return id

    def edit(self,person,id,type,content,key=None):
        content,key=self._validate(type,content,key)
        if not self.db.rows("SELECT id FROM memory_records WHERE id=? AND person_id=? AND status='active' AND (expires_at IS NULL OR expires_at>?)",(id,person,now())):return False
        with self.db.conn:
            if key:
                self.db.conn.execute("UPDATE memory_records SET status='superseded',updated_at=? WHERE person_id=? AND type=? AND key=? AND status='active' AND id!=?",(now(),person,type,key,id))
            else:
                self.db.conn.execute("UPDATE memory_records SET status='superseded',updated_at=? WHERE person_id=? AND type=? AND key IS NULL AND content=? AND status='active' AND id!=?",(now(),person,type,content,id))
            self.db.conn.execute("UPDATE memory_records SET content=?,type=?,key=?,updated_at=?,source='desktop',source_ref=NULL WHERE id=?",(content,type,key,now(),id))
        return True

    def list(self, person):
        return self.db.rows("SELECT * FROM memory_records WHERE person_id=? AND status='active' AND (expires_at IS NULL OR expires_at>?) ORDER BY updated_at DESC", (person, now()))

    def retrieve(self, person, query, budget=2800):
        records = self.list(person)
        terms=set(re.findall(r'[a-zA-Z0-9_]+',query.lower()))
        for run in re.findall(r'[\u4e00-\u9fff]+',query):
            for size in [2,3]:terms.update(run[i:i+size] for i in range(len(run)-size+1))
        terms=set(sorted(terms,key=lambda term:(-len(term),term))[:64])
        fts_ids = set()
        if len(query.strip()) >= 3:
            match = ' OR '.join('"' + term.replace('"', '""') + '"' for term in terms if len(term) >= 3)
            if match:
                fts_ids = {r['id'] for r in self.db.rows("SELECT m.id FROM memory_fts JOIN memory_records m ON m.id=memory_fts.id WHERE memory_fts MATCH ? AND m.person_id=? AND m.status='active' AND (m.expires_at IS NULL OR m.expires_at>?) LIMIT 50", (match,person,now()))}
        def score(r):
            searchable=((r.get('key') or '')+' '+r['content']).lower()
            relevance=sum(t in searchable for t in terms)
            exact=8 if r.get('key') and query.strip().casefold()==r['key'].casefold() else 0
            return exact + relevance * 3 + (4 if r['id'] in fts_ids else 0) + r['importance'] + r['confidence'] + (.5 if r['type'] in {'profile','preference','project','task_state'} else 0)
        output, used = [], 0
        for r in sorted(records, key=score, reverse=True):
            if used + len(r['content']) > budget:
                continue
            output.append(r)
            used += len(r['content'])
            if len(output) == 12:
                break
        return output

    def extract(self, person, text, source, source_ref=None):
        if SECRET.search(text) or not self.db.get('auto_memory', True):return []
        text=text.strip()
        # shortcut: conservative explicit rules; complex claims and semantic conflict resolution need a reviewed extractor.
        match=re.match(r'^(?:请)?记住[：:，, ]*(.{2,1000})$',text,re.S)
        allowed=self.db.get('auto_memory_types',list(TYPES))
        if match and 'fact' in allowed:
            return [self.write(person,'fact',match[1].strip(),source=source,source_ref=source_ref)]
        match=re.match(r'^我(?:现在)?(?:(?:更|最)|不(?:再)?)?喜欢(.{1,120})$',text)
        if match and 'preference' in allowed:
            target=match[1].strip().rstrip('。！!?！？')
            return [self.write(person,'preference',match[0],key='preference:'+target[:12],source=source,source_ref=source_ref,confidence=.85)]
        return []
