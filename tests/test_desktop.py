import hashlib
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from fastapi.testclient import TestClient

from services.mvp.app import create_app
from services.mvp.bundles import CancelledImport, install_archive


class OfflineImportTests(unittest.TestCase):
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
            with self.assertRaises(CancelledImport):
                self.import_payload(root, cancelled=lambda: True)
            self.assertEqual(list(root.rglob('.verified')), [])


class DesktopApiTests(unittest.TestCase):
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
            self.assertEqual(len(client.get('/v1/state').json()['roles']), 1)
