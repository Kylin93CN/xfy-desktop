import asyncio
from contextlib import asynccontextmanager
import os
import logging
from pathlib import Path
import platform
import secrets
import struct
import sys
from typing import Literal

from fastapi import FastAPI, File, Form, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
import numpy as np
from pydantic import Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from services.agent.animations import DSH_DOWNLOAD_URL, MAX_DSH_PACK, MAX_UPLOAD
from services.agent.providers.base import ProviderError, credential_get, credential_set
from services.agent.memory.service import TYPES
from services.agent.voice.tts import WindowsTTS
from services.diagnostics import DiagnosticFailure, remember_reason
from .backups import ChatBackup, MemoryBackup, export_chat, export_memory, import_chat, import_memory, read_backup
from .memory_graph import memory_graph
from .models import EdgeVoiceName, Role, Settings, StrictModel, VoiceEngine
from .persona_skill import optimize_persona
from .runtime import Runtime
from . import support
from .voice_jobs import MAX_RECORDING
from .voice_preflight import voice_preflight


ROOT = Path(__file__).resolve().parents[2]
LOG = logging.getLogger(__name__)
MAX_AVATAR_BYTES = 192 * 192 * 4 + 4096


def installed_webview2_version():
    if os.name!='nt':
        return None
    import winreg

    path=r'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    for hive, flags in ((winreg.HKEY_CURRENT_USER,0),(winreg.HKEY_LOCAL_MACHINE,winreg.KEY_WOW64_32KEY)):
        try:
            with winreg.OpenKey(hive,path,0,winreg.KEY_READ|flags) as key:
                version, kind=winreg.QueryValueEx(key,'pv')
            if kind==winreg.REG_SZ and version not in ('','0.0.0.0'):
                return version
        except OSError:
            continue
    return None


class Text(StrictModel):
    role_id: str = 'default'
    text: str = Field(min_length=1,max_length=800)


class Duet(StrictModel):
    roles: tuple[str,str]
    topic: str = Field(min_length=1,max_length=800)
    rounds: int = Field(default=3,ge=1,le=8)


class VoicePreview(Text):
    engine: VoiceEngine | None = None
    edge_name: EdgeVoiceName | None = None
    custom_id: str | None = Field(default=None, pattern=r'^([a-f0-9]{32})?$')


class Ack(StrictModel):
    id: str
    run_id: str
    failed: bool = False


class LocalPath(StrictModel):
    path: str = Field(min_length=1,max_length=4096)


class VoiceZip(LocalPath):
    engine: Literal['breeze', 'sovits', 'funasr'] | None = None


class MicrophoneIssue(StrictModel):
    code: Literal['MIC_DENIED', 'MIC_MISSING', 'MIC_BUSY', 'MIC_CAPTURE']


class LocalClip(LocalPath):
    role_id: str = 'default'
    category: str = Field(default='ungrouped',max_length=100)


class AnimationTarget(StrictModel):
    role_id: str
    clip_id: str = Field(min_length=1,max_length=200)


class AnimationInput(AnimationTarget):
    label: str = Field(min_length=1,max_length=100)
    category: str = Field(default='ungrouped',max_length=100)
    enabled: bool = True


class AnimationCategory(StrictModel):
    label: str = Field(min_length=1,max_length=50)


class MemoryEdit(StrictModel):
    type: str = 'fact'
    text: str = Field(min_length=1,max_length=1000)


class Enabled(StrictModel):
    enabled: bool


class CachedBundle(StrictModel):
    sha256: str = Field(pattern=r'^[a-f0-9]{64}$')


class Power(StrictModel):
    locked: bool


class ApiKey(StrictModel):
    key: str = Field(max_length=4096)


class RoleName(StrictModel):
    name: str = Field(min_length=1,max_length=80)


class PersonaBrief(RoleName):
    brief: str = Field(min_length=1,max_length=1200)


