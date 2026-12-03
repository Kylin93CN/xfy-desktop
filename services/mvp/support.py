"""Explicit diagnostic uploads and HTTPS release checks."""

import json
import os
from pathlib import Path
import re
from typing import Literal
from urllib.parse import urlsplit

import httpx
from pydantic import Field, field_validator

from services.diagnostics import COMPONENTS, REASONS, RECENT_KEY, RECENT_LIMIT
from .bundles import read_json
from .models import StrictModel

MAX_REPLY = 16 * 1024
MAX_LOG_TAIL = 128 * 1024
EVENTS = {
    'dialogue_errors': ('Dialogue failed', 'DIALOGUE_FAILED'),
    'voice_import_errors': ('Local import failed', 'VOICE_IMPORT_FAILED'),
    'voice_train_errors': ('Local train failed', 'VOICE_TRAIN_FAILED'),
    'http_errors': ('Exception in ASGI application', 'SERVICE_HTTP_ERROR'),
}
CONFIG = Path(__file__).with_name('support_config.json')
ERROR_CODES = read_json(Path(__file__).with_name('diagnostic_codes.json'), {})
CODE_MARKER = re.compile(r'\[XFY_DIAGNOSTIC=([A-Z_]+)\]$')


class DiagnosticReason(StrictModel):
    code: str = Field(max_length=64)
    component: Literal['mic', 'funasr', 'breeze', 'sovits', 'voice']

    @field_validator('code')
    @classmethod
    def known_reason(cls, code):
        if code not in REASONS:raise ValueError('诊断报告含未知原因。')
        return code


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
    error_codes: list[str] = Field(default_factory=list, max_length=8)
    reasons: list[DiagnosticReason] = Field(default_factory=list, max_length=RECENT_LIMIT)

    @field_validator('error_codes')
    @classmethod
    def known_error_codes(cls, codes):
        if any(code not in ERROR_CODES for code in codes):
            raise ValueError('诊断报告含未知错误码。')
        return list(dict.fromkeys(codes))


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
    override = os.getenv(variable)
    if override:
        try:
            parsed = urlsplit(override)
            if parsed.scheme == 'http' and parsed.hostname == '127.0.0.1' and parsed.username is None:
                return override
        except ValueError:
            return ''
    value = override or read_json(CONFIG, {}).get(name, '')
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


async def check_updates(root, *, current=None, x86=False):
    url = setting('update_url', 'XFY_UPDATE_URL')
    if not url:
        raise ValueError('在线更新地址尚未配置。')
    try:
        release = Release.model_validate(await request_json('GET', url))
    except (httpx.HTTPError, ValueError) as error:
        raise ValueError('无法读取在线版本，请稍后重试。') from error
    current = current or app_version(root)
    available = tuple(map(int, release.version.split('.'))) > tuple(map(int, current.split('.')))
    download = release_link(release.url)
    if x86 and available:
        download = f'https://github.com/Kylin93CN/xfy-desktop/releases/tag/v{release.version}'
    return {'current': current, 'latest': release.version, 'available': available,
            'notes': release.notes, 'url': download}


def log_tail(path):
    try:
        with path.open('rb') as file:
            file.seek(max(0, file.seek(0, 2) - MAX_LOG_TAIL))
            return file.read(MAX_LOG_TAIL).decode('utf-8', errors='replace')
    except OSError:
        return ''


def recent_error_codes(raw):
    codes = []
    for line in reversed(raw.splitlines()):
        match = CODE_MARKER.search(line)
        code = match.group(1) if match else next((value for phrase, value in EVENTS.values() if phrase in line), None)
        if code in ERROR_CODES and code not in codes:
            codes.append(code)
            if len(codes) == 8:
                break
    return codes


def preview(runtime):
    status = runtime.voice_jobs.status()
    job = status['job'] or {}
    raw = log_tail(runtime.root/'.runtime/backend.log')
    report = DiagnosticReport(version=app_version(runtime.root), asr_available=status['asr_installed'],
        voice_engines=sorted(status['engines']), running_engine=status['running'], voice_job=job.get('kind'),
        voice_job_state=job.get('state'), checksum_warning=bool(job.get('warning')),
        error_codes=recent_error_codes(raw), reasons=runtime.db.get(RECENT_KEY,[]),
        **{key:raw.count(phrase) for key, (phrase, _) in EVENTS.items()})
    reasons = [{'code':item.code, 'component':COMPONENTS[item.component], **REASONS[item.code]} for item in report.reasons]
    return {'report':report.model_dump(), 'reasons':reasons,
            'upload_available':bool(setting('diagnostics_url','XFY_DIAGNOSTICS_URL'))}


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
