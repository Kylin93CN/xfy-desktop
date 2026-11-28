"""Add the official GPT-SoVITS V2 training assets to the tested inference bundle."""
import argparse
import hashlib
from pathlib import Path
import shutil
from zipfile import ZIP_STORED, ZipFile


ORIGINAL = '0ea64aad533b7182dbc556674c4874f646a0606a2b8d1ab8ee35029cab6f6cd5'
ROOT = 'GPT-SoVITS-V2-Windows-x64'
PREPARE = ('1-get-text.py', '2-get-hubert-wav32k.py', '3-get-semantic.py')
PRETRAIN = ('s1bert25hz-5kh-longer-epoch=12-step=369668.ckpt', 's2D2333k.pth', 's2G2333k.pth')


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def make(original, upstream, output):
    if digest(original) != ORIGINAL:
        raise ValueError('Expected the published GPT-SoVITS V2 inference bundle.')
    if output.exists():
        raise FileExistsError(output)
    engine = upstream / 'GPT_SoVITS'
    names = [Path(name) for name in ('s1_train.py', 's2_train.py')]
    names += [Path('prepare_datasets', name) for name in PREPARE]
    names += [Path('pretrained_models', 'gsv-v2final-pretrained', name) for name in PRETRAIN]
    if any(not (engine / name).is_file() for name in names):
        raise ValueError('GPT-SoVITS V2 training sources or checkpoints are missing.')
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix('.part')
    with ZipFile(original) as base, ZipFile(temporary, 'w', ZIP_STORED, allowZip64=True) as result:
        for info in base.infolist():
            with base.open(info) as source, result.open(info, 'w', force_zip64=True) as target:
                shutil.copyfileobj(source, target, 4 << 20)
        for name in names:
            result.write(engine / name, f'{ROOT}/engine/GPT_SoVITS/{name.as_posix()}')
    checksum = digest(temporary)
    temporary.replace(output)
    output.with_suffix('.zip.sha256').write_text(f'{checksum}  {output.name}\n', 'ascii')
    print(checksum, output.stat().st_size, flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ('original', 'upstream', 'output'):
        parser.add_argument(argument, type=Path)
    args = parser.parse_args()
    make(args.original, args.upstream, args.output)