def create_app(root=ROOT, data=None):
    root = Path(root).resolve()
    data = Path(data or root/'data').resolve()
    runtime = Runtime(root,data)
    token = secrets.token_urlsafe(32)
    cookie = 'xfy_desktop_session'

    @asynccontextmanager
    async def lifespan(app):
        app.state.loop=asyncio.get_running_loop()
        proactive=asyncio.create_task(runtime.proactive_loop())
        voice_startup=asyncio.create_task(runtime.start_configured_voice())
        try:
            yield
        finally:
            proactive.cancel()
            voice_startup.cancel()
            await asyncio.gather(proactive,voice_startup,return_exceptions=True)
            await runtime.close()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.runtime=runtime
    app.add_middleware(TrustedHostMiddleware,allowed_hosts=['127.0.0.1','localhost','testserver'])

    def valid_origin(headers):
        origin=headers.get('origin')
        return headers.get('sec-fetch-site')!='cross-site' and (not origin or origin==f"http://{headers.get('host')}")

    def authorized(headers,cookies):
        return valid_origin(headers) and secrets.compare_digest(cookies.get(cookie,''),token)

    @app.middleware('http')
    async def privacy(request, call_next):
        if request.url.path.startswith('/v1/') and request.url.path!='/v1/session' and not authorized(request.headers,request.cookies):
            return JSONResponse({'message':'本机会话未认证。'},401)
        response=await call_next(request)
        if request.url.path.startswith('/v1/'):
            response.headers['Cache-Control']='no-store'
        response.headers['X-Content-Type-Options']='nosniff'
        response.headers['X-Frame-Options']='DENY'
        return response

    @app.exception_handler(ValueError)
    async def bad_input(_, error):
        return JSONResponse({'message':str(error)},400)

    @app.get('/health')
    async def health():
        return {'service':'xfy-desktop','pid':os.getpid(),'ready':True}

    @app.get('/v1/session')
    async def session(request:Request):
        if request.headers.get('x-pet-client')!='desktop' or not valid_origin(request.headers):
            return JSONResponse({'message':'请从本机桌宠连接。'},403)
        response=JSONResponse({'ok':True})
        response.set_cookie(cookie,token,httponly=True,samesite='strict',path='/v1')
        return response

    @app.get('/v1/state')
    async def state(role_id:str=''):
        return runtime.snapshot(role_id)

    @app.get('/v1/install/environment')
    async def install_environment():
        bundled = runtime.animations.builtin_catalog['roles']
        defaults = {clip for states in bundled.values() for clip in states.values()}
        available = {clip['id'] for clip in runtime.animations.builtin_clips()}
        if not defaults:
            defaults = set(runtime.animations.config().get('default_dsh_animations', {}).values())
            available = {clip['id'] for clip in runtime.animations.dsh_clips()}
        tts, windows_voice = await asyncio.gather(
            asyncio.to_thread(voice_preflight,runtime.portable.data,runtime.local_voice_supported),
            WindowsTTS().health() if os.name == 'nt' else asyncio.sleep(0,result={'available':False}),
        )
        return {'python':platform.python_version(), 'bits':struct.calcsize('P')*8,
                'bundled_python':Path(sys.executable).resolve().parent==(runtime.root/'runtime').resolve(),
                'webview2':installed_webview2_version(),
                'windows_voice':windows_voice['available'], 'default_animations':len(defaults),
                'available_defaults':len(defaults & available),'tts_preflight':tts}

    @app.post('/v1/animations/open-download')
    async def open_animation_download():
        if os.name!='nt':
            raise ValueError('请复制下载地址，在浏览器打开。')
        try:
            await asyncio.to_thread(os.startfile,DSH_DOWNLOAD_URL)
        except OSError as error:
            raise ValueError('默认浏览器未能打开，请复制下载地址。') from error
        return {'ok':True}

    @app.websocket('/v1/events')
    async def events(socket:WebSocket, role_id:str=''):
        if not authorized(socket.headers,socket.cookies):
            await socket.close(code=1008)
            return
        await socket.accept()
        queue=asyncio.Queue(maxsize=64)
        runtime.clients.add(queue)
        if not role_id:
            runtime.console_clients+=1

        async def send_updates():
            await socket.send_json({'type':'state','payload':runtime.snapshot(role_id)})
            while True:
                kind,payload=await queue.get()
                if role_id:
                    if kind=='state':
                        try:
                            payload=runtime.snapshot(role_id)
                        except ValueError:
                            break
                    elif kind=='asr.conversation':
                        if payload['role_id']!=role_id:
                            payload={'role_id':None,'single_turn':False}
                    elif kind not in {'frame','animations','animation.play','run'} or (
                            kind!='run' and payload.get('role_id')!=role_id):
                        continue
                await socket.send_json({'type':kind,'payload':payload})

        async def wait_disconnect():
            while True:
                await socket.receive_text()

        tasks=[asyncio.create_task(send_updates()),asyncio.create_task(wait_disconnect())]
        try:
            await asyncio.wait(tasks,return_when=asyncio.FIRST_COMPLETED)
        finally:
            runtime.clients.discard(queue)
            if not role_id:
                runtime.console_clients-=1
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks,return_exceptions=True)

    @app.put('/v1/roles')
    async def save(role:Role):
        return await runtime.save_role(role)

    @app.post('/v1/roles')
    async def create_role(body:RoleName):
        from uuid import uuid4
        role=Role(id=uuid4().hex)
        role.persona.identity['name']=body.name.strip()
        role=Role.model_validate(role.model_dump())
        return await runtime.save_role(role)

    @app.delete('/v1/roles/{identifier}')
    async def delete_role(identifier:str):
        await runtime.delete_role(identifier)
        return {'ok':True}

    @app.post('/v1/persona/optimize')
    async def optimize(body:PersonaBrief):
        return {'persona':await optimize_persona(runtime.provider,body.name,body.brief)}

    @app.put('/v1/settings')
    async def settings(body:Settings):
        await runtime.configure(body)
        return runtime.snapshot()

    @app.post('/v1/settings/reset')
    async def reset_settings():
        await runtime.reset_settings()
        return runtime.snapshot()

    @app.get('/v1/support/update')
    async def check_updates(current:str|None=Query(default=None,pattern=r'^\d{1,6}\.\d{1,6}\.\d{1,6}$')):
        return await support.check_updates(runtime.root, current=current, x86=not runtime.local_voice_supported)

    @app.get('/v1/support/diagnostics')
    async def preview_diagnostics():
        return support.preview(runtime)

    @app.post('/v1/support/diagnostics')
    async def upload_diagnostics(body: support.DiagnosticSubmission):
        return await support.upload(body)

    @app.post('/v1/support/microphone')
    async def microphone_issue(body: MicrophoneIssue):
        remember_reason(runtime.db, body.code, 'mic')
        return {'ok':True}

    @app.put('/v1/api-key')
    async def save_key(body:ApiKey):
        value=body.key.strip()
        credential_set('deepseek.api_key',value)
        if (credential_get('deepseek.api_key') or '')!=value:
            raise ValueError('无法保存到 Windows 凭据管理器。')
        await runtime.emit('state',runtime.snapshot())
        return {'configured':bool(runtime.provider.key())}

    @app.get('/v1/deepseek/balance')
    async def deepseek_balance():
        try:
            return await runtime.provider.balance()
        except ProviderError as error:
            return JSONResponse({'message':str(error)},502)

    @app.post('/v1/chat')
    async def chat(body:Text):
        if not body.text.strip():
            raise ValueError('请输入消息。')
        return await runtime.chat(body.role_id,body.text.strip())

    @app.post('/v1/chat/duet')
    async def chat_duet(body: Duet):
        return await runtime.duet(body.roles,body.topic.strip(),body.rounds)

    @app.get('/v1/history/{role_id}')
    async def history(role_id: str):
        runtime.role(role_id)
        return runtime.history(role_id)

    @app.get('/v1/history/{role_id}/page')
    async def history_page(role_id: str, before: str | None = Query(default=None, max_length=200),
                           limit: int = Query(default=24, ge=1, le=100)):
        runtime.role(role_id)
        return runtime.history_page(role_id, before=before, limit=limit)

    @app.get('/v1/backups/chat/{role_id}')
    async def chat_backup(role_id: str):
        return export_chat(runtime, runtime.role(role_id))

    @app.post('/v1/backups/chat/{role_id}')
    async def restore_chat(role_id: str, request: Request):
        runtime.role(role_id)
        backup = await read_backup(request, ChatBackup)
        result = import_chat(runtime, role_id, backup)
        if result['added']:
            await runtime.emit('history.updated', {'role_id': role_id})
        return result

    @app.post('/v1/stop')
    async def stop():
        await runtime.stop()
        return {'ok':True}

    @app.get('/v1/audio/{identifier}')
    async def audio(identifier:str):
        playback=runtime.playback
        if not playback or playback[0]!=identifier:
            return Response(status_code=404)
        return Response(playback[2].audio,media_type=playback[2].mime_type)

    @app.post('/v1/audio/ack')
    async def acknowledge(body:Ack):
        playback=runtime.playback
        if playback and playback[:2]==(body.id,body.run_id):
            playback[3].set()
            if body.failed:
                await runtime.notice('播放未开始，请检查音频输出。')
        return {'ok':True}

    @app.post('/v1/asr/prepare')
    async def prepare_asr():
        runtime.require_local_voice()
        try:
            if runtime.voice_jobs.changing_packages:
                raise DiagnosticFailure('ASR_CONFIG_BUSY')
            await asyncio.to_thread(runtime.asr.prepare)
        except DiagnosticFailure as error:
            remember_reason(runtime.db, error.code, 'funasr')
            raise
        except ValueError:
            raise
        except Exception as error:
            LOG.exception('FunASR preparation failed')
            remember_reason(runtime.db, 'ASR_START', 'funasr')
            raise DiagnosticFailure('ASR_START') from error
        return {'ok':True}

    @app.post('/v1/asr/stop')
    async def stop_asr():
        await runtime.end_listening()
        await asyncio.to_thread(runtime.asr.close)
        return {'ok':True}

    @app.post('/v1/asr/activity')
    async def asr_activity():
        runtime.require_local_voice()
        runtime.speech_activity()
        return {'ok':True}

    @app.put('/v1/asr/conversation/{role_id}')
    async def continuous_conversation(role_id:str,body:Enabled):
        if body.enabled:
            await runtime.begin_listening(role_id)
        elif runtime.active_role==role_id:
            await runtime.end_listening()
        return {'role_id':runtime.active_role}

    @app.post('/v1/asr')
    async def recognize(request:Request):
        runtime.require_local_voice()
        body=await request.body()
        if not 6400<=len(body)<=16_000*4*16 or len(body)%4:
            raise ValueError('识别音频长度无效。')
        array=np.frombuffer(body,dtype='<f4')
        if not np.isfinite(array).all() or np.max(np.abs(array))>1:
            raise ValueError('识别音频格式无效。')
        try:
            return await runtime.recognize(array)
        except DiagnosticFailure as error:
            remember_reason(runtime.db, error.code, 'funasr')
            raise

    @app.post('/v1/session-power')
    async def power(body:Power):
        await runtime.set_paused(body.locked)
        return {'ok':True}

    @app.post('/v1/shutdown')
    async def shutdown():
        hook=getattr(app.state,'shutdown',None)
        if hook is not None:
            asyncio.get_running_loop().call_later(.1,hook)
        return {'ok':True}

    @app.get('/v1/memory-graph')
    async def graph():
        return memory_graph(runtime)

    @app.get('/v1/backups/memory')
    async def memory_backup():
        return export_memory(runtime)

    @app.post('/v1/backups/memory')
    async def restore_memory(request: Request):
        backup = await read_backup(request, MemoryBackup)
        result = import_memory(runtime, backup)
        if result['added']:
            await runtime.emit('memory.updated', {'role_id': 'default'})
        return result

    @app.put('/v1/memory/automatic')
    async def automatic(body:Enabled):
        runtime.db.set('auto_memory',body.enabled)
        await runtime.emit('state',runtime.snapshot())
        return {'enabled':body.enabled}

    @app.put('/v1/memory/{identifier}')
    async def edit_memory(identifier:str, body:MemoryEdit):
        if body.type not in TYPES or not runtime.memory.edit('primary',identifier,body.type,body.text):
            raise ValueError('记忆不存在或类型无效。')
        await runtime.emit('memory.updated',{'role_id':'default'})
        return {'ok':True}

    @app.delete('/v1/memory/{identifier}')
    async def delete_memory(identifier:str):
        with runtime.db.conn:
            cursor=runtime.db.conn.execute('DELETE FROM memory_records WHERE id=? AND person_id=?',(identifier,'primary'))
            if cursor.rowcount:
                runtime.db.conn.execute('DELETE FROM memory_fts WHERE id=?',(identifier,))
        await runtime.emit('memory.updated',{'role_id':'default'})
        return {'ok':True}

    @app.get('/v1/animations')
    async def animations(role_id:str='default'):
        return runtime.role_animations(role_id)

    @app.post('/v1/animations/categories')
    async def add_category(body:AnimationCategory):
        return {'id':runtime.animations.group(body.label)}

    @app.get('/v1/animations/playback')
    async def list_playback():
        return runtime.playable_animations()

    @app.post('/v1/animations/playback')
    async def play_animation(body:AnimationTarget):
        await runtime.play_animation(body.role_id,body.clip_id)
        return {'ok':True}

    @app.get('/v1/animations/directory')
    async def directory(role_id:str='default',clip_id:str=''):
        role=runtime.role(role_id)
        if clip_id:
            if clip_id not in role.animation_ids:
                raise ValueError('动画不存在或不属于当前角色。')
            source=runtime.animations.source(clip_id)
            return {'directory':str(source.parent),'filename':source.name}
        target=runtime.animations.uploads.resolve()
        target.mkdir(parents=True,exist_ok=True)
        return {'directory':str(target)}

    @app.post('/v1/animations/import')
    async def upload_clip(file:UploadFile=File(...),role_id:str=Form('default'),label:str=Form(''),
                          category:str=Form('ungrouped',max_length=100)):
        return await runtime.import_animation(role_id,await file.read(MAX_UPLOAD+1),file.filename or '',label,category)

    @app.post('/v1/animations/import-pack')
    async def upload_animation_pack(file:UploadFile=File(...),role_id:str=Form('default')):
        if Path(file.filename or '').suffix.lower()!='.zip' or file.size is not None and file.size>MAX_DSH_PACK:
            raise ValueError('请选择 256 MB 以内的完整 dsh-pet 动画 ZIP。')
        return await runtime.import_animation_pack(role_id,file.file)

    @app.post('/v1/animations/import-local')
    async def import_clip(body:LocalClip):
        path=Path(body.path)
        if not path.is_absolute() or path.drive.startswith('\\\\') or path.suffix.lower() not in {'.webm','.mp4'}:
            raise ValueError('请选择本机的 WebM 或 MP4 动画。')
        try:
            with path.open('rb') as source:
                payload=source.read(MAX_UPLOAD+1)
        except OSError as error:
            raise ValueError('无法读取选中的动画文件。') from error
        return await runtime.import_animation(body.role_id,payload,path.name,category=body.category)

    @app.put('/v1/animations')
    async def edit_clip(body:AnimationInput):
        if not body.label.strip():
            raise ValueError('请输入动画名称。')
        await runtime.change_animation(body.role_id,body.clip_id,body.model_dump(exclude={'role_id','clip_id'}))
        return runtime.role_animations(body.role_id)

    @app.delete('/v1/animations/{clip_id:path}')
    async def delete_clip(clip_id:str,role_id:str='default'):
        await runtime.change_animation(role_id,clip_id)
        return runtime.role_animations(role_id)

    @app.get('/pet-assets/dsh/{filename:path}')
    async def dsh_animation_file(filename:str):
        try:
            path=runtime.animations.dsh_source(filename)
        except ValueError:
            return Response(status_code=404)
        return FileResponse(path,media_type='video/webm')

    @app.get('/v1/roles/{identifier}/avatar')
    async def role_avatar(identifier:str):
        path = runtime.avatar_path(identifier)
        return FileResponse(path, media_type='image/png') if path.is_file() else Response(status_code=404)

    @app.post('/v1/roles/{identifier}/avatar')
    async def replace_avatar(identifier:str, file:UploadFile=File(...)):
        image = await file.read(MAX_AVATAR_BYTES + 1)
        if (not 45<=len(image)<=MAX_AVATAR_BYTES
                or image[:16]!=b'\x89PNG\r\n\x1a\n\0\0\0\rIHDR'
                or image[-12:]!=b'\0\0\0\0IEND\xaeB`\x82'
                or not all(1<=size<=192 for size in struct.unpack('>II',image[16:24]))):
            raise ValueError('头像图片无法读取，请重新选择。')
        try:
            await runtime.change_avatar(identifier,image)
        except OSError as error:
            raise ValueError('无法保存头像，请确认小肥鱼目录可写。') from error
        return {'avatar':runtime.avatar_url(identifier)}

    @app.delete('/v1/roles/{identifier}/avatar')
    async def reset_avatar(identifier:str):
        try:
            await runtime.change_avatar(identifier)
        except OSError as error:
            raise ValueError('无法恢复默认头像，请稍后重试。') from error
        return {'avatar':None}

    @app.get('/pet-assets/{filename}')
    async def animation_file(filename:str):
        if Path(filename).name!=filename or Path(filename).suffix.lower() not in ('.mp4','.webm'):
            return Response(status_code=404)
        path=(runtime.animations.uploads/filename).resolve()
        if not path.is_relative_to(runtime.animations.uploads.resolve()) or not path.is_file():
            return Response(status_code=404)
        return FileResponse(path)

    @app.get('/v1/tts/status')
    async def tts_status():
        return runtime.voice_jobs.status()

    @app.put('/v1/tts/services/{engine}')
    async def tts_service(engine:Literal['breeze','sovits'],body:Enabled):
        runtime.require_local_voice()
        if runtime.voice_jobs.running or runtime.voice_jobs.changing_packages:
            raise ValueError('请先等待语音导入或训练完成。')
        async with runtime.portable.lock:
            if runtime.voice_jobs.running or runtime.voice_jobs.changing_packages:
                raise ValueError('请先等待语音导入或训练完成。')
            if body.enabled:
                await runtime.portable.start(engine)
            elif runtime.portable.owner and runtime.portable.owner['engine']==engine:
                await runtime.portable.stop()
        return runtime.voice_jobs.status()

    @app.put('/v1/tts/packages/{engine}')
    async def use_cached_bundle(engine: Literal['breeze', 'sovits', 'funasr'], body: CachedBundle):
        return await runtime.voice_jobs.use_cached(engine, body.sha256)

    @app.post('/v1/tts/packages/reset')
    async def reset_voice_packages():
        backup = await runtime.reset_voice_packages()
        return {**runtime.voice_jobs.status(), 'backup':backup}

    @app.post('/v1/tts/import')
    async def tts_import(body: VoiceZip):
        return runtime.voice_jobs.import_zip(body.path, body.engine)

    @app.post('/v1/tts/cancel')
    async def tts_cancel():
        await runtime.voice_jobs.cancel()
        return {'ok':True}

    @app.post('/v1/tts/preview')
    async def tts_preview(body:VoicePreview):
        if runtime.voice_jobs.changing_packages:
            raise ValueError('语音配置正在更新，请稍后再试。')
        if not body.text.strip():
            raise ValueError('请输入试听台词。')
        role = runtime.role(body.role_id)
        if body.custom_id is not None:
            if body.custom_id and not any(voice['id'] == body.custom_id for voice in runtime.portable.custom_voices()):
                raise ValueError('所选音色不存在，请重新选择。')
            role.voice.custom_id = body.custom_id
        try:
            result=await runtime.speech(role,body.text.strip(),body.engine,body.edge_name)
        except Exception as error:
            runtime.note_voice_failure(body.engine or role.voice.provider,error)
            raise
        return Response(result.audio,media_type=result.mime_type)

    @app.post('/v1/tts/train')
    async def tts_train(file:UploadFile=File(...),transcript:str=Form(...),name:str=Form('我的音色')):
        transcript=transcript.strip()
        name=name.strip()
        if not 1<=len(transcript)<=500 or not 1<=len(name)<=60:
            raise ValueError('请填写音色名称和对应的逐字稿。')
        payload=await file.read(MAX_RECORDING+1)
        if not payload or len(payload)>MAX_RECORDING:
            raise ValueError('录音大小无效。')
        return runtime.voice_jobs.train(payload,transcript,name)

    @app.get('/v1/tts/voices/{identifier}/preview')
    async def trained_preview(identifier:str):
        if identifier not in {voice['id'] for voice in runtime.portable.custom_voices()}:
            return Response(status_code=404)
        return FileResponse(runtime.portable.voice_path(identifier)/'preview.wav',media_type='audio/wav')

    if (root/'apps/desktop/dist').is_dir():
        app.mount('/',StaticFiles(directory=root/'apps/desktop/dist',html=True),name='desktop')
    return app
