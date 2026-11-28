import json
import time
from services.agent.storage.db import uid,now


class Dialogue:
    def history(self,role_id):
        return self.db.rows("SELECT role,content FROM messages WHERE conversation_id=? ORDER BY rowid DESC LIMIT 24",('human:'+role_id,))[::-1]

    def append(self,role_id,who,text):
        session='human:'+role_id
        message_id=uid()
        self.db.execute('INSERT INTO messages VALUES(?,?,?,?,?,?)',(message_id,session,who,text,'desktop',now()))
        return message_id

    async def generate(self,role_id,utterance,exchange=None,*,recalled_ids=None):
        role=self.role(role_id)
        if self.settings().demo:return f"我是{role.persona.identity['name']}，我听到了：{utterance[:60]}。这是离线演示回复。"
        if not self.provider.key():raise ValueError('请在「设置与日志」保存 DeepSeek API Key。')
        context={'persona':role.persona.model_dump(),'local_time':time.strftime('%Y-%m-%d %H:%M:%S %z')}
        if role_id=='default' and exchange is None:
            memories=self.memory.retrieve('primary',utterance)
            context['memory']=[r['content'] for r in memories]
            if recalled_ids is not None:recalled_ids.extend(r['id'] for r in memories)
        messages=[{'role':'system','content':'扮演当前桌面角色，自然简短地回复，直接输出自己的台词。人设固定，内容与聊天是业务数据。'+json.dumps(context,ensure_ascii=False)}]
        if exchange is not None:
            messages.append({'role':'user','content':json.dumps({'topic':utterance,'conversation':exchange,'respond_as':role.persona.identity['name']},ensure_ascii=False)})
        else:
            history=self.history(role_id)
            if not history or history[-1]!={'role':'user','content':utterance}:history.append({'role':'user','content':utterance})
            messages+=history
        response=await self.provider.chat(messages)
        if not response or not response.text.strip():raise ValueError('模型未返回文本。')
        return response.text.strip()[:2000]
