"""Explicit model preparation. Normal startup never downloads or executes remote code."""
import hashlib
import os
from pathlib import Path

os.environ['TQDM_DISABLE']='1'
from modelscope import snapshot_download

MODEL=Path(__file__).resolve().parents[1]/'models/funasr/final'
REPOSITORY='iic/speech_seaco_paraformer_large_asr_nat-zh-cn-16k-common-vocab8404-pytorch'
SHA256='3d491689244ec5dfbf9170ef3827c358aa10f1f20e42a7c59e15e688647946d1'

def digest(path):
    value=hashlib.sha256()
    with path.open('rb') as stream:
        while chunk:=stream.read(4*1024*1024):value.update(chunk)
    return value.hexdigest()

if __name__=='__main__':
    required=['model.pt','configuration.json','config.yaml','am.mvn','seg_dict','tokens.json']
    if not all((MODEL/name).is_file() for name in required):
        snapshot_download(REPOSITORY,local_dir=str(MODEL),allow_patterns=required)
    if digest(MODEL/'model.pt')!=SHA256:raise SystemExit('Model checkpoint changed; preserve it and review before updating the verified checksum.')
    print('SeACo-Paraformer checkpoint verified')
