"""Portable local archives for conversations and the primary role's memories."""

import json
from datetime import datetime, timezone
from typing import Literal
from uuid import NAMESPACE_URL, UUID, uuid5

from fastapi import Request
from fastapi.responses import JSONResponse
from pydantic import AwareDatetime, Field, ValidationError

from services.agent.memory.service import SECRET, TYPES, safe_text

from .memory_graph import memory_originals
from .models import StrictModel

MAX_BACKUP_BYTES = 64 * 1024 * 1024


class Backup(StrictModel):
    version: Literal[1]


class Message(StrictModel):
    id: UUID
    role: Literal['user', 'assistant']
    content: str = Field(min_length=1, max_length=3000)
    modality: str = Field(max_length=48)
    created_at: AwareDatetime


class ChatBackup(Backup):
    kind: Literal['xfy-chat']
    role_id: str = Field(min_length=1, max_length=80)
    role_name: str = Field(min_length=1, max_length=80)
    messages: list[Message]


class MemoryRecord(StrictModel):
    id: UUID
    type: str
    key: str | None = Field(max_length=160)
    content: str = Field(min_length=1, max_length=3000)
    confidence: float = Field(ge=0, le=1)
    importance: float = Field(ge=0, le=1)
    source: str = Field(max_length=48)
    source_ref: UUID | None
    original: str = Field(max_length=3000)
    created_at: AwareDatetime
    updated_at: AwareDatetime
    expires_at: AwareDatetime | None


class MemoryBackup(Backup):
    kind: Literal['xfy-memory']
    records: list[MemoryRecord]


async def read_backup(request: Request, model: type[ChatBackup] | type[MemoryBackup]):
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_BACKUP_BYTES:
            raise ValueError('备份文件超过 64 MB。')
        data.extend(chunk)
    try:
        return model.model_validate_json(data)
    except ValidationError as error:
        raise ValueError('备份格式或版本不匹配，请选择此页面导出的 JSON 文件。') from error


def download_backup(kind, payload):
    stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
    return JSONResponse({'kind': f'xfy-{kind}', 'version': 1, **payload}, headers={
        'Content-Disposition': f'attachment; filename="xfy-{kind}-{stamp}.json"',
    })


def export_chat(runtime, role):
    rows = runtime.db.rows('''SELECT id, role, content, modality, created_at FROM messages
                             WHERE conversation_id=? AND role IN ('user', 'assistant')
                             ORDER BY created_at, rowid''', (f'human:{role.id}',))
    for row in rows:
        row['content'] = safe_text(row['content'])
    return download_backup('chat', {'role_id': role.id, 'role_name': safe_text(role.persona.identity['name']), 'messages': rows})


def import_chat(runtime, role_id, backup: ChatBackup):
    if any(SECRET.search(row.content) for row in backup.messages):
        raise ValueError('备份包含可能的凭据，请移除相关内容后再导入。')
    conversation = f'human:{role_id}'
    rows = []
    for row in backup.messages:
        identifier = row.id if role_id == backup.role_id else uuid5(NAMESPACE_URL, f'xfy-chat:{role_id}:{row.id}')
        rows.append((str(identifier), conversation, row.role, row.content, row.modality,
                     row.created_at.astimezone(timezone.utc).isoformat()))
    with runtime.db.conn:
        result = runtime.db.conn.executemany('INSERT INTO messages VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING', rows)
    return {'added': result.rowcount, 'skipped': len(rows) - result.rowcount}


def export_memory(runtime):
    records = runtime.memory.list('primary')
    originals = memory_originals(runtime, records)
    fields = [field for field in MemoryRecord.model_fields if field != 'original']
    exported = []
    for row in records:
        entry = {field: row[field] for field in fields}
        entry['content'] = safe_text(row['content'])
        if row['key'] and SECRET.search(row['key']):
            entry['key'] = None
        entry['original'] = originals.get(row['id'], '')
        exported.append(entry)
    return download_backup('memory', {'records': exported})


def import_memory(runtime, backup: MemoryBackup):
    for row in backup.records:
        if row.type not in TYPES or not row.content.strip():
            raise ValueError('备份中有无效的记忆类型或空内容。')
        if any(SECRET.search(value) for value in (row.content, row.key or '', row.original)):
            raise ValueError('备份包含可能的凭据，请移除相关内容后再导入。')

    existing = {(row['type'], row['key'], '' if row['key'] else row['content'])
                for row in runtime.memory.list('primary')}
    added = 0
    now = datetime.now(timezone.utc)
    with runtime.db.conn:
        for row in backup.records:
            key = row.key.strip() if row.key else None
            key = key or None
            content = row.content.strip()
            identity = (row.type, key, '' if key else content)
            if identity in existing or (row.expires_at is not None and row.expires_at <= now):
                continue
            original = json.dumps({'original': row.original}, ensure_ascii=False) if row.original else '{}'
            result = runtime.db.conn.execute('INSERT INTO memory_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING', (
                str(row.id), 'primary', row.type, key, content, original, row.confidence, row.importance, row.source,
                str(row.source_ref) if row.source_ref else None, row.created_at.astimezone(timezone.utc).isoformat(),
                row.updated_at.astimezone(timezone.utc).isoformat(),
                row.expires_at.astimezone(timezone.utc).isoformat() if row.expires_at else None, 'active', None,
            ))
            if result.rowcount:
                existing.add(identity)
                added += 1
    return {'added': added, 'skipped': len(backup.records) - added}
