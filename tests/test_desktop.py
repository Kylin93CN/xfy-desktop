import base64
import asyncio
import hashlib
import io
import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from zipfile import ZipFile

from fastapi.testclient import TestClient
from httpx import Response
import numpy as np

from services.agent.animations import AnimationLibrary, DSH_DOWNLOAD_URL
from services.agent.voice.local_asr import LocalASR
from services.agent.providers.base import AgentResponse
from services.diagnostics import DiagnosticFailure, remember_reason
from services.mvp.app import create_app
from services.mvp.bundles import ASR_FILES, TTS_FILES, CancelledImport, activate_bundle, extraction_path, install_archive
from services.mvp.models import Settings, Voice
from services.mvp.runtime import BUILTIN_DOUBAO
from services.mvp.voice_preflight import breeze_hint, gpu_rows, sovits_hint, voice_preflight


class OfflineImportTests(unittest.TestCase):
    def test_install_environment_reports_real_components_without_leaking_paths(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            library=app.state.runtime.animations
            with patch.object(library,'builtin_catalog',{'roles':{},'clips':[]}), \
                patch.object(library,'config',return_value={'default_dsh_animations':{'idle':'one','picked':'two'}}), \
                patch.object(library,'dsh_clips',return_value=[{'id':'one'},{'id':'optional'}]), \
                patch('services.mvp.app.WindowsTTS.health',AsyncMock(return_value={'available':True})), \
                patch('services.mvp.app.voice_preflight',return_value={'breeze':{'label':'显卡初检通过'}}) as preflight, TestClient(app) as client:
                self.assertEqual(client.get('/v1/install/environment').status_code,401)
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                environment=client.get('/v1/install/environment').json()
                self.assertIn(environment['bits'],(32,64))
                self.assertEqual(environment['windows_voice'],os.name=='nt')
                self.assertEqual(environment['default_animations'],2)
                self.assertEqual(environment['available_defaults'],1)
                self.assertEqual(set(environment),{'python','bits','bundled_python','webview2','windows_voice','default_animations','available_defaults','tts_preflight'})
                self.assertEqual(environment['tts_preflight']['breeze']['label'],'显卡初检通过')
                preflight.assert_called_once_with(app.state.runtime.portable.data,app.state.runtime.local_voice_supported)
                if os.name=='nt':
                    with patch('services.mvp.app.os.startfile') as open_browser:
                        self.assertEqual(client.post('/v1/animations/open-download').status_code,200)
                        open_browser.assert_called_once_with(DSH_DOWNLOAD_URL)

    def test_tts_gpu_hints_keep_cpu_and_inference_options_separate(self):
        cases=[
            ('', '未检测到 NVIDIA 加速','支持 CPU 合成'),
            ('GeForce RTX 2080 Ti, 11264, 10000, 7.5, 621.01', '显卡缺少 BF16 支持','显卡初检通过'),
            ('GeForce RTX 4060, 8188, 8000, 8.9, 621.01', '显存低于推荐配置','显卡初检通过'),
            ('GeForce RTX 4070, 12282, 2000, 8.9, 621.01', '当前显存偏紧','显卡初检通过'),
            ('NVIDIA GeForce RTX 4070 Ti SUPER, 16376, 13000, 8.9, 621.01', '显卡初检通过','显卡初检通过'),
            ('GeForce RTX 5090, 32768, 31000, 12.0, 621.01', '显卡初检通过','显卡加速待确认'),
            ('GeForce RTX 3060, 12282, 11000, 8.6, 531.18','建议更新 NVIDIA 驱动','显卡初检通过'),
        ]
        for output, breeze, sovits in cases:
            with self.subTest(output=output):
                gpus=gpu_rows(output)
                self.assertEqual(breeze_hint(gpus)[1],breeze)
                self.assertEqual(sovits_hint(gpus)[1],sovits)

    @unittest.skipUnless(os.name=='nt','Windows preflight')
    def test_tts_preflight_independently_reports_real_archive_space(self):
        with patch('services.mvp.voice_preflight.platform.machine',return_value='AMD64'), \
             patch('services.mvp.voice_preflight.nvidia_gpus',return_value=[]), \
             patch('services.mvp.voice_preflight.install_drive_free',return_value=10_000_000_000):
            hints=voice_preflight(Path('data/tts'),True)
        self.assertIn('13.2 GB',hints['breeze']['disk_notice'])
        self.assertIsNone(hints['sovits']['disk_notice'])
        self.assertEqual(hints['sovits']['disk_gb'],9.4)
        self.assertEqual(hints['sovits']['label'],'支持 CPU 合成')

    def test_complete_animation_pack_only_adds_verified_missing_clips_to_the_target_role(self):
        clip={'id':'idle/example','file':'videos/idle/示例.webm','category':'idle','label':'示例',
              'sha256':hashlib.sha256(b'original').hexdigest()}
        def archive(payload):
            result=io.BytesIO()
            with ZipFile(result,'w') as zip_file:
                zip_file.writestr('upstream/assets/characters/shenshen/'+clip['file'],payload)
                zip_file.writestr('upstream/unrelated.txt',b'ignored')
            return result.getvalue()
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            runtime=app.state.runtime
            with patch.object(runtime.animations,'dsh_manifest',side_effect=lambda:{'clips':[clip.copy()]}), TestClient(app) as client:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                role=client.post('/v1/roles',json={'name':'测试角色'}).json()
                def upload(payload):
                    return client.post('/v1/animations/import-pack',data={'role_id':role['id']},
                                       files={'file':('dsh.zip',archive(payload),'application/zip')})
                self.assertEqual(upload(b'tampered').status_code,400)
                self.assertEqual(list(runtime.animations.uploads.glob('*.webm')),[])
                self.assertEqual(upload(b'original').json(),{'added':1})
                self.assertEqual(upload(b'original').json(),{'added':0})
                added=client.get('/v1/animations',params={'role_id':role['id']}).json()['manifest']['clips']
                self.assertEqual([item['category'] for item in added],['idle'])
                self.assertEqual(runtime.role(role['id']).animations['idle'],added[0]['id'])
                self.assertNotIn(added[0]['id'],runtime.role('default').animation_ids)
                self.assertEqual(runtime.animations.source(added[0]['id']).read_bytes(),b'original')

    def test_offline_voice_autostarts_only_when_enabled_and_prioritizes_main_role(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            runtime=app.state.runtime
            primary=runtime.role('default')
            peer=primary.model_copy(deep=True,update={'id':'c'*32})
            primary.voice=Voice(provider='gpt_sovits',auto_start=True)
            peer.voice=Voice(provider='breeze',auto_start=True)
            runtime.set_roles([peer,primary])
            with patch.object(runtime.portable,'installed',return_value={'breeze':{},'sovits':{}}), \
                patch.object(runtime.portable,'start',new_callable=AsyncMock) as start, TestClient(app) as client:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                start.assert_awaited_once_with('sovits',None)
                start.reset_mock()
                primary.voice.auto_start=False
                peer.voice.enabled=False
                runtime.set_roles([peer,primary])
                client.portal.call(runtime.start_configured_voice)
                start.assert_not_awaited()

    def test_bundled_animations_are_available_to_fresh_installations(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary)
            library=AnimationLibrary(root,root/'data',SimpleNamespace(get=lambda _,default:default))
            metadata=library.assets/'upstream-shenshen'
            metadata.mkdir(parents=True)
            clip={'id':'idle/example','file':'videos/idle.webm','category':'idle'}
            (metadata/'manifest.json').write_text(json.dumps({'clips':[clip]}),'utf-8')
            (library.assets/'animation-config.json').write_text(json.dumps({'categories':{'idle':'待机'}}),'utf-8')
            resource=library.bundled_dsh/clip['file']
            resource.parent.mkdir(parents=True)
            resource.write_bytes(b'bundled')
            self.assertEqual(library.dsh_clips(),[clip])
            self.assertEqual(library.source(clip['id']).read_bytes(),b'bundled')
            local=library.dsh/clip['file']
            local.parent.mkdir(parents=True)
            local.write_bytes(b'local')
            self.assertEqual(library.source(clip['id']).read_bytes(),b'local')

    def test_bundled_roles_have_separate_default_clips_and_preserve_custom_bindings(self):
        with tempfile.TemporaryDirectory() as temporary:
            app = create_app(data=temporary)
            runtime = app.state.runtime
            roles = runtime.roles()
            self.assertEqual([role.persona.identity['name'] for role in roles], ['小肥鱼','豆包'])
            self.assertEqual([role.visible for role in roles], [True,False])
            for role in roles:
                self.assertEqual(set(role.animations), {'idle','listening','speaking','thinking'})
                clips = runtime.role_animations(role.id)['manifest']['clips']
                self.assertEqual({clip['id'] for clip in clips}, set(role.animations.values()))
                for clip in clips:
                    self.assertEqual(hashlib.sha256(runtime.animations.source(clip['id']).read_bytes()).hexdigest(), clip['sha256'])
            self.assertTrue(set(roles[0].animation_ids).isdisjoint(roles[1].animation_ids))
            primary, peer = roles
            primary.animations['idle'] = primary.animations['thinking']
            peer.visible = True
            peer.animation_ids.remove(peer.animations.pop('listening'))
            runtime.set_roles(roles)
            runtime.db.set('builtin_roles_seeded', True)
            runtime.install_default_animations()
            self.assertEqual(runtime.role('default').animations['idle'], primary.animations['thinking'])
            self.assertTrue(runtime.role(BUILTIN_DOUBAO).visible)
            self.assertIn('listening', runtime.role(BUILTIN_DOUBAO).animations)
            self.assertEqual(len(runtime.roles()), 2)
            runtime.db.close()

    def test_role_avatar_is_local_and_can_be_restored(self):
        png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB9sAAAAASUVORK5CYII=')
        path = f'/v1/roles/{BUILTIN_DOUBAO}/avatar'
        with tempfile.TemporaryDirectory() as temporary, TestClient(create_app(data=temporary)) as client:
            self.assertEqual(client.get(path).status_code, 401)
            client.get('/v1/session', headers={'X-Pet-Client':'desktop'})
            self.assertEqual(client.post(path, files={'file':('fake.png',b'<svg/>','image/png')}).status_code, 400)
            self.assertEqual(client.get(path).status_code, 404)
            response = client.post(path, files={'file':('photo.png',png,'image/png')})
            self.assertEqual(response.status_code, 200, response.text)
            avatar = response.json()['avatar']
            self.assertEqual(client.get(avatar).content, png)
            self.assertEqual(client.get('/v1/state').json()['avatars'], {BUILTIN_DOUBAO:avatar})
            self.assertEqual(client.get(f'/v1/state?role_id={BUILTIN_DOUBAO}').json()['roles'][0]['avatar'], avatar)
            self.assertEqual(client.delete(path).json(), {'avatar':None})
            self.assertEqual(client.get(path).status_code, 404)
            self.assertEqual(client.get('/v1/state').json()['avatars'], {})

    def test_import_card_rejects_a_different_engine_before_hashing(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary)
            path=root/'breeze.zip'
            with ZipFile(path,'w') as archive:
                for name in TTS_FILES:
                    archive.writestr(f'offline/{name}','fixture')
            digest=hashlib.sha256(path.read_bytes()).hexdigest()
            catalog={digest:{'engine':'breeze','root':'offline','bytes':path.stat().st_size,'training':False}}
            progress=[]
            with self.assertRaisesRegex(ValueError,'Breeze TTS 2 卡片导入'):
                install_archive(path,root/'tts',lambda *args:progress.append(args),lambda:False,catalog,
                                expected_engine='funasr')
            self.assertEqual(progress,[])
            self.assertFalse((root/'tts').exists())
            engine, fingerprint, _=install_archive(path,root/'tts',lambda *_:None,lambda:False,catalog,
                                                    expected_engine='breeze')
            self.assertEqual((engine,fingerprint),('breeze',digest))

    def test_funasr_archive_is_imported_into_the_asr_store(self):
        temp_root=Path(tempfile.gettempdir())
        with tempfile.TemporaryDirectory(dir=extraction_path(temp_root)) as temporary:
            root=temp_root/Path(temporary).name
            path=root/'funasr.zip'
            asr_store=root/'an-app-installed-inside-the-desktop-folder'/'data/asr'
            deep_member=('runtime/Lib/site-packages/modelscope/msdatasets/dataset_cls/custom_datasets/'
                         'image_quality_assessment_degradation/image_quality_assessment_degradation_dataset.py')
            with ZipFile(path,'w') as archive:
                for name in (*ASR_FILES, deep_member):
                    archive.writestr(f'offline/{name}','fixture')
            digest=hashlib.sha256(path.read_bytes()).hexdigest()
            catalog={digest:{'engine':'funasr','root':'offline','bytes':path.stat().st_size}}
            open_path=Path.open

            def open_with_legacy_limit(file, *args, **kwargs):
                if os.name=='nt' and len(str(file))>=260 and not str(file).startswith('\\\\?\\'):
                    raise FileNotFoundError(2, 'Windows path exceeds MAX_PATH', str(file))
                return open_path(file, *args, **kwargs)

            with patch.object(Path,'open',open_with_legacy_limit):
                engine, fingerprint, _=install_archive(path,root/'tts',lambda *_:None,lambda:False,catalog,asr_store=asr_store)
            self.assertEqual((engine,fingerprint),('funasr',digest))
            target=asr_store/'bundles/funasr'/digest[:16]
            self.assertEqual((target/'.verified').read_text('ascii'),digest)
            self.assertTrue((target/'models/funasr/final/model.pt').is_file())
            deep_file=target/deep_member
            if os.name=='nt':
                self.assertGreaterEqual(len(str(deep_file)),260)
            self.assertEqual(extraction_path(deep_file).read_text('ascii'),'fixture')
            self.assertEqual(list(target.parent.glob('extract-*')),[])
            self.assertFalse((root/'tts').exists())

    def import_payload(self, directory, extra=None, cancelled=lambda: False):
        path = directory/'voice.zip'
        with ZipFile(path, 'w') as archive:
            for filename in ('app.py', 'runtime/python.exe', 'voice/reference.wav', 'voice/reference.txt'):
                archive.writestr(f'offline/{filename}', 'fixture')
            if extra:
                archive.writestr(extra, 'invalid')
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        catalog = {digest: {'engine':'breeze', 'root':'offline', 'bytes':path.stat().st_size}}
        return install_archive(path, directory/'store', lambda phase, progress: None, cancelled, catalog)

    def test_verified_bundle_publishes_files(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            engine, digest, _ = self.import_payload(root)
            self.assertEqual(engine, 'breeze')
            marker = root/'store/bundles/breeze'/digest[:16]/'.verified'
            self.assertEqual(marker.read_text('ascii'), digest)

    def test_traversal_and_cancel_publish_nothing(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            with self.assertRaisesRegex(ValueError, '无效文件路径'):
                self.import_payload(root, 'offline/../escape.txt')
            with self.assertRaisesRegex(ValueError, '保留文件名'):
                self.import_payload(root, 'offline/runtime/COM3.txt')
            with self.assertRaises(CancelledImport):
                self.import_payload(root, cancelled=lambda: True)
            self.assertEqual(list(root.rglob('.verified')), [])


class DesktopApiTests(unittest.TestCase):
    def test_voice_reset_archives_old_install_and_reimports_into_real_store(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary)
            archive_path=root/'fixture.zip'
            with ZipFile(archive_path,'w') as archive:
                for name in TTS_FILES:
                    archive.writestr(f'fixture/{name}',name)
            digest=hashlib.sha256(archive_path.read_bytes()).hexdigest()
            catalog={digest:{'engine':'breeze','root':'fixture','bytes':archive_path.stat().st_size,'training':False}}
            catalog_path=root/'catalog.json'
            catalog_path.write_text(json.dumps(catalog),encoding='utf-8')
            app=create_app(data=root/'data')
            runtime=app.state.runtime
            runtime.asr.local.root=root
            for name in ('.runtime/asr/Scripts/python.exe',*(f'models/funasr/final/{Path(name).name}' for name in ASR_FILES if '/final/' in name)):
                path=root/name
                path.parent.mkdir(parents=True,exist_ok=True)
                path.touch()
            install_archive(archive_path,runtime.portable.data,lambda *_:None,lambda:False,catalog)
            activate_bundle(runtime.portable.data,'breeze',digest)
            original=runtime.portable.data/'bundles'/'breeze'/digest[:16]

            with patch('services.mvp.bundles.CATALOG',catalog_path), TestClient(app) as client:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                normal=client.get('/v1/tts/status').json()
                self.assertTrue(normal['asr_installed'])
                self.assertTrue(normal['packages'][0]['active'])
                fresh=client.post('/v1/tts/packages/reset').json()
                self.assertFalse(fresh['asr_installed'])
                self.assertFalse(fresh['packages'][0]['cached'])
                archived=runtime.data/fresh['backup']/'tts/bundles/breeze'/digest[:16]
                self.assertTrue((archived/'app.py').is_file())
                self.assertFalse(original.exists())
                self.assertEqual(client.post('/v1/asr/prepare').status_code,400)
                self.assertEqual(client.post('/v1/tts/preview',json={'engine':'breeze','text':'测试'}).status_code,400)

                self.assertEqual(client.post('/v1/tts/import',json={'path':str(archive_path)}).status_code,200)
                for _ in range(100):
                    result=client.get('/v1/tts/status').json()
                    if result['job']['state']!='running':
                        break
                    time.sleep(.02)
                self.assertEqual(result['job']['state'],'done')
                self.assertTrue(result['packages'][0]['active'])
                self.assertEqual((original/'app.py').read_text(),'app.py')
                self.assertTrue(archive_path.is_file())

    def test_checksum_mismatch_warns_but_installs_valid_zip(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary)
            zip_path=root/'repacked.zip'
            with ZipFile(zip_path,'w') as archive:
                archive.writestr('fixture/','')
                for name in TTS_FILES:
                    archive.writestr(f'fixture/{name}','repacked')
            catalog_path=root/'catalog.json'
            catalog_path.write_text(json.dumps({'a'*64:{'engine':'breeze','root':'fixture','bytes':1,'training':False}}),encoding='utf-8')
            app=create_app(data=root/'data')
            with patch('services.mvp.bundles.CATALOG',catalog_path), TestClient(app) as client:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                self.assertEqual(client.post('/v1/tts/import',json={'path':str(zip_path)}).status_code,200)
                for _ in range(100):
                    result=client.get('/v1/tts/status').json()
                    if result['job']['state']!='running':
                        break
                    time.sleep(.02)
                self.assertEqual(result['job']['state'],'done')
                self.assertIn('SHA-256',result['job']['warning'])
                package=next(item for item in result['packages'] if item['cached'])
                self.assertTrue(package['sha256_mismatch'])
                self.assertFalse(package['active'])
                active=client.put('/v1/tts/packages/breeze',json={'sha256':package['sha256']})
                self.assertEqual(active.status_code,200)
                self.assertIn('breeze',active.json()['engines'])

    def test_support_checks_versions_and_uploads_only_preview_report(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            response=AsyncMock(side_effect=[{'version':'0.10.0','url':'javascript:invalid'}, {'id':'0'*36}])
            config={'XFY_UPDATE_URL':'https://test.invalid/update','XFY_DIAGNOSTICS_URL':'https://test.invalid/upload'}
            with patch.dict('os.environ',config), patch('services.mvp.support.request_json',response), \
                patch('services.mvp.support.log_tail',return_value=(
                    'Dialogue failed [XFY_DIAGNOSTIC=DIALOGUE_AUTH]\n'
                    'api_key=never-upload-this\n[XFY_DIAGNOSTIC=PRIVATE_TAG]')), TestClient(app) as client:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                version=client.get('/v1/support/update?current=0.1.0').json()
                self.assertTrue(version['available'])
                self.assertEqual(version['current'],'0.1.0')
                self.assertIsNone(version['url'])
                preview=client.get('/v1/support/diagnostics').json()
                self.assertTrue(preview['upload_available'])
                report=preview['report']
                self.assertEqual(report['dialogue_errors'],1)
                self.assertEqual(report['error_codes'],['DIALOGUE_AUTH'])
                self.assertNotIn('never-upload-this',json.dumps(report))
                response.assert_awaited_once_with('GET','https://test.invalid/update')
                accepted=client.post('/v1/support/diagnostics',json=report)
                self.assertEqual(accepted.json(),{'id':'0'*36})
                response.assert_awaited_with('POST','https://test.invalid/upload',payload=report)

    def test_support_sends_only_selected_log_snapshots_with_confirmation(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary)
            backend=root/'.runtime/backend.log'
            asr=root/'.runtime/asr-state/service.log'
            asr.parent.mkdir(parents=True)
            backend.write_text('后台错误','utf-8')
            asr.write_text('FunASR 本次错误','utf-8')
            app=create_app(data=root/'data')
            app.state.runtime.root=root
            remember_reason(app.state.runtime.db,'ASR_DLL','funasr')
            remote=AsyncMock(return_value={'id':'0'*36,'attachment_count':2})
            with patch.dict('os.environ',{'XFY_DIAGNOSTICS_URL':'https://test.invalid/v1/diagnostics'}), \
                    patch('services.mvp.support.request_json',remote), TestClient(app) as client:
                self.assertEqual(client.get('/v1/support/diagnostics').status_code,401)
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                preview=client.get('/v1/support/diagnostics').json()
                remote.assert_not_awaited()
                self.assertEqual([file['name'] for file in preview['attachments']],['backend.log','service.log'])
                selected=preview['attachments'][1]
                asr.write_text('预览后才更新的信息','utf-8')
                files=[{key:selected[key] for key in ('name','content')},
                       {'name':'manual.txt','content':base64.b64encode(b'manual\n').decode('ascii')}]
                report=preview['report']
                self.assertEqual(client.post('/v1/support/diagnostics',json={**report,'attachments':files}).status_code,200)
                remote.assert_awaited_once_with('POST','https://test.invalid/v1/diagnostics/with-attachments',
                                                payload={**report,'attachments':files})
                self.assertEqual(base64.b64decode(files[0]['content']).decode(),'FunASR 本次错误')
                self.assertEqual(client.post('/v1/support/diagnostics',json={**report,'attachments':[
                    {'name':'../outside.log','content':'YQ=='}]}).status_code,422)

    def test_duet_alternates_roles_keeps_topic_context_and_stops(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            runtime=app.state.runtime
            replies=AsyncMock(side_effect=[AgentResponse(f'发言 {index}',[]) for index in range(1,6)])
            with patch.object(runtime.provider,'key',return_value='configured'), \
                    patch.object(runtime.provider,'chat',replies), patch.object(runtime,'speak',AsyncMock()) as speak, TestClient(app) as client:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                pair=['default',BUILTIN_DOUBAO]
                self.assertEqual(client.post('/v1/chat/duet',json={'roles':['default','default'],'topic':'测试','rounds':2}).status_code,400)
                self.assertEqual(client.post('/v1/chat/duet',json={'roles':pair,'topic':'周末计划','rounds':2}).status_code,200)
                for _ in range(60):
                    session=client.get('/v1/state').json()['duet']
                    if session and session['status']=='done':break
                    time.sleep(.02)
                self.assertEqual(session['status'],'done')
                self.assertEqual([row['role_id'] for row in session['turns']],pair*2)
                self.assertEqual(speak.await_count,4)
                prompt=json.loads(replies.await_args_list[1].args[0][-1]['content'])
                self.assertEqual(prompt['话题'],'周末计划')
                self.assertEqual(prompt['已说过的台词'][0]['台词'],'发言 1')
                self.assertEqual(client.get('/v1/history/default').json(),[])
                async def wait_for_stop(*_):await asyncio.sleep(20)
                speak.side_effect=wait_for_stop
                self.assertEqual(client.post('/v1/chat/duet',json={'roles':pair,'topic':'第二轮测试','rounds':2}).status_code,200)
                self.assertEqual(client.post('/v1/stop').status_code,200)
                stopped=client.get('/v1/state').json()
                self.assertEqual(stopped['duet']['status'],'stopped')
                self.assertIsNone(stopped['run_id'])

    def test_diagnostic_preview_shows_specific_mic_asr_and_import_reasons(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            runtime=app.state.runtime
            with patch.object(runtime.asr,'prepare',side_effect=DiagnosticFailure('ASR_DLL')), TestClient(app) as client:
                path='/v1/support/microphone'
                self.assertEqual(client.post(path,json={'code':'MIC_BUSY'}).status_code,401)
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                self.assertEqual(client.post(path,json={'code':'MIC_BUSY','log':'private text'}).status_code,422)
                self.assertEqual(client.post(path,json={'code':'MIC_DENIED'}).status_code,200)
                response=client.post('/v1/asr/prepare')
                self.assertEqual(response.status_code,400)
                self.assertIn('DLL',response.json()['message'])
                job=client.post('/v1/tts/import',json={'engine':'funasr','path':str(Path(temporary)/'not-for-upload.zip')})
                self.assertEqual(job.status_code,200)
                for _ in range(40):
                    status=client.get('/v1/tts/status').json()['job']
                    if status['state']!='running':break
                    time.sleep(.025)
                self.assertEqual(status['state'],'error')
                self.assertIn('找不到',status['message'])
                preview=client.get('/v1/support/diagnostics').json()
                self.assertEqual(preview['report']['reasons'],[
                    {'code':'IMPORT_FILE','component':'funasr'}, {'code':'ASR_DLL','component':'funasr'},
                    {'code':'MIC_DENIED','component':'mic'}])
                self.assertIn('加载',preview['reasons'][1]['stage'])
                self.assertNotIn('not-for-upload.zip',json.dumps(preview))

    @unittest.skipUnless(os.name=='nt', 'Windows path limit')
    def test_funasr_extraction_path_error_is_reported_without_paths(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary)
            archive_path=root/'funasr.zip'
            with ZipFile(archive_path,'w') as archive:
                for name in ASR_FILES:
                    archive.writestr(f'FunASR-Windows-x64-CPU/{name}','fixture')
            failed_path=str(root/('x'*120)/('y'*160)/'private-funasr-file.py')
            error=FileNotFoundError(2,'Paths longer than MAX_PATH',failed_path)
            with patch('services.mvp.bundles.extract_voice_bundle',side_effect=error), TestClient(create_app(data=root/'data')) as client:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                job=client.post('/v1/tts/import',json={'engine':'funasr','path':str(archive_path)})
                self.assertEqual(job.status_code,200)
                for _ in range(40):
                    status=client.get('/v1/tts/status').json()['job']
                    if status['state']!='running':break
                    time.sleep(.025)
                self.assertEqual(status['state'],'error')
                self.assertIn('安装路径过长',status['message'])
                preview=client.get('/v1/support/diagnostics').json()
                self.assertEqual(preview['report']['reasons'],[{'code':'IMPORT_PATH_LONG','component':'funasr'}])
                self.assertIn('解压语音包',preview['reasons'][0]['stage'])
                self.assertNotIn('private-funasr-file.py',json.dumps(preview))

    def test_asr_startup_classifies_only_this_process_log(self):
        with tempfile.TemporaryDirectory() as temporary:
            log=Path(temporary)/'service.log'
            old=b'ImportError: DLL load failed old attempt\n'
            log.write_bytes(old+b'[XFY_ASR_STAGE=model]\nRuntimeError: private details\n')
            asr=LocalASR(temporary,lambda:None)
            asr.log_start=len(old)
            self.assertEqual(asr.startup_failure(log,1),'ASR_MODEL')
            self.assertEqual(asr.startup_failure(log,0xc0000135),'ASR_DLL')

    def test_windows_x86_disables_offline_packs_and_uses_release_page_for_updates(self):
        with tempfile.TemporaryDirectory() as temporary, patch('services.mvp.runtime.LOCAL_VOICE_SUPPORTED',False):
            app=create_app(data=temporary)
            update={'version':'0.10.0','url':'https://github.com/Kylin93CN/xfy-desktop/releases/download/v0.10.0/example-x64.zip'}
            with patch('services.mvp.support.request_json',AsyncMock(return_value=update)), TestClient(app) as client:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                self.assertFalse(client.get('/v1/state').json()['local_voice_supported'])
                self.assertEqual(client.get('/v1/tts/status').json()['packages'],[])
                self.assertIn('Windows x64',client.post('/v1/asr/prepare').json()['message'])
                self.assertIn('Windows x64',client.post('/v1/tts/import',json={'path':'example.zip','engine':'breeze'}).json()['message'])
                self.assertEqual(client.get('/v1/support/update').json()['url'],
                                 'https://github.com/Kylin93CN/xfy-desktop/releases/tag/v0.10.0')

    def test_sovits_preview_can_use_bundled_or_trained_voice_without_changing_role(self):
        with tempfile.TemporaryDirectory() as temporary:
            app = create_app(data=temporary)
            runtime = app.state.runtime
            custom = 'a' * 32
            with patch.object(runtime.portable, 'custom_voices', return_value=[{'id':custom}]), \
                 patch.object(runtime, 'speech', new=AsyncMock()) as speech, TestClient(app) as client:
                speech.return_value.audio = b'RIFF-audio'
                speech.return_value.mime_type = 'audio/wav'
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                body = {'role_id':'default', 'engine':'gpt_sovits', 'text':'试听'}
                for selected in (custom, ''):
                    response = client.post('/v1/tts/preview',json={**body,'custom_id':selected})
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(speech.await_args.args[0].voice.custom_id, selected)
                self.assertEqual(runtime.role('default').voice.provider, 'edge')
                self.assertEqual(runtime.role('default').voice.custom_id, '')
                rejected = client.post('/v1/tts/preview',json={**body,'custom_id':'b'*32})
                self.assertIn('所选音色不存在', rejected.text)
                self.assertEqual(speech.await_count, 2)

    def test_reset_clears_package_selection_and_resets_voice_without_removing_data(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            runtime=app.state.runtime
            with TestClient(app) as client:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                other=client.post('/v1/roles',json={'name':'试验角色'}).json()['id']
                roles=runtime.roles()
                for role in roles:
                    role.voice=Voice(provider='gpt_sovits', custom_id='a'*32, root='D:/example', speed=1.4)
                roles[0].wake_words=['原来的唤醒词']
                runtime.set_roles(roles)
                runtime.apply_settings(Settings(model='configured-model',asr_hotwords=['自定义词'],threshold=.05))
                runtime.db.set('auto_memory',False)
                runtime.append('default','user','保留的聊天记录')
                runtime.memory.write('primary','fact','保留的记忆')
                original=client.get('/v1/tts/status').json()['packages']
                selections={item['engine']:item['sha256'] for item in original}
                stores={'funasr':runtime.asr_store,'sovits':runtime.portable.data}
                for engine,store in stores.items():
                    digest=selections[engine]
                    package=store/'bundles'/engine/digest[:16]
                    for name in ('.verified',*(ASR_FILES if engine=='funasr' else TTS_FILES)):
                        path=package/name
                        path.parent.mkdir(parents=True,exist_ok=True)
                        path.write_text(digest,encoding='ascii')
                    activate_bundle(store,engine,digest)
                custom=runtime.portable.data/'voices'/('a'*32)/'voice.json'
                custom.parent.mkdir(parents=True)
                custom.write_text(json.dumps({'id':'a'*32,'name':'测试音色','state':'ready'}),encoding='utf-8')

                with patch.object(runtime.voice_jobs,'task',SimpleNamespace(done=lambda:False)):
                    self.assertEqual(client.post('/v1/settings/reset').status_code,400)
                self.assertEqual(client.get('/v1/state').json()['settings']['model'],'configured-model')
                response=client.post('/v1/settings/reset')
                self.assertEqual(response.status_code,200)
                state=response.json()
                self.assertEqual(state['settings'],Settings().model_dump())
                self.assertEqual({role['id'] for role in state['roles']},{'default',BUILTIN_DOUBAO,other})
                self.assertTrue(all(role['voice']==Voice().model_dump() for role in state['roles']))
                self.assertEqual(state['roles'][0]['wake_words'],['原来的唤醒词'])
                self.assertFalse(state['auto_memory'])
                self.assertEqual(client.get('/v1/history/default').json()[0]['content'],'保留的聊天记录')
                self.assertEqual(client.get('/v1/memory-graph').json()['records'][0]['content'],'保留的记忆')

                status=client.get('/v1/tts/status').json()
                self.assertEqual(status['engines'],{})
                self.assertEqual(status['voices'][0]['name'],'测试音色')
                self.assertFalse(any(item['cached'] or item['active'] for item in status['packages']))
                self.assertEqual(len(list(runtime.data.glob('voice-package-backups/*/tts/active.json'))),1)
                self.assertEqual(len(list(runtime.data.glob('voice-package-backups/*/asr/active.json'))),1)
                self.assertEqual(client.put('/v1/tts/packages/breeze',json={'sha256':selections['funasr']}).status_code,400)

    def test_chat_backup_restores_all_messages_to_the_selected_role_once(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            runtime=app.state.runtime
            with TestClient(app) as client:
                self.assertEqual(client.get('/v1/backups/chat/default').status_code,401)
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                peer=client.post('/v1/roles',json={'name':'另一位角色'}).json()['id']
                for number in range(30):
                    runtime.append('default','user',f'原消息 {number:02}')
                runtime.append(peer,'assistant','已有消息')
                archive=client.get('/v1/backups/chat/default')
                self.assertIn('attachment;',archive.headers['content-disposition'])
                self.assertEqual(len(archive.json()['messages']),30)
                target='/v1/backups/chat/'+peer
                self.assertEqual(client.post(target,content=archive.content).json(),{'added':30,'skipped':0})
                self.assertEqual(client.post(target,content=archive.content).json(),{'added':0,'skipped':30})
                history='/v1/history/'+peer+'/page'
                latest=client.get(history).json()
                self.assertEqual(len(latest),24)
                self.assertEqual(latest[-1]['content'],'已有消息')
                earlier=client.get(history,params={'before':latest[0]['id']}).json()
                self.assertEqual([row['content'] for row in earlier],[f'原消息 {n:02}' for n in range(7)])
                invalid=archive.json()
                invalid['messages'][-1]['content']='密码 fixture'
                self.assertEqual(client.post(target,json=invalid).status_code,400)
                self.assertEqual(len(client.get(target).json()['messages']),31)
                self.assertIn(client.post('/v1/duet',json={}).status_code,(404,405))

    def test_memory_backup_keeps_original_text_and_merges_without_overwriting(self):
        with tempfile.TemporaryDirectory() as temporary:
            source=create_app(data=Path(temporary)/'source')
            with TestClient(source) as client:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                runtime=source.state.runtime
                text='记住，我在整理离线档案。'
                message=runtime.append('default','user',text)
                runtime.memory.extract('primary',text,'desktop',source_ref=message)
                runtime.memory.write('primary','profile','备份里的称呼',key='name')
                archive=client.get('/v1/backups/memory')

            target=create_app(data=Path(temporary)/'target')
            with TestClient(target) as client:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                runtime=target.state.runtime
                runtime.memory.write('primary','profile','本地的称呼',key='name')
                path='/v1/backups/memory'
                self.assertEqual(client.post(path,content=b'{}').status_code,400)
                self.assertEqual(client.post(path,content=archive.content).json(),{'added':1,'skipped':1})
                self.assertEqual(client.post(path,content=archive.content).json(),{'added':0,'skipped':2})
                records=client.get('/v1/memory-graph').json()['records']
                self.assertEqual({row['content'] for row in records},{'我在整理离线档案。','本地的称呼'})
                self.assertEqual(next(row['original'] for row in records if row['type']=='fact'),text)
                self.assertEqual(client.get('/v1/history/default').json(),[])
                self.assertEqual(runtime.memory.retrieve('primary','离线档案')[0]['content'],'我在整理离线档案。')

    def test_animation_categories_and_playback_only_reach_the_selected_visible_role(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            runtime=app.state.runtime
            clip={'id':'click/test','file':'videos/click/test.webm','label':'挥手','category':'click'}
            with TestClient(app) as client, patch.object(runtime.animations,'dsh_clips',return_value=[clip.copy()]):
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                primary=runtime.role('default')
                primary.animation_ids=[clip['id']]
                runtime.set_roles([primary])
                peer=client.post('/v1/roles',json={'name':'豆包'}).json()
                created=client.post('/v1/animations/categories',json={'label':'演出'})
                self.assertEqual(created.status_code,200)
                category=created.json()['id']
                self.assertEqual(client.post('/v1/animations/categories',json={'label':'演出'}).status_code,400)
                target={'role_id':'default','clip_id':clip['id']}
                edit={**target,'label':clip['label'],'category':category}
                self.assertEqual(client.put('/v1/animations',json=edit).status_code,200)
                available=client.get('/v1/animations/playback').json()
                self.assertEqual(available['categories'][category],'演出')
                self.assertEqual(available['roles'][0]['clips'],[{'id':clip['id'],'label':'挥手','category':category}])
                self.assertFalse(available['roles'][1]['clips'])
                with client.websocket_connect('/v1/events?role_id=default') as pet, client.websocket_connect('/v1/events?role_id='+peer['id']) as other:
                    pet.receive_json()
                    other.receive_json()
                    self.assertEqual(client.post('/v1/animations/playback',json=target).status_code,200)
                    event=pet.receive_json()
                    self.assertEqual(event['type'],'animation.play')
                    self.assertEqual(event['payload']['clip']['id'],clip['id'])
                    client.portal.call(runtime.frame,peer['id'],'idle')
                    self.assertEqual(other.receive_json()['type'],'frame')
                self.assertEqual(client.post('/v1/animations/playback',json={**target,'role_id':peer['id']}).status_code,400)
                self.assertEqual(client.put('/v1/animations',json={**edit,'enabled':False}).status_code,200)
                self.assertEqual(client.post('/v1/animations/playback',json=target).status_code,400)

    def test_deepseek_balance_uses_the_configured_provider(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            provider=app.state.runtime.provider
            payload={'is_available':True,'balance_infos':[{'currency':'CNY','total_balance':'12.34','granted_balance':'0'}]}
            with TestClient(app) as client, patch.object(provider,'key',return_value='fixture'), patch(
                    'services.agent.providers.deepseek.httpx.AsyncClient') as transport:
                remote=transport.return_value.__aenter__.return_value
                remote.get.return_value=Response(200,json=payload)
                self.assertEqual(client.get('/v1/deepseek/balance').status_code,401)
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                result=client.get('/v1/deepseek/balance')
                self.assertEqual(result.json(),{'is_available':True,'balance_infos':[{'currency':'CNY','total_balance':'12.34'}]})
                remote.get.assert_awaited_once_with('https://api.deepseek.com/user/balance',headers={'Authorization':'Bearer fixture'})
                remote.get.return_value=Response(401)
                self.assertEqual(client.get('/v1/deepseek/balance').status_code,502)

    def test_legacy_speech_settings_use_the_project_installation(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            runtime=app.state.runtime
            runtime.db.set('settings',{'asr_backend':'whisper','asr_root':'old','whisper_path':'old','asr_hotwords':['小肥鱼']})
            self.assertEqual(runtime.settings().asr_hotwords,['小肥鱼'])
            self.assertNotIn('asr_root',runtime.settings().model_dump())
            runtime.db.close()

    def test_role_creation_and_isolated_snapshot(self):
        with tempfile.TemporaryDirectory() as temporary, TestClient(create_app(data=temporary)) as client:
            self.assertEqual(client.get('/v1/state').status_code, 401)
            self.assertEqual(client.get('/v1/session', headers={
                'X-Pet-Client': 'desktop', 'Origin': 'https://example.com'}).status_code, 403)
            self.assertEqual(client.get('/v1/session', headers={'X-Pet-Client':'desktop'}).status_code, 200)
            response = client.post('/v1/roles', json={'name':'测试伙伴'})
            self.assertEqual(response.status_code, 200, response.text)
            role = response.json()
            with client.websocket_connect('/v1/events?role_id='+role['id']) as socket:
                view = socket.receive_json()['payload']
                self.assertNotIn('settings', view)
                self.assertEqual([item['name'] for item in view['roles']], ['测试伙伴'])
            self.assertEqual(client.delete('/v1/roles/'+role['id']).status_code, 200)
            self.assertEqual(len(client.get('/v1/state').json()['roles']), 2)

    def test_voice_defaults_and_long_conversation_follow_role(self):
        with tempfile.TemporaryDirectory() as temporary, TestClient(create_app(data=temporary)) as client:
            client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
            initial=client.get('/v1/state').json()
            self.assertNotIn('demo', initial['settings'])
            self.assertEqual(initial['roles'][0]['voice']['edge_name'], 'zh-CN-XiaoyiNeural')
            other=client.post('/v1/roles',json={'name':'另一个角色'}).json()
            self.assertEqual(other['voice']['provider'], 'edge')
            path='/v1/asr/conversation/'
            self.assertEqual(client.put(path+'default',json={'enabled':True}).json()['role_id'], 'default')
            self.assertEqual(client.put(path+other['id'],json={'enabled':True}).json()['role_id'],other['id'])
            snapshot=client.get('/v1/state').json()
            self.assertEqual(snapshot['frames']['default']['phase'],'idle')
            self.assertEqual(snapshot['frames'][other['id']]['phase'],'listening')
            self.assertIsNone(client.put(path+other['id'],json={'enabled':False}).json()['role_id'])

    def test_asr_alias_wakes_role_and_voice_choices_use_local_defaults(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            asr=app.state.runtime.asr
            runtime=app.state.runtime
            async def finish_reply():
                await runtime.task
            with TestClient(app) as client, patch.object(asr,'transcribe_microphone') as transcribe, patch.object(
                    runtime,'speak',new_callable=AsyncMock):
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                for spoken,wakes in (('我想起了小飞鱼游过海。',False),('喂，小·飞鱼。',True)):
                    transcribe.return_value={'text':spoken}
                    result=client.post('/v1/asr',content=bytes(6400)).json()
                    self.assertEqual(result['listening'],wakes)
                self.assertEqual(result['text'],'')
                client.portal.call(finish_reply)
                state=client.get('/v1/state').json()
                self.assertEqual(state['active_role'],'default')
                self.assertFalse(state['single_turn'])
                self.assertEqual(state['frames']['default']['phase'],'listening')
                for engine in ('remote_gpt_sovits','auto'):
                    self.assertEqual(client.post('/v1/tts/preview',json={'engine':engine,'text':'你好'}).status_code,422)
                role=state['roles'][0]
                role['voice']['provider']='auto'
                self.assertEqual(client.put('/v1/roles',json=role).json()['voice']['provider'],'edge')

    def test_microphone_rejects_environmental_noise_before_transcription(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            asr=app.state.runtime.asr
            with TestClient(app) as client, patch.object(asr,'transcribe') as transcribe:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                rng=np.random.default_rng(52)
                seconds=np.arange(32000)/16000
                audio=(.06*np.sin(2*np.pi*92*seconds)+rng.normal(0,.012,len(seconds))).astype('<f4')
                audio[7000:7100]+=.22
                audio[17200:17250]-=.22
                result=client.post('/v1/asr',content=audio.tobytes())
                self.assertEqual(result.json(),{'text':''})
                transcribe.assert_not_called()
                self.assertEqual(client.get('/v1/state').json()['asr_history'],[])

    def test_bare_wake_acknowledges_and_opens_long_conversation_while_inline_wake_is_one_turn(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            runtime=app.state.runtime
            async def hold_reply(*args, **kwargs):
                await asyncio.Event().wait()
            with TestClient(app) as client, patch.object(runtime.asr,'transcribe_microphone') as asr, patch.object(
                    runtime,'chat',new_callable=AsyncMock) as chat, patch.object(
                    runtime,'speak',side_effect=hold_reply) as speak:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                def say(text):
                    asr.return_value={'text':text}
                    return client.post('/v1/asr',content=bytes(6400)).json()
                self.assertFalse(say('小肥鱼，晚上好')['listening'])
                chat.assert_awaited_once_with('default','晚上好')
                self.assertFalse(say('你还在吗')['listening'])
                speak.assert_not_called()
                self.assertTrue(say('小肥鱼')['listening'])
                self.assertFalse(client.get('/v1/state').json()['single_turn'])
                self.assertGreater(runtime.active_until-time.monotonic(),10)
                self.assertEqual(say('小鱼在呢'), {'text':''})
                self.assertEqual(asr.call_count,3)
                client.portal.call(runtime.stop)
                speak.assert_awaited_once_with('default','小鱼在呢',wake_reply=True)
                self.assertTrue(say('讲个笑话')['listening'])
                chat.assert_awaited_with('default','讲个笑话')
                self.assertTrue(say('小肥鱼，再说一个')['listening'])
                chat.assert_awaited_with('default','再说一个')
                client.put('/v1/asr/conversation/default',json={'enabled':False})
                self.assertFalse(say('刚才说了什么')['listening'])

    def test_proactive_role_obeys_frequency_and_uses_existing_dialogue(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            runtime=app.state.runtime
            with TestClient(app) as client, patch.object(runtime.provider,'key',return_value='fixture'), patch.object(
                    runtime,'generate',AsyncMock(return_value='今天有什么新鲜事？')) as generate, patch.object(
                    runtime,'speak',new_callable=AsyncMock) as speak:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                role=client.get('/v1/state').json()['roles'][0]
                self.assertFalse(role['proactive_enabled'])
                self.assertEqual(client.put('/v1/roles',json={**role,'proactive_enabled':True,'proactive_minutes':0}).status_code,422)
                client.put('/v1/roles',json={**role,'proactive_enabled':True,'proactive_minutes':1})
                runtime.console_clients=1
                with patch('services.mvp.runtime.random.uniform',return_value=.8):
                    client.portal.call(runtime.tick_proactive)
                    self.assertGreater(runtime.proactive_due['default'][1]-time.monotonic(),47)
                    self.assertLess(runtime.proactive_due['default'][1]-time.monotonic(),49)
                    runtime.proactive_idle_since=time.monotonic()-61
                    runtime.proactive_schedule_anchor=runtime.proactive_idle_since
                    runtime.proactive_due['default']=(60,time.monotonic()-1)
                    runtime.paused=True
                    client.portal.call(runtime.tick_proactive)
                    generate.assert_not_called()
                    runtime.paused=False
                    client.portal.call(runtime.speech_activity)
                    client.portal.call(runtime.tick_proactive)
                    generate.assert_not_called()
                    runtime.proactive_speech_until=0
                    client.portal.call(runtime.tick_proactive)
                    self.assertEqual(client.get('/v1/history/default').json(),[{'role':'assistant','content':'今天有什么新鲜事？'}])
                    self.assertTrue(generate.await_args.kwargs['proactive'])
                    speak.assert_awaited_once_with('default','今天有什么新鲜事？')
                    client.portal.call(runtime.tick_proactive)
                    generate.assert_awaited_once()

    def test_schedule_persists_for_console_and_pet(self):
        with tempfile.TemporaryDirectory() as temporary, TestClient(create_app(data=temporary)) as client:
            client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
            state=client.get('/v1/state').json()
            settings=state['settings']
            settings['appearance']={'mode':'schedule','dark_from':'19:30','dark_until':'06:15'}
            self.assertEqual(client.put('/v1/settings',json=settings).status_code,200)
            with client.websocket_connect('/v1/events?role_id=default') as socket:
                self.assertEqual(socket.receive_json()['payload']['appearance'],settings['appearance'])
            settings['appearance']['dark_until']='19:30'
            self.assertEqual(client.put('/v1/settings',json=settings).status_code,422)

    def test_persona_skill_returns_a_draft_without_saving(self):
        with tempfile.TemporaryDirectory() as temporary:
            app=create_app(data=temporary)
            provider=app.state.runtime.provider
            with TestClient(app) as client, patch.object(provider,'key',return_value='configured'), patch.object(
                    provider,'chat',AsyncMock(return_value=SimpleNamespace(text='耐心回应，回答带一点俏皮。'))) as chat:
                client.get('/v1/session',headers={'X-Pet-Client':'desktop'})
                payload={'name':'小肥鱼','brief':'耐心俏皮'}
                response=client.post('/v1/persona/optimize',json=payload)
                self.assertEqual(response.json()['persona'],'耐心回应，回答带一点俏皮。')
                self.assertIn('耐心俏皮',chat.await_args.args[0][-1]['content'])
                current=client.get('/v1/state').json()['roles'][0]['persona']['identity']['role']
                self.assertNotEqual(current,response.json()['persona'])
                self.assertEqual(client.post('/v1/persona/optimize',json={**payload,'brief':'我的密码是一个秘密'}).status_code,400)
                self.assertEqual(chat.await_count,1)
