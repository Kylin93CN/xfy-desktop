"""Explicit diagnostic uploads and HTTPS release checks."""

import json
import os
from pathlib import Path
import re
from typing import Literal
from urllib.parse import urlsplit

import httpx
from pydantic import Field

from .bundles import read_json
from .models import StrictModel

MAX_REPLY = 16 * 1024
MAX_LOG_TAIL = 128 * 1024
EVENTS = {'dialogue': 'Dialogue failed', 'voice_import': 'Local import failed', 'voice_train': 'Local train failed',
          'http_error': 'Exception in ASGI application'}
CONFIG = Path(__file__).with_name('support_config.json')


class DiagnosticReport(StrictModel):
    schema_version: Literal[1] = 1
    version: str = Field(pattern=r'^\d{1,6}\.\d{1,6}\.\d{1,6}$')
    asr_available: bool
    voice_engines: list[Literal['breeze', 'sovits']] = Field(max_length=2)
    running_engine: Literal['breeze', 'sovits'] | None = None
    voice_job: Literal['import', 'train'] | None = None
    voice_job_state: Literal['running', 'done', 'cancelled', 'error'] | None = None
    checksum_warning: bool
    dialogue_errors: int = Field(ge=0, le=MAX_LOG_TAIL)
    voice_import_errors: int = Field(ge=0, le=MAX_LOG_TAIL)
    voice_train_errors: int = Field(ge=0, le=MAX_LOG_TAIL)
    http_errors: int = Field(ge=0, le=MAX_LOG_TAIL)


class Release(StrictModel):
    version: str = Field(pattern=r'^\d{1,6}\.\d{1,6}\.\d{1,6}$')
    notes: str = Field(default='', max_length=2000)
    url: str | None = Field(default=None, max_length=2048)


def app_version(root):
    return read_json(root/'apps/desktop/src-tauri/tauri.conf.json', {}).get('version', '0.1.0')


def https_url(value):
    try:
        parsed = urlsplit(value)
        if parsed.scheme == 'https' and parsed.hostname and parsed.username is None and parsed.password is None:
            return parsed
    except ValueError:
        pass
    return None


def setting(name, variable):
    value = os.getenv(variable) or read_json(CONFIG, {}).get(name, '')
    return value if isinstance(value, str) and https_url(value) else ''


def release_link(value):
    parsed = https_url(value or '')
    if not parsed or parsed.netloc != parsed.hostname:
        return None
    if (parsed.hostname == 'images.520ai.tech' and parsed.path.startswith('/xfy-desktop/')
        or parsed.hostname == 'github.com' and re.match(r'^/kylin93cn/xfy-desktop/releases(?:/|$)', parsed.path, re.I)):
        return value
    return None


async def request_json(method, url, *, payload=None):
    async with httpx.AsyncClient(timeout=10, follow_redirects=False) as client:
        async with client.stream(method, url, json=payload, headers={'Accept':'application/json'}) as response:
            response.raise_for_status()
            data = bytearray()
            async for chunk in response.aiter_bytes():
                if len(data) + len(chunk) > MAX_REPLY:
                    raise ValueError('服务器响应超出预期大小。')
                data.extend(chunk)
            return json.loads(data)


async def check_updates(root):
    url = setting('update_url', 'XFY_UPDATE_URL')
    if not url:
        raise ValueError('在线更新地址尚未配置。')
    try:
        release = Release.model_validate(await request_json('GET', url))
    except (httpx.HTTPError, ValueError) as error:
        raise ValueError('无法读取在线版本，请稍后重试。') from error
    current = app_version(root)
    available = tuple(map(int, release.version.split('.'))) > tuple(map(int, current.split('.')))
    return {'current': current, 'latest': release.version, 'available': available,
            'notes': release.notes, 'url': release_link(release.url)}


def log_tail(path):
    try:
        with path.open('rb') as file:
            file.seek(max(0, file.seek(0, 2) - MAX_LOG_TAIL))
            return file.read(MAX_LOG_TAIL).decode('utf-8', errors='replace')
    except OSError:
        return ''


def preview(runtime):
    status = runtime.voice_jobs.status()
    job = status['job'] or {}
    raw = log_tail(runtime.root/'.runtime/backend.log')
    report = DiagnosticReport(version=app_version(runtime.root), asr_available=status['asr_installed'],
        voice_engines=sorted(status['engines']), running_engine=status['running'], voice_job=job.get('kind'),
        voice_job_state=job.get('state'), checksum_warning=bool(job.get('warning')),
        dialogue_errors=raw.count(EVENTS['dialogue']), voice_import_errors=raw.count(EVENTS['voice_import']),
        voice_train_errors=raw.count(EVENTS['voice_train']), http_errors=raw.count(EVENTS['http_error']))
    return {'report':report.model_dump(), 'upload_available':bool(setting('diagnostics_url','XFY_DIAGNOSTICS_URL'))}


async def upload(report: DiagnosticReport):
    url = setting('diagnostics_url', 'XFY_DIAGNOSTICS_URL')
    if not url:
        raise ValueError('日志接收地址尚未配置。')
    try:
        response = await request_json('POST', url, payload=report.model_dump())
    except httpx.HTTPStatusError as error:
        if error.response.status_code == 429:
            raise ValueError('上传过于频繁，请稍后再试。') from error
        raise ValueError('日志接收服务未完成上传，请稍后重试。') from error
    except (httpx.HTTPError, ValueError) as error:
        raise ValueError('无法确认日志上传结果，请稍后重试。') from error
    receipt = response.get('id') if isinstance(response, dict) else None
    if not isinstance(receipt, str) or not re.fullmatch(r'[0-9a-f-]{36}', receipt):
        raise ValueError('日志接收服务没有返回有效编号。')
    return {'id':receipt}
