import asyncio
import logging
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import time
from uuid import uuid4

from services.agent.animations import AnimationLibrary
from services.agent.memory.service import Memory, SECRET
from services.agent.providers.base import ProviderError, credential_get
from services.agent.providers.deepseek import DeepSeekProvider
from services.agent.storage.db import Database, uid, now
from services.agent.voice.asr import ASRManager
from services.agent.voice.tts import WindowsTTS

from .adapters import EdgeTTS
from .breeze_tts import BreezeTTS
from .bundles import PortableVoices, available_loopback_port, clear_active_bundles, installed_bundles
from .dialogue import Dialogue
from .models import Role, Settings, Voice, keyword, match_wake
from .voice_jobs import VoiceJobs


LOG = logging.getLogger(__name__)
WAKE_REPLY_SECONDS = 10
DSH_DEFAULTS = {
    'idle':'idle/待机呼吸休闲', 'listening':'turn/东张西望', 'thinking':'random/工作状态-思考冒泡',
    'speaking':'random/碎碎念-对屏碎碎念', 'happy':'click/点击回应-开心跃动', 'picked':'drag/被鼠标拖拽悬空反馈',
}


class Provider(DeepSeekProvider):
    def key(self):
        return credential_get('deepseek.api_key') or os.environ.get('DEEPSEEK_API_KEY') or ''


