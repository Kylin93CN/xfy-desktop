"""Build the Windows x64 offline bundle using the project's prepared FunASR environment."""
import argparse
import hashlib
from pathlib import Path
import platform
import sys
import sysconfig
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]
NAME = 'FunASR-Windows-x64-CPU'
MODEL = 'iic/speech_seaco_paraformer_large_asr_nat-zh-cn-16k-common-vocab8404-pytorch'
MODEL_FILES = ('model.pt', 'configuration.json', 'config.yaml', 'am.mvn', 'seg_dict', 'tokens.json')
MODEL_SHA256 = '3d491689244ec5dfbf9170ef3827c358aa10f1f20e42a7c59e15e688647946d1'


def hash_file(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def add_tree(bundle, source, destination, ignored=()):
    for path in sorted(source.rglob('*')):
        if not path.is_file() or path.is_symlink():
            continue
        relative = path.relative_to(source)
        if any(part in ignored or part == '__pycache__' or part.startswith('.env') for part in relative.parts):
            continue
        if path.suffix.lower() in {'.pyc', '.lib', '.pdb'} or path.name.lower() in {'direct_url.json', 'pip.ini'}:
            continue
        bundle.write(path, f'{NAME}/{destination}/{relative.as_posix()}')


def build(model, crt, output, model_card):
    base = Path(sys.base_prefix)
    packages = Path(sysconfig.get_path('purelib'))
    redistributables = sorted(crt.glob('*.dll'))
    if platform.system() != 'Windows' or platform.machine().upper() != 'AMD64' or sys.version_info[:2] != (3, 11):
        raise SystemExit('Run with the Windows x64 Python 3.11 FunASR environment.')
    if packages == base / 'Lib/site-packages' or not (packages / 'funasr').is_dir() or not (packages / 'torch/lib').is_dir():
        raise SystemExit('Use the prepared .runtime/asr interpreter.')
    if not (crt / 'msvcp140.dll').is_file():
        raise SystemExit('Point --msvc-crt at the x64 Microsoft Visual C++ redistributable DLLs.')
    if hash_file(model / 'model.pt') != MODEL_SHA256:
        raise SystemExit('SeACo checkpoint SHA-256 does not match the expected model.')
    target = output / f'{NAME}.zip'
    output.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix('.zip.part')
    try:
        with ZipFile(temporary, 'w', compression=ZIP_DEFLATED, compresslevel=3) as bundle:
            for name in ('python.exe', 'python311.dll', 'python3.dll', 'LICENSE.txt'):
                bundle.write(base / name, f'{NAME}/runtime/{name}')
            for dll in redistributables:
                bundle.write(dll, f'{NAME}/runtime/{dll.name}')
            bundle.writestr(f'{NAME}/runtime/python311._pth', '.\nDLLs\nLib\nLib/site-packages\nimport site\n')
            add_tree(bundle, base / 'DLLs', 'runtime/DLLs')
            add_tree(bundle, base / 'Lib', 'runtime/Lib', ('site-packages', 'ensurepip', 'idlelib', 'tkinter', 'test'))
            add_tree(bundle, packages, 'runtime/Lib/site-packages', ('include',))
            for name in MODEL_FILES:
                bundle.write(model / name, f'{NAME}/models/funasr/final/{name}')
            if model_card.is_file():
                bundle.write(model_card, f'{NAME}/models/funasr/final/README.md')
            bundle.writestr(f'{NAME}/README.txt', f'''FunASR CPU offline package for Xiaofeiyu Desktop (Windows x64)
Open the desktop app, go to Voice & Models, then import this ZIP file.
Model: https://modelscope.cn/models/{MODEL}
Model checkpoint SHA-256: {MODEL_SHA256}
Python and dependency notices accompany their corresponding components.
''')
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)
    digest = hash_file(target)
    target.with_suffix('.zip.sha256').write_text(f'{digest}  {target.name}\n', encoding='ascii')
    print(f'{digest} {target.stat().st_size} {target}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--msvc-crt', required=True, type=Path)
    parser.add_argument('--model', type=Path, default=ROOT / 'models/funasr/final')
    parser.add_argument('--output', type=Path, default=ROOT / 'release')
    parser.add_argument('--model-card', type=Path)
    args = parser.parse_args()
    build(args.model, args.msvc_crt, args.output, args.model_card or args.model / 'README.md')
