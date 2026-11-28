import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4


def now():
    return datetime.now(timezone.utc).isoformat()


def uid():
    return str(uuid4())


class Database:
    def __init__(self, path):
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute('PRAGMA journal_mode=WAL')
        self.conn.execute('PRAGMA foreign_keys=ON')
        version = self.conn.execute('PRAGMA user_version').fetchone()[0]
        if version > 1:
            raise RuntimeError('数据库版本高于当前程序，请使用新版；数据未修改。')
        if version == 0:
            backup = sqlite3.connect(str(path) + '.pre-migration.bak')
            self.conn.backup(backup)
            backup.close()
            self.conn.executescript('''
            BEGIN;
            CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE persons(id TEXT PRIMARY KEY, display_name TEXT, relation_type TEXT);
            CREATE TABLE identities(channel TEXT, external_id TEXT, person_id TEXT REFERENCES persons(id), PRIMARY KEY(channel,external_id));
            CREATE TABLE conversations(id TEXT PRIMARY KEY, channel TEXT, person_id TEXT, started_at TEXT);
            CREATE TABLE messages(id TEXT PRIMARY KEY, conversation_id TEXT, role TEXT, content TEXT, modality TEXT, created_at TEXT);
            CREATE INDEX messages_conversation ON messages(conversation_id,created_at);
            CREATE TABLE memory_records(id TEXT PRIMARY KEY, person_id TEXT, type TEXT, key TEXT, content TEXT, structured_data TEXT, confidence REAL, importance REAL, source TEXT, source_ref TEXT, created_at TEXT, updated_at TEXT, expires_at TEXT, status TEXT, embedding_ref TEXT);
            CREATE INDEX memories_person ON memory_records(person_id,status,key);
            CREATE VIRTUAL TABLE memory_fts USING fts5(id UNINDEXED,content,tokenize='trigram');
            CREATE TRIGGER memory_insert AFTER INSERT ON memory_records BEGIN INSERT INTO memory_fts(id,content) VALUES(new.id,new.content); END;
            CREATE TRIGGER memory_update AFTER UPDATE OF content ON memory_records BEGIN DELETE FROM memory_fts WHERE id=old.id; INSERT INTO memory_fts(id,content) VALUES(new.id,new.content); END;
            CREATE TABLE persona_profiles(id TEXT PRIMARY KEY, profile TEXT);
            CREATE TABLE emotion_state(id TEXT PRIMARY KEY, emotion TEXT, intensity REAL, expires_at TEXT);
            CREATE TABLE provider_accounts(provider_id TEXT PRIMARY KEY, auth_ref TEXT, enabled INTEGER);
            CREATE TABLE provider_usage_cache(provider_id TEXT PRIMARY KEY, snapshot TEXT, fetched_at TEXT);
            CREATE TABLE plugins(id TEXT PRIMARY KEY, version TEXT, enabled INTEGER, manifest TEXT);
            CREATE TABLE plugin_permissions(plugin_id TEXT, permission TEXT, state TEXT, PRIMARY KEY(plugin_id,permission));
            CREATE TABLE events(event_id TEXT PRIMARY KEY,type TEXT,source TEXT,timestamp TEXT,correlation_id TEXT,payload_ref TEXT);
            CREATE TABLE tasks(id TEXT PRIMARY KEY,status TEXT,provider TEXT,parent_task_id TEXT,created_at TEXT);
            CREATE TABLE tool_calls(id TEXT PRIMARY KEY,tool TEXT,args_hash TEXT,permission TEXT,result TEXT,source TEXT,external_id TEXT,created_at TEXT);
            CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT,status TEXT,metadata TEXT);
            CREATE TABLE permission_requests(id TEXT PRIMARY KEY,body TEXT,status TEXT,created_at TEXT);
            CREATE TABLE drafts(id TEXT PRIMARY KEY,person_id TEXT,content TEXT,status TEXT,created_at TEXT);
            PRAGMA user_version=1;
            COMMIT;
            ''')
        if not self.get('owner_id'):
            owner = uid()
            self.execute('INSERT INTO persons VALUES(?,?,?)', (owner, '主人', 'owner'))
            self.set('owner_id', owner)

    def execute(self, sql, params=()):
        with self.conn:
            return self.conn.execute(sql, params)

    def rows(self, sql, params=()):
        return [dict(row) for row in self.conn.execute(sql, params).fetchall()]

    def get(self, key, default=None):
        row = self.conn.execute('SELECT value FROM settings WHERE key=?', (key,)).fetchone()
        return json.loads(row[0]) if row else default

    def set(self, key, value):
        self.execute('INSERT OR REPLACE INTO settings VALUES(?,?)', (key, json.dumps(value, ensure_ascii=False)))

    def set_many(self, values):
        with self.conn:
            self.conn.executemany('INSERT OR REPLACE INTO settings VALUES(?,?)',
                                  ((key,json.dumps(value,ensure_ascii=False)) for key,value in values.items()))

    def close(self):
        self.conn.close()