class Runtime(Dialogue):
    def __init__(self, root, data):
        self.root, self.data = root, data
        self.db = Database(data/'desktop.db')
        self.animations = AnimationLibrary(root, data, self.db)
        self.memory = Memory(self.db)
        self.memory_recall = None
        self.provider = Provider(self.db)
        self.portable = PortableVoices(data)
        self.voice_jobs = VoiceJobs(self)
        self.voice_import_workspace = None
        self.asr_store = data / 'asr'
        self.asr = ASRManager(self.db, root, lambda:installed_bundles(self.asr_store).get('funasr'))
        self.clients = set()
        self.console_clients = 0
        self.paused = False
        self.run_id = None
        self.task = None
        self.playback = None
        self.frames = {}
        self.asr_history = []
        self.notices = []
        self.active_role = None
        self.single_turn = False
        self.active_until = 0
        self.listen_expiry = None
        self.recognizing = 0
        self.proactive_due = {}
        self.proactive_idle_since = time.monotonic()
        self.proactive_quiet_until = 0
        if not self.db.get('roles'):
            self.db.set('roles', [Role(id='default', wake_words=['小肥鱼','小鱼']).model_dump()])
        self.install_default_animations()
        self.apply_settings(self.settings())

    def install_default_animations(self):
        if self.db.get('dsh_default_animations'):
            return
        clips=self.animations.dsh_clips()
        identifiers={item['id'] for item in clips}
        if not set(DSH_DEFAULTS.values())<=identifiers:
            return
        roles=self.roles()
        main=next(item for item in roles if item.id=='default')
        main.animation_ids=list(dict.fromkeys([*main.animation_ids,*(item['id'] for item in clips)]))
        main.animations={**DSH_DEFAULTS,**main.animations}
        self.db.set('roles',[item.model_dump() for item in roles])
        self.db.set('dsh_default_animations',True)

    def settings(self):
        stored=self.db.get('settings', {})
        for legacy in ('demo','asr_backend','asr_root','whisper_path'):
            stored.pop(legacy,None)
        return Settings.model_validate(stored)

    def apply_settings(self, settings):
        self.db.set('settings', settings.model_dump())
        self.db.set('deepseek_model', settings.model)
        self.db.set('voice_config', {'local_asr_port':17434,'asr_hotwords':settings.asr_hotwords,
            'wake_words':[word for role in self.roles() for word in role.wake_words]})

    async def configure(self, settings):
        self.apply_settings(settings)
        await self.emit('state', self.snapshot())

    async def reset_settings(self):
        async with self.voice_jobs.change_packages():
            await self.stop()
            await self.end_listening()
            async with self.portable.lock:
                await self.portable.stop()
                await asyncio.to_thread(self.asr.close)
                clear_active_bundles(*dict.fromkeys((self.data/'asr', self.portable.data,
                                                    self.asr_store, self.portable.bundle_store)))
                roles = self.roles()
                for role in roles:
                    role.voice = Voice()
                self.set_roles(roles)
                self.apply_settings(Settings())
                self.voice_jobs.current = None
        await self.emit('state', self.snapshot())

    async def set_voice_import_test(self, enabled):
        async with self.voice_jobs.change_packages():
            previous = self.voice_import_workspace
            if enabled == (previous is not None):
                return self.voice_jobs.status()
            await self.stop()
            await self.end_listening()
            async with self.portable.lock:
                await self.portable.stop()
                await asyncio.to_thread(self.asr.close)
                if enabled:
                    port = available_loopback_port()
                    self.voice_import_workspace = TemporaryDirectory(prefix='voice-import-test-', dir=self.data,
                                                                     ignore_cleanup_errors=True)
                    store = Path(self.voice_import_workspace.name)
                    self.asr_store, self.portable.bundle_store = store/'asr', store/'tts'
                    self.asr.test_config = {'local_asr_port': port, 'local_asr_state': store/'asr-state'}
                    self.asr.local.allow_project_installation = False
                else:
                    self.voice_import_workspace = None
                    self.asr_store, self.portable.bundle_store = self.data/'asr', self.portable.data
                    self.asr.test_config = {}
                    self.asr.local.allow_project_installation = True
                self.voice_jobs.current = None
            if previous is not None:
                await asyncio.to_thread(previous.cleanup)
        await self.emit('state', self.snapshot())
        return self.voice_jobs.status()

    def roles(self):
        return [Role.model_validate(role) for role in self.db.get('roles', [])]

    def role(self, identifier):
        result = next((role for role in self.roles() if role.id==identifier), None)
        if result is None:
            raise ValueError('角色不存在。')
        return result

    def set_roles(self, values):
        self.db.set('roles',[role.model_dump() for role in values])
        self.apply_settings(self.settings())

    def role_animations(self, identifier):
        role = self.role(identifier)
        value = self.animations.snapshot()
        value['manifest']['clips'] = [clip for clip in value['manifest']['clips'] if clip['id'] in role.animation_ids and not clip.get('deleted')]
        return value

    async def save_role(self, role):
        values = self.roles()
        current = next((item for item in values if item.id==role.id),None)
        if not current and len(values)>=8:
            raise ValueError('桌面最多同时配置 8 个角色。')
        other_words = {keyword(word) for item in values if item.id!=role.id for word in item.wake_words}
        words = [keyword(word) for word in role.wake_words]
        if any(not word or word in other_words for word in words) or len(set(words))!=len(words):
            raise ValueError('各角色的唤醒词需要唯一且包含文字。')
        allowed = set(current.animation_ids if current else [])
        if set(role.animation_ids)!=allowed:
            raise ValueError('请在动画资源页导入或删除素材。')
        enabled = {clip['id'] for clip in self.animations.snapshot()['manifest']['clips'] if clip['enabled']}
        bindings = set(role.animations.values()) | {item.animation for item in role.idle_animations}
        if not bindings <= allowed & enabled:
            raise ValueError('角色只能使用自己已启用的动画。')
        if role.voice.custom_id and role.voice.custom_id not in {value['id'] for value in self.portable.custom_voices()}:
            raise ValueError('自定义音色不可用。')
        await self.stop()
        self.set_roles([role if item.id==role.id else item for item in values] if current else [*values,role])
        if not role.visible and self.active_role==role.id:
            await self.end_listening()
        await self.emit('state',self.snapshot())
        return role

    async def delete_role(self, identifier):
        if identifier=='default':
            raise ValueError('主角色小肥鱼需要保留。')
        self.role(identifier)
        await self.stop()
        self.set_roles([role for role in self.roles() if role.id!=identifier])
        if self.active_role==identifier:
            await self.end_listening()
        await self.emit('state',self.snapshot())

    async def import_animation(self, identifier, raw, name, label='', category='ungrouped'):
        self.role(identifier)
        if category not in self.animations.snapshot()['config']['categories']:
            raise ValueError('目标分类不存在。')
        clip = await asyncio.to_thread(self.animations.import_clip, raw, name, label, category)
        values = self.roles()
        role = next((value for value in values if value.id==identifier),None)
        if role is None:
            self.animations.uploads.joinpath(Path(clip['file']).name).unlink(missing_ok=True)
            raise ValueError('角色已删除。')
        self.animations.register_import(clip)
        role.animation_ids.append(clip['id'])
        if not role.animations.get('idle'):
            role.animations['idle'] = clip['id']
        self.set_roles(values)
        await self.emit('animations', {'role_id':identifier})
        await self.emit('state', self.snapshot())
        return clip

    def playable_animations(self):
        library = self.animations.snapshot()
        clips = {clip['id']:clip for clip in library['manifest']['clips'] if clip['enabled'] and not clip.get('deleted')}
        return {'categories':library['config']['categories'], 'roles':[
            {'id':role.id,'name':role.persona.identity['name'],
             'clips':[{key:clips[identifier][key] for key in ('id','label','category')}
                      for identifier in role.animation_ids if identifier in clips]}
            for role in self.roles() if role.visible]}

    async def play_animation(self, identifier, clip_id):
        if self.paused or not self.role(identifier).visible:
            raise ValueError('请先显示该角色并解除暂停。')
        clip = next((clip for clip in self.role_animations(identifier)['manifest']['clips']
                     if clip['id']==clip_id and clip['enabled']),None)
        if clip is None:
            raise ValueError('动画未启用或不属于该角色。')
        await self.emit('animation.play',{'role_id':identifier,'play_id':uid(), 'clip':clip})

    async def change_animation(self, identifier, clip_id, changes=None):
        role = self.role(identifier)
        if clip_id not in role.animation_ids:
            raise ValueError('该动画不属于当前角色。')
        if changes is None:
            role.animation_ids.remove(clip_id)
            self.animations.update_clip(clip_id, {'enabled':False,'deleted':True})
        else:
            self.animations.update_clip(clip_id, changes)
        if changes is None or changes.get('enabled') is False:
            role.animations={phase:value for phase,value in role.animations.items() if value!=clip_id}
            role.idle_animations=[item for item in role.idle_animations if item.animation!=clip_id]
            self.set_roles([role if item.id==identifier else item for item in self.roles()])
        await self.emit('animations', {'role_id':identifier})
        await self.emit('state',self.snapshot())

    def snapshot(self, role_id=None):
        common = {'roles':[item.model_dump() for item in self.roles()], 'paused':self.paused,
                  'frames':self.frames, 'run_id':self.run_id, 'active_role':self.active_role,
                  'single_turn':self.single_turn}
        if role_id:
            role = self.role(role_id)
            return {'roles':[{'id':role.id,'name':role.persona.identity['name'],'visible':role.visible,
                              'animations':role.animations,'idle_animations':[item.model_dump() for item in role.idle_animations],
                              'animation_scale':role.animation_scale,'audio':role.audio}],
                    'paused':self.paused,'frames':{role_id:self.frames.get(role_id)},'run_id':self.run_id,
                    'active_role':role_id if self.active_role==role_id else None,
                    'single_turn':self.active_role==role_id and self.single_turn,
                    'appearance':self.settings().appearance.model_dump()}
        return {**common,'settings':self.settings().model_dump(),'asr_installed':self.asr.installed(),'asr_history':self.asr_history,
                'notices':self.notices,'key_configured':bool(self.provider.key()),'auto_memory':self.db.get('auto_memory',True)}

    async def emit(self, kind, payload):
        for queue in tuple(self.clients):
            if queue.full():
                queue.get_nowait()
            queue.put_nowait((kind,payload))

    async def notice(self, message):
        event={'text':message,'time':now()}
        self.notices=[event,*self.notices[:19]]
        await self.emit('notice',event)

    async def frame(self, role_id, phase, text=''):
        content = {'role_id':role_id,'phase':phase,'text':text,'run_id':self.run_id}
        self.frames={**self.frames,role_id:content}
        await self.emit('frame',content)

    async def speech(self, role, text, override=None, edge_name=None):
        voice = role.voice
        provider = override or voice.provider
        if provider=='windows':
            return await WindowsTTS().synthesize(text,voice.options())
        if provider=='edge':
            options=voice.options()
            if edge_name:
                options['name']=edge_name
            return await EdgeTTS().synthesize(text,options)
        if self.voice_jobs.running and self.voice_jobs.current.get('kind')=='train':
            raise ValueError('训练正在使用本机语音引擎，请稍后试听。')
        async with self.portable.lock:
            if provider=='breeze' and 'breeze' not in self.portable.installed():
                if self.voice_import_workspace is not None:
                    raise ValueError('请先导入 Breeze TTS 2 离线 ZIP。')
                service = BreezeTTS(self.portable.client)
                return await service.synthesize(text,await service.cache_options(voice.options()))
            if provider not in {'breeze','gpt_sovits'}:
                raise ValueError('所选语音引擎无效。')
            sampling = {key:getattr(voice,key) for key in ('temperature','top_p','top_k')}
            return await self.portable.synthesis('sovits' if provider=='gpt_sovits' else 'breeze', text,
                voice.custom_id or None, sampling, speed=voice.speed, instruction=voice.breeze.instruction)

    async def speak(self, identifier, text):
        role = self.role(identifier)
        audio = None
        if role.voice.enabled:
            try:
                audio = await self.speech(role,text[:800])
            except Exception as error:
                await self.notice(str(error) if isinstance(error,ValueError) else '语音合成失败，请检查音色和运行环境。')
        await self.frame(identifier,'speaking',text)
        if audio and audio.audio:
            identifier_audio=uuid4().hex
            ack=asyncio.Event()
            self.playback=(identifier_audio,self.run_id,audio,ack)
            await self.emit('audio',{'id':identifier_audio,'role_id':identifier,'run_id':self.run_id})
            try:
                ms=audio.metadata().get('duration_ms',120_000)
                await asyncio.wait_for(ack.wait(), min(180, ms/1000+8))
            except TimeoutError:
                await self.notice('语音播放未返回完成状态。')
            finally:
                self.playback=None
            await asyncio.sleep(1)
        else:
            await asyncio.sleep(self.settings().bubble_seconds)
        await self.frame(identifier,'idle')

    async def stop(self):
        task=self.task
        if task and not task.done():
            task.cancel()
            await asyncio.gather(task,return_exceptions=True)

    async def start(self, operation, *, proactive=False):
        if self.paused:
            raise ValueError('桌宠当前处于暂停状态。')
        if self.voice_jobs.changing_packages:
            raise ValueError('语音配置正在更新，请稍后再试。')
        await self.stop()
        run=uid()
        self.run_id=run
        await self.emit('run', {'id':run})

        async def execute():
            try:
                await operation()
            except asyncio.CancelledError:
                raise
            except Exception as error:
                if not isinstance(error, (ValueError, ProviderError)):
                    LOG.exception('Dialogue failed')
                await self.notice(str(error) if isinstance(error,(ValueError,ProviderError)) else '对话失败，请检查模型和服务状态。')
            finally:
                ended=time.monotonic()
                if proactive:
                    self.proactive_quiet_until=ended+30
                else:
                    self.proactive_idle_since=ended
                self.run_id=None
                self.playback=None
                self.frames={}
                await self.emit('run',{'id':None})
                if self.active_role and not self.paused:
                    self.refresh_listening()
                    await self.frame(self.active_role,'listening')
        self.task=asyncio.create_task(execute())
        return {'run_id':run}

    async def proactive_loop(self):
        while True:
            await asyncio.sleep(2)
            await self.tick_proactive()

    async def tick_proactive(self):
        instant=time.monotonic()
        schedule={role.id:role.proactive_minutes*60 for role in self.roles() if role.visible and role.proactive_enabled}
        previous=self.proactive_due
        self.proactive_due={identifier:previous[identifier] if identifier in previous and previous[identifier][0]==seconds
                            else (seconds,instant+seconds) for identifier,seconds in schedule.items()}
        if (not schedule or not self.console_clients or self.paused or self.run_id or self.active_role
                or self.recognizing or self.voice_jobs.running or self.voice_jobs.changing_packages or instant<self.proactive_quiet_until):
            return
        ready=[(due,identifier) for identifier,(seconds,due) in self.proactive_due.items()
               if instant>=max(due,self.proactive_idle_since+seconds)]
        if not ready or not self.provider.key():
            return
        _,identifier=min(ready)
        self.proactive_due[identifier]=(schedule[identifier],instant+schedule[identifier])

        async def operation():
            await self.frame(identifier,'thinking')
            text=await self.generate(identifier,'请作为桌面伙伴主动跟用户打个招呼，或自然开启一个轻松的话题。'
                                     '只说一两句，避免重复之前的开场。',proactive=True)
            self.append(identifier,'assistant',text)
            await self.emit('message',{'role_id':identifier,'text':text})
            await self.speak(identifier,text)
        await self.start(operation,proactive=True)

    async def chat(self, identifier, text):
        self.role(identifier)
        if SECRET.search(text):
            raise ValueError('消息可能包含凭据。请在设置中填写 API Key。')

        async def operation():
            source = self.append(identifier,'user',text)
            await self.frame(identifier,'thinking')
            recalled=[]
            answer = await self.generate(identifier,text,recalled_ids=recalled)
            self.append(identifier,'assistant',answer)
            if identifier=='default':
                self.memory.extract('primary',text,'desktop',source_ref=source)
                self.memory_recall={'ids':recalled,'time':now(),'run_id':self.run_id}
                await self.emit('memory.updated',{'role_id':identifier})
            await self.emit('message',{'role_id':identifier,'text':answer})
            await self.speak(identifier,answer)
        return await self.start(operation)

    def refresh_listening(self):
        if self.listen_expiry:
            self.listen_expiry.cancel()
        seconds=WAKE_REPLY_SECONDS if self.single_turn else self.settings().continuous_seconds
        self.active_until=time.monotonic()+seconds

        def expire():
            if self.run_id:
                self.refresh_listening()
            else:
                asyncio.create_task(self.end_listening())

        self.listen_expiry=asyncio.get_running_loop().call_later(seconds,expire)

    async def end_listening(self):
        if self.listen_expiry:
            self.listen_expiry.cancel()
            self.listen_expiry=None
        old,self.active_role=self.active_role,None
        self.single_turn=False
        if old and self.frames.get(old,{}).get('phase')=='listening':
            await self.frame(old,'idle')
        if old:
            self.proactive_idle_since=time.monotonic()
            await self.emit('asr.conversation',{'role_id':None,'single_turn':False})

    async def begin_listening(self, identifier, *, single_turn=False):
        if self.paused or not self.role(identifier).visible:
            raise ValueError('请先显示角色并解除暂停。')
        if self.active_role!=identifier:
            await self.end_listening()
        if self.active_role!=identifier or self.single_turn!=single_turn:
            self.active_role=identifier
            self.single_turn=single_turn
            await self.emit('asr.conversation',{'role_id':identifier,'single_turn':single_turn})
        self.refresh_listening()
        if not self.run_id:
            await self.frame(identifier,'listening')

    async def recognize(self,samples):
        if self.paused or self.run_id or self.voice_jobs.running or self.voice_jobs.changing_packages:
            return {'text':''}
        self.recognizing+=1
        try:
            result=await asyncio.to_thread(self.asr.transcribe_microphone,samples)
        except ValueError:
            if self.voice_jobs.changing_packages:
                return {'text':''}
            raise
        finally:
            self.recognizing-=1
        text=result['text'].strip()
        if not text or self.run_id or self.paused or self.voice_jobs.changing_packages:
            return {'text':''}
        if SECRET.search(text):
            return {'text':''}
        self.asr_history=[{'id':uid(),'text':text,'time':now()},*self.asr_history[:9]]
        await self.emit('asr', self.asr_history)
        matches=[]
        for role in self.roles():
            if role.visible:
                for word in role.wake_words:
                    match=match_wake(text,word)
                    if match is not None:
                        exact,remainder=match
                        matches.append((exact,len(keyword(word)),role.id,remainder))
        if matches:
            _,_,identifier,text=max(matches)
            continuous=self.active_role==identifier and not self.single_turn and time.monotonic()<=self.active_until
            await self.begin_listening(identifier,single_turn=not continuous)
        elif time.monotonic()>self.active_until:
            await self.end_listening()
        if self.active_role:
            identifier=self.active_role
            if text:
                if self.single_turn:
                    await self.end_listening()
                else:
                    self.refresh_listening()
                await self.chat(identifier,text)
        return {'text':text,'listening':bool(self.active_role)}

    async def set_paused(self, value):
        if self.paused!=value:
            self.proactive_idle_since=time.monotonic()
        self.paused=value
        if value:
            await self.stop()
            await self.end_listening()
            await asyncio.to_thread(self.asr.close)
        await self.emit('state',self.snapshot())

    async def close(self):
        await self.stop()
        await self.end_listening()
        await self.voice_jobs.cancel()
        if self.voice_jobs.task:
            await asyncio.gather(self.voice_jobs.task,return_exceptions=True)
        await self.portable.close()
        await asyncio.to_thread(self.asr.close)
        if self.voice_import_workspace is not None:
            await asyncio.to_thread(self.voice_import_workspace.cleanup)
        self.db.close()
