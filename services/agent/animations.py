import copy
import hashlib
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4
from zipfile import BadZipFile, ZipFile


MAX_UPLOAD = 64 * 1024 * 1024
MAX_DSH_PACK = 256 * 1024 * 1024
DSH_DOWNLOAD_URL = 'https://codeload.github.com/MerZlin/dsh-pet-indesktop/zip/34d810b1eadd98d00e7cb9b3b51428a45b5bf03e'


class AnimationLibrary:
    def __init__(self, root, data, db):
        public = Path(root) / 'apps/desktop/public/pet-assets'
        self.assets = public if public.is_dir() else Path(root) / 'apps/desktop/dist/pet-assets'
        self.uploads = Path(data) / 'animations'
        self.dsh = Path(data) / 'dsh-pet'
        self.bundled_dsh = Path(root) / 'resources/dsh-pet'
        self.bundled_roles = Path(root) / 'resources/default-roles'
        try:
            self.builtin_catalog = json.loads((self.bundled_roles/'manifest.json').read_text('utf-8'))
        except FileNotFoundError:
            self.builtin_catalog = {'roles': {}, 'clips': []}
        self.db = db

    def dsh_manifest(self):
        return json.loads((self.assets / 'upstream-shenshen/manifest.json').read_text(encoding='utf-8'))

    def dsh_clips(self):
        clips = []
        for clip in self.dsh_manifest()['clips']:
            try:
                self.dsh_source(clip['file'])
            except ValueError:
                continue
            clips.append(clip)
        return clips

    def builtin_clips(self):
        return [clip for clip in self.builtin_catalog['clips'] if (self.bundled_roles/clip['file']).is_file()]

    def state(self):
        return self.db.get('animation_library', {'groups': {}, 'clips': {}, 'imports': []})

    def config(self):
        return json.loads((self.assets / 'animation-config.json').read_text(encoding='utf-8'))

    def snapshot(self):
        manifest = self.dsh_manifest()
        manifest['clips'] = [*self.dsh_clips(), *self.builtin_clips()]
        config = self.config()
        saved = self.state()
        config['categories'].update(saved['groups'])
        config['categories'] = {k: v for k, v in config['categories'].items() if v is not None}
        config['categories']['ungrouped'] = '未分组'
        manifest['clips'].extend(copy.deepcopy(saved['imports']))
        for clip in manifest['clips']:
            clip.update(saved['clips'].get(clip['id'], {}))
            clip.setdefault('enabled', True)
            if clip['category'] not in config['categories']:
                clip['category'] = 'ungrouped'
        return {'manifest': manifest, 'config': config}

    def source(self, clip_id):
        clips = self.snapshot()['manifest']['clips']
        clip = next((c for c in clips if c['id'] == clip_id), None)
        if clip is None:
            raise ValueError('动画不存在。')
        imported = next((c for c in self.state()['imports'] if c['id'] == clip_id), None)
        if imported is None:
            return self.dsh_source(clip['file'])
        path = (self.uploads / Path(clip['file']).name).resolve()
        if not path.is_relative_to(self.uploads.resolve()) or not path.is_file():
            raise ValueError('动画源文件不存在或路径无效。')
        return path

    def dsh_source(self, file):
        relative=Path(file)
        if relative.parts[:1]!=('videos',) or relative.suffix.lower()!='.webm':
            raise ValueError('动画来源无效。')
        directories = (self.bundled_roles,) if relative.parts[:2] == ('videos','builtin') else (self.dsh, self.bundled_dsh)
        for directory in directories:
            target=(directory/relative).resolve()
            if target.is_relative_to(directory.resolve()) and target.is_file():
                return target
        raise ValueError('动画源文件不存在。')

    def group(self, label, group_id=None):
        label = label.strip()
        if not label or len(label) > 50:
            raise ValueError('分组名称需为 1–50 个字符。')
        groups = self.snapshot()['config']['categories']
        if group_id is not None and group_id not in groups:
            raise ValueError('分组不存在。')
        if group_id == 'ungrouped':
            raise ValueError('未分组为保留分组。')
        if any(name == label and key != group_id for key, name in groups.items()):
            raise ValueError('分组名称已存在。')
        saved = self.state()
        identifier = group_id or 'g_' + uuid4().hex
        saved['groups'][identifier] = label
        self.db.set('animation_library', saved)
        return identifier

    def delete_group(self, group_id):
        snapshot = self.snapshot()
        if group_id == 'ungrouped' or group_id not in snapshot['config']['categories']:
            raise ValueError('不能删除此分组。')
        saved = self.state()
        for clip in snapshot['manifest']['clips']:
            if clip['category'] == group_id:
                saved['clips'].setdefault(clip['id'], {})['category'] = 'ungrouped'
        saved['groups'][group_id] = None
        self.db.set('animation_library', saved)

    def update_clip(self, clip_id, changes):
        snapshot = self.snapshot()
        clips = snapshot['manifest']['clips']
        if not any(c['id'] == clip_id for c in clips):
            raise ValueError('动画不存在。')
        if 'category' in changes and changes['category'] not in snapshot['config']['categories']:
            raise ValueError('目标分组不存在。')
        saved = self.state()
        saved['clips'].setdefault(clip_id, {}).update(changes)
        self.db.set('animation_library', saved)

    def import_clip(self, raw, filename, label, category):
        suffix = Path(filename).suffix.lower()
        if suffix not in {'.webm', '.mp4'} or not raw or len(raw) > MAX_UPLOAD:
            raise ValueError('请上传 64 MB 以内的 WebM 或 MP4 视频。')
        label = label.strip() or Path(filename).stem
        if not label or len(label) > 100:
            raise ValueError('动画名称需为 1–100 个字符。')
        identifier = uuid4().hex
        self.uploads.mkdir(parents=True, exist_ok=True)
        path = self.uploads / (identifier + suffix)
        path.write_bytes(raw)
        try:
            import av
            with av.open(str(path)) as video:
                if not video.streams.video:
                    raise ValueError('文件不包含视频轨道。')
                stream = video.streams.video[0]
                container = video.format.name
                codec = stream.codec_context.name
                if not ((suffix=='.webm' and 'webm' in container and codec in {'vp8','vp9'}) or
                        (suffix=='.mp4' and 'mp4' in container and codec=='h264')):
                    raise ValueError('请使用 VP8 / VP9 WebM，或 H.264 MP4 编码。')
                width, height = stream.codec_context.width, stream.codec_context.height
                fps = float(stream.average_rate or 0)
                if not 0 < width <= 2048 or not 0 < height <= 2048 or not math.isfinite(fps) or not 1 <= fps <= 120:
                    raise ValueError('视频需在 2048×2048 以内，帧率为 1–120 FPS。')
                frames, last_time = 0, 0.0
                for frame in video.decode(stream):
                    frames += 1
                    last_time = max(last_time, float(frame.time or 0))
                    if frames > 3600 or last_time > 120:
                        raise ValueError('单段动画最多 120 秒、3600 帧。')
                if not frames:
                    raise ValueError('视频没有可解码的帧。')
                duration = max(last_time + 1 / fps, frames / fps)
                if duration > 120:
                    raise ValueError('单段动画最多 120 秒。')
            clip = dict(id='custom/' + identifier, label=label, category=category,
                        file='videos/custom/' + path.name, fps=fps, frames=frames,
                        duration=duration, width=width, height=height,
                        sha256=hashlib.sha256(raw).hexdigest(), enabled=True)
            return clip
        except Exception as exc:
            path.unlink(missing_ok=True)
            if isinstance(exc, ValueError):
                raise
            raise ValueError('视频解析失败，请检查文件编码或重新导出为 WebM / MP4。') from None

    def register_import(self, clip):
        try:
            if clip['category'] not in self.snapshot()['config']['categories']:
                raise ValueError('目标分组不存在。')
            saved = self.state()
            saved['imports'].append(clip)
            self.db.set('animation_library', saved)
        except Exception:
            (self.uploads / Path(clip['file']).name).unlink(missing_ok=True)
            raise

    def import_dsh_pack(self, source, existing_hashes):
        source.seek(0, 2)
        if source.tell() > MAX_DSH_PACK:
            raise ValueError('完整动画 ZIP 不能超过 256 MB。')
        source.seek(0)
        expected = {clip['file']:clip for clip in self.dsh_manifest()['clips']}
        if not expected:
            raise ValueError('当前程序的动画清单不可用。')
        self.uploads.mkdir(parents=True, exist_ok=True)
        additions = []
        try:
            with ZipFile(source) as archive, TemporaryDirectory(prefix='.dsh-import-',dir=self.uploads) as staging:
                members = {}
                for entry in archive.infolist():
                    name = entry.filename.split('/assets/characters/shenshen/',1)[-1].removeprefix('assets/characters/shenshen/')
                    if name not in expected:
                        continue
                    if name in members or not 0 < entry.file_size <= MAX_UPLOAD:
                        raise ValueError('动画 ZIP 中有重复或无效的文件。')
                    members[name] = entry
                if set(members) != set(expected) or sum(entry.file_size for entry in members.values()) > MAX_DSH_PACK:
                    raise ValueError('动画 ZIP 不完整，请重新下载页面提供的完整动画包。')

                for name, clip in expected.items():
                    payload = archive.read(members[name])
                    digest = clip['sha256']
                    if hashlib.sha256(payload).hexdigest() != digest:
                        raise ValueError(f'动画校验未通过：{clip["label"]}。请重新下载完整 ZIP。')
                    if digest in existing_hashes:
                        continue
                    existing_hashes.add(digest)
                    filename=f'dsh-{digest}.webm'
                    (Path(staging)/filename).write_bytes(payload)
                    additions.append({**clip, 'id':'custom/'+uuid4().hex, 'file':'videos/custom/'+filename, 'enabled':True})

                # Publish only after every member has been verified. Files use content-based names for safe retries.
                for clip in additions:
                    filename=Path(clip['file']).name
                    target=self.uploads/filename
                    if target.is_file() and not target.is_symlink():
                        with target.open('rb') as installed:
                            if hashlib.file_digest(installed,'sha256').hexdigest()==clip['sha256']:
                                continue
                    (Path(staging)/filename).replace(target)
        except (BadZipFile, OSError, RuntimeError, NotImplementedError) as error:
            raise ValueError('无法读取或解压动画 ZIP，请检查文件和可用磁盘空间。') from error
        return additions
