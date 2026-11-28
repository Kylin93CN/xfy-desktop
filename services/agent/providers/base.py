import asyncio
import os
import shutil
from dataclasses import dataclass
from typing import Protocol, AsyncIterator


class ProviderError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


@dataclass
class AgentResponse:
    text: str
    tool_calls: list | None = None


class LLMProvider(Protocol):
    id: str
    async def health(self) -> dict: ...
    async def list_models(self) -> list: ...
    async def chat(self, messages, tools=None) -> AgentResponse: ...
    def stream(self, messages, tools=None) -> AsyncIterator[dict]: ...
    async def usage(self) -> dict: ...
    def capabilities(self) -> dict: ...


def credential_get(name):
    import keyring
    try:
        return keyring.get_password('xfy-desktop',name)
    except Exception:
        return None


def credential_set(name, value):
    import keyring
    try:
        if value:
            keyring.set_password('xfy-desktop',name,value)
        elif keyring.get_password('xfy-desktop',name):
            keyring.delete_password('xfy-desktop',name)
    except Exception:
        raise ValueError('系统凭据库不可用，未保存密钥。') from None


def codex_command():
    # Resolve the official Node launcher without cmd.exe command-string interpolation.
    node = shutil.which('node')
    launcher = os.path.join(os.environ.get('APPDATA',''), 'npm','node_modules','@openai','codex','bin','codex.js')
    if node and os.path.isfile(launcher):
        return [node,launcher]
    exe = shutil.which('codex.exe')
    return [exe] if exe else None


async def run_process(args, *, stdin=None, cwd=None, timeout=120, env=None):
    process = await asyncio.create_subprocess_exec(*args,stdin=asyncio.subprocess.PIPE,stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,cwd=cwd,env=env,creationflags=0x08000000 if os.name=='nt' else 0)
    try:
        returncode = await asyncio.wait_for(process.communicate(stdin),timeout)
        return process.returncode, *returncode
    except BaseException:
        if process.returncode is None:
            process.kill()
        await process.wait()
        raise
