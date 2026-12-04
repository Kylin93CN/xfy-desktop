"""Structured error reasons shared by the local client and support reports."""
import json
from pathlib import Path
import time


REASONS = json.loads(Path(__file__).with_name('diagnostic_reasons.json').read_text('utf-8'))
COMPONENTS = {'mic': '麦克风', 'funasr': 'FunASR', 'breeze': 'Breeze TTS 2', 'sovits': 'GPT-SoVITS V2', 'voice': '语音包'}
RECENT_LIMIT = 8
RECENT_KEY = 'support_recent_reasons'
LATE_REASON_KEY = 'support_last_reason_time'


def reason_message(code):
    reason = REASONS[code]
    return reason['summary'] + reason['hint']


class DiagnosticFailure(ValueError):
    def __init__(self, code, message=None):
        self.code = code
        super().__init__(message or reason_message(code))


def remember_reason(db, code, component):
    if code not in REASONS or component not in COMPONENTS:
        return
    current = {'code': code, 'component': component}
    prior = db.get(RECENT_KEY, [])
    db.set(RECENT_KEY, [current, *(item for item in prior if item != current)][:RECENT_LIMIT])
    db.set(LATE_REASON_KEY, time.time())
