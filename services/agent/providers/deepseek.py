import asyncio
import json
import re
import httpx
from .base import AgentResponse, ProviderError, credential_get
from ..storage.db import now


def map_error(status):
    return {401:('auth_failed','请检查 DeepSeek API Key。'),402:('quota_exhausted','DeepSeek 余额不足，请充值或手动切换模型。'),429:('rate_limited','请求频繁，请稍后再试。'),404:('model_unavailable','当前模型不可用，请在设置中选择可用模型。')}.get(status,('unavailable','模型服务暂时不可用，请稍后重试。'))


class DeepSeekProvider:
    id = 'deepseek'
    def __init__(self,db):
        self.db = db
        self.last_request = None
    def key(self):
        key = credential_get('deepseek.api_key')
        if not key:
            raise ProviderError('auth_failed','请先在模型页保存 DeepSeek API Key。')
        return key
    def capabilities(self):
        return {'stream':True,'tools':True,'vision':self.db.get('deepseek_model','deepseek-chat')=='deepseek-flash'}

    async def balance(self):
        key=self.key()
        if not key:
            raise ProviderError('auth_failed','请先保存 DeepSeek API Key。')
        try:
            async with httpx.AsyncClient(timeout=12,trust_env=False) as client:
                response=await client.get('https://api.deepseek.com/user/balance',headers={'Authorization':'Bearer '+key})
            if response.status_code!=200:
                code,message=map_error(response.status_code)
                raise ProviderError(code,message)
            data=response.json()
            available=data['is_available']
            rows=data['balance_infos']
            if type(available) is not bool or not isinstance(rows,list):
                raise ValueError
            balances=[]
            for row in rows:
                currency,amount=row['currency'],row['total_balance']
                if currency not in ('CNY','USD') or not isinstance(amount,str) or not re.fullmatch(r'-?\d{1,16}(?:\.\d{1,8})?',amount):
                    raise ValueError
                balances.append({'currency':currency,'total_balance':amount})
            return {'is_available':available,'balance_infos':balances}
        except httpx.HTTPError:
            raise ProviderError('network_error','无法连接 DeepSeek 查询余额，请稍后再试。') from None
        except (ValueError,KeyError,TypeError):
            raise ProviderError('invalid_response','DeepSeek 返回的余额格式异常。') from None


    async def chat(self,messages,tools=None,*,thinking=None):
        async for item in self.stream(messages,tools,thinking=thinking):
            if item['type']=='result':
                return item['response']
    async def stream(self,messages,tools=None,*,thinking=None):
        has_images=any(isinstance(m.get('content'),list) and any(isinstance(part,dict) and part.get('type')=='image_url' for part in m['content']) for m in messages)
        if has_images and not self.capabilities()['vision']:raise ProviderError('image_unsupported','当前 DeepSeek 模型不支持图片，请选择 deepseek-flash；不会自动切换模型。')
        names = {t['name'].replace('.','__'):t['name'] for t in tools or []}
        payload = {'model':self.db.get('deepseek_model','deepseek-chat'),'messages':messages,'stream':True}
        if thinking is not None:payload['thinking']={'type':'enabled' if thinking else 'disabled'}
        if tools:
            payload['tools'] = [{'type':'function','function':{'name':t['name'].replace('.','__'),'description':t['description'],'parameters':t['input_schema']}} for t in tools]
        audit={'endpoint':'https://api.deepseek.com/chat/completions','requested_model':payload['model'],'returned_model':None,'request_id':None,'started_at':now(),'state':'requesting'}
        self.last_request=audit
        calls, text = {}, ''
        try:
            for attempt in range(3):
                try:
                    async with httpx.AsyncClient(timeout=httpx.Timeout(90,connect=15),trust_env=False) as client:
                        async with client.stream('POST','https://api.deepseek.com/chat/completions',json=payload,headers={'Authorization':'Bearer '+self.key()}) as r:
                            if r.status_code==429 and attempt<2:
                                await asyncio.sleep(2**attempt)
                                continue
                            if r.status_code!=200:
                                if r.status_code==400 and has_images:raise ProviderError('image_rejected','DeepSeek 未接受这次图片输入，请检查模型是否为 deepseek-flash，或缩小图片后重试。')
                                raise ProviderError(*map_error(r.status_code))
                            async for line in r.aiter_lines():
                                if not line.startswith('data:'):
                                    continue
                                raw = line[5:].strip()
                                if raw=='[DONE]':
                                    break
                                chunk=json.loads(raw)
                                if chunk.get('model'):audit['returned_model']=str(chunk['model'])[:200]
                                if chunk.get('id'):audit['request_id']=str(chunk['id'])[:200]
                                delta = chunk.get('choices',[{}])[0].get('delta',{})
                                if delta.get('content'):
                                    text += delta['content']
                                    yield {'type':'delta','text':delta['content']}
                                for call in delta.get('tool_calls',[]):
                                    entry = calls.setdefault(call['index'],{'id':'','name':'','arguments':''})
                                    entry['id'] += call.get('id','')
                                    entry['name'] += call.get('function',{}).get('name','')
                                    entry['arguments'] += call.get('function',{}).get('arguments','')
                    break
                except httpx.HTTPError:
                    if text or calls or attempt==2:
                        raise ProviderError('network_error','模型连接中断，请重试。') from None
                    await asyncio.sleep(2**attempt)
            audit['state']='completed'
            yield {'type':'result','response':AgentResponse(text,[{**c,'name':names.get(c['name'],c['name'])} for c in calls.values()])}
        except asyncio.CancelledError:
            audit['state']='cancelled'
            raise
        except FileNotFoundError:
            audit['state']='failed'
            raise ProviderError('tls_files_missing','本机 HTTPS 证书或运行文件缺失，请重启桌宠；若反复出现，请检查临时文件清理设置。') from None
        except Exception:
            audit['state']='failed'
            raise
        finally:audit['finished_at']=now()
