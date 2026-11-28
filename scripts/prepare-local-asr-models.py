"""Explicit model preparation. Normal startup never downloads or executes remote code."""
import hashlib
import os
from pathlib import Path

os.environ['TQDM_DISABLE']='1'
from modelscope import snapshot_download

ROOT=Path(__file__).resolve().parents[1]/'models/funasr'
MODELS={
    'streaming':('iic/speech_paraformer-large_asr_nat-zh-cn-16k-common-vocab8404-online','4fdfb48ed4471777c9a511e96a2acae17f77cac9d709cc756634622769192a64'),
    'final':('iic/speech_seaco_paraformer_large_asr_nat-zh-cn-16k-common-vocab8404-pytorch','3d491689244ec5dfbf9170ef3827c358aa10f1f20e42a7c59e15e688647946d1'),
}

def digest(path):
    value=hashlib.sha256()
    with path.open('rb') as stream:
        while chunk:=stream.read(4*1024*1024):value.update(chunk)
    return value.hexdigest()

if __name__=='__main__':
    for name,(repository,expected) in MODELS.items():
        directory=ROOT/name
        if not (directory/'model.pt').is_file():
            snapshot_download(repository,local_dir=str(directory),ignore_patterns=['*.png','*.jpg','*.wav','*.mp3','*.onnx'])
        if digest(directory/'model.pt')!=expected:raise SystemExit('Model checkpoint changed; preserve it and review before updating the verified checksum.')
        print(name+' checkpoint verified')
