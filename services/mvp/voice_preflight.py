"""Lightweight checks for the currently offered Windows voice ZIPs."""

import csv
from dataclasses import dataclass
import os
from pathlib import Path
import platform
import shutil
import subprocess

from .bundles import CATALOG, IMPORT_RESERVE, read_json


@dataclass(frozen=True)
class NvidiaGpu:
    name: str
    total_mib: int | None
    free_mib: int | None
    capability: tuple[int, ...]
    driver: tuple[int, ...]

    def label(self):
        return f'{self.name} · {round(self.total_mib / 1024)} GB 显存' if self.total_mib else self.name


def version_parts(value):
    parts = value.strip().split('.')
    return tuple(map(int, parts)) if all(part.isascii() and part.isdigit() for part in parts) else ()


def gpu_rows(output):
    gpus = []
    for row in csv.reader(output.splitlines(), skipinitialspace=True):
        if len(row) != 5 or row[0].strip() in {'','N/A','[N/A]'}:
            continue
        name, total, free, capability, driver = (value.strip() for value in row)
        gpus.append(NvidiaGpu(name, int(total) if total.isdecimal() else None, int(free) if free.isdecimal() else None,
                              version_parts(capability), version_parts(driver)))
    return gpus


def nvidia_gpus():
    windows = Path(os.environ.get('SystemRoot', r'C:\Windows'))
    programs = Path(os.environ.get('ProgramW6432') or os.environ.get('ProgramFiles', r'C:\Program Files'))
    locations = (windows/'System32/nvidia-smi.exe', programs/'NVIDIA Corporation/NVSMI/nvidia-smi.exe')
    for path in locations:
        if not path.is_file():
            continue
        try:
            result = subprocess.run([str(path), '--query-gpu=name,memory.total,memory.free,compute_cap,driver_version',
                                     '--format=csv,noheader,nounits'], check=True, capture_output=True,
                                    text=True, encoding='utf-8', errors='replace', timeout=3,
                                    creationflags=subprocess.CREATE_NO_WINDOW)
            return gpu_rows(result.stdout)
        except (OSError, subprocess.SubprocessError):
            continue
    return []


def breeze_hint(gpus):
    if not gpus:
        return 'pending', '未检测到 NVIDIA 加速', 'Breeze 需要支持 BF16 的 NVIDIA 显卡。已有显卡可先检查驱动。'
    compatible = [gpu for gpu in gpus if (8, 0) <= gpu.capability < (13, 0)]
    if not compatible:
        if all(gpu.capability and gpu.capability < (8, 0) for gpu in gpus):
            return 'pending', '显卡缺少 BF16 支持', '这份 Breeze 包需要支持 BF16 的显卡，例如 RTX 30 系列及更新型号。'
        return 'pending', '显卡兼容性待确认', 'Breeze 需要支持 BF16 的 NVIDIA 显卡。'
    # These are the matching toolkit's Windows driver and Breeze's eager-inference recommendations.
    driver_ready = [gpu for gpu in compatible if gpu.driver >= (570, 65)]
    if not driver_ready:
        return 'pending', '建议更新 NVIDIA 驱动', '这份 Breeze 包使用 CUDA 12.8，更新驱动后可重新检测。'
    gpu = max(driver_ready, key=lambda item:(item.free_mib or 0, item.total_mib or 0))
    if gpu.total_mib is not None and round(gpu.total_mib / 1024) < 12:
        return 'pending', '显存低于推荐配置', f'{gpu.label()}。Breeze 建议至少 12 GB 显存，轻量语音可用 Edge TTS。'
    if gpu.free_mib is not None and gpu.free_mib < 8 * 1024:
        return 'pending', '当前显存偏紧', f'{gpu.label()}。关闭占显存的程序后再试听。'
    if len(gpus)>1 or gpu.total_mib is None or gpu.free_mib is None:
        return 'quiet', '已检测到 BF16 显卡', f'{gpu.label()}。实际使用的显卡和显存情况以试听为准。'
    return 'ready', '显卡初检通过', f'{gpu.label()}。导入后可先试听。'


def sovits_hint(gpus):
    if not gpus:
        return 'quiet', '支持 CPU 合成', '未检测到 NVIDIA 加速，合成可能较慢。训练需 NVIDIA 显卡和 Breeze。'
    # The bundled PyTorch 2.0 CUDA 11.8 wheel includes binaries through SM 9.x.
    compatible = [gpu for gpu in gpus if (3, 7) <= gpu.capability < (10, 0)]
    if not compatible:
        return 'pending', '显卡加速待确认', '这份包使用 CUDA 11.8。较新或较旧的显卡可能无法加速，可以先用 Edge TTS。'
    usable = [gpu for gpu in compatible if gpu.driver >= (522, 6)]
    if not usable:
        return 'pending', '建议更新 NVIDIA 驱动', '这份包使用 CUDA 11.8。仅做语音合成时也支持 CPU。'
    gpu = max(usable, key=lambda item:item.total_mib or 0)
    if len(gpus)>1:
        return 'quiet', '已检测到 NVIDIA 显卡', f'{gpu.label()}。实际加速情况以试听为准。'
    return 'ready', '显卡初检通过', f'{gpu.label()}。训练还需 Breeze。'


def install_drive_free(store):
    try:
        resolved = store.resolve()
        directory = next((path for path in (resolved, *resolved.parents) if path.is_dir()), None)
        return shutil.disk_usage(directory).free if directory else None
    except OSError:
        return None


def voice_preflight(store, supported):
    if not supported or os.name != 'nt' or platform.machine().lower() not in {'amd64','x86_64'}:
        return {engine:{'tone':'pending','label':'需要 Windows x64','detail':'可先使用 Edge TTS。'}
                for engine in ('breeze','sovits')}
    gpus = nvidia_gpus()
    free = install_drive_free(store)
    packs = {spec['engine']:spec for spec in read_json(CATALOG, {}).values()
             if spec.get('expanded_bytes') and spec.get('quark_url')}
    results = {}
    for engine, (tone, label, detail) in (('breeze', breeze_hint(gpus)), ('sovits', sovits_hint(gpus))):
        pack = packs.get(engine)
        disk = disk_gb = None
        if pack:
            needed = pack['expanded_bytes'] + IMPORT_RESERVE
            disk_gb = round(needed / 1e9,1)
            if free is None:
                disk = f'未读到安装盘剩余空间。解压约需 {disk_gb:.1f} GB。'
            elif free < needed:
                disk = f'安装盘剩余 {free / 1e9:.1f} GB，此 ZIP 解压约需 {disk_gb:.1f} GB。'
        results[engine] = {'tone':tone, 'label':label, 'detail':detail, 'disk_notice':disk, 'disk_gb':disk_gb}
    return results
