"""GPT-SoVITS V2 feature extraction and training inside an imported runtime."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import wave


def run(engine_root, work):
    import yaml

    engine = engine_root / 'GPT_SoVITS'
    models = engine / 'pretrained_models'
    base = models / 'gsv-v2final-pretrained'
    checkpoint, = base.glob('*.ckpt')
    generator, discriminator = base/'s2G2333k.pth', base/'s2D2333k.pth'
    fit, weights = work/'fit', work/'fitted'
    fit.mkdir(exist_ok=True)
    weights.mkdir(exist_ok=True)
    dataset = work/'screened.list'
    lines = [row.split('|', 3) for row in dataset.read_text('utf-8').splitlines() if row]
    expected = {Path(line[0]).name for line in lines}
    duration = 0
    for filename, _, _, _ in lines:
        with wave.open(filename, 'rb') as clip:
            duration += clip.getnframes() / clip.getframerate()
    if len(expected) < 60 or duration < 175:
        raise ValueError('通过检查的训练语料不足 60 句或 175 秒。')

    env = dict(os.environ, PYTHONUTF8='1', PYTHONDONTWRITEBYTECODE='1', OMP_NUM_THREADS='4',
               _CUDA_VISIBLE_DEVICES='0', CUDA_VISIBLE_DEVICES='0', version='v2', hz='25hz', is_half='True')
    env['PATH'] = str(engine_root) + os.pathsep + env.get('PATH', '')
    env.update({key:str(value) for key,value in {
        'inp_text':dataset, 'inp_wav_dir':work/'wav', 'exp_name':'voice', 'opt_dir':fit,
        'i_part':0, 'all_parts':1, 'bert_pretrained_dir':models/'chinese-roberta-wwm-ext-large',
        'cnhubert_base_dir':models/'chinese-hubert-base', 'pretrained_s2G':generator,
        's2config_path':engine/'configs/s2.json',
    }.items()})

    def invoke(name, stage, script, *args):
        print(f'phase:{stage}', flush=True)
        with (work/(name+'.log')).open('wb') as log:
            result = subprocess.run([sys.executable, '-B', '-u', __file__, 'exec', str(engine_root), str(script), *map(str,args)],
                                    cwd=engine_root, env=env, stdout=log, stderr=subprocess.STDOUT)
        if result.returncode:
            raise RuntimeError(f'{name} failed ({result.returncode})')

    prepare = engine/'prepare_datasets'
    steps = (
        ('phones', '1-get-text.py', '2-name2text-0.txt', '2-name2text.txt', ''),
        ('hubert', '2-get-hubert-wav32k.py', '', '', ''),
        ('semantic', '3-get-semantic.py', '6-name2semantic-0.tsv', '6-name2semantic.tsv', 'item_name\tsemantic_audio\n'),
    )
    for name, script, part, merged, header in steps:
        invoke(name, '特征提取', prepare/script)
        if part:
            body = (fit/part).read_text('utf-8')
            if {row.split('\t',1)[0] for row in body.splitlines() if row} != expected:
                raise RuntimeError(f'{name}: incomplete training features')
            (fit/merged).write_text(header+body.rstrip()+'\n','utf-8')
        elif {clip.name for clip in (fit/'5-wav32k').glob('*.wav')} != expected:
            raise RuntimeError('hubert: incomplete training features')

    sovits = json.loads((engine/'configs/s2.json').read_text('utf-8'))
    sovits['train'].update(batch_size=6, epochs=8, log_interval=15, text_low_lr_rate=.4,
        pretrained_s2G=generator.as_posix(), pretrained_s2D=discriminator.as_posix(), if_save_latest=True,
        if_save_every_weights=True, save_every_epoch=4, gpu_numbers='0', grad_ckpt=False)
    sovits['model']['version'] = 'v2'
    sovits['data']['exp_dir'] = fit.as_posix()
    sovits.update(s2_ckpt_dir=fit.as_posix(), save_weight_dir=weights.as_posix(), name='voice', version='v2')
    (fit/'logs_s2_v2').mkdir(exist_ok=True)
    sovits_config = work/'sovits.json'
    sovits_config.write_text(json.dumps(sovits), 'utf-8')
    invoke('sovits', '训练 SoVITS', engine/'s2_train.py', '--config', sovits_config)

    gpt = yaml.safe_load((engine/'configs/s1longer-v2.yaml').read_text('utf-8'))
    gpt['train'].update(batch_size=8, epochs=15, save_every_n_epoch=5, if_dpo=False, if_save_latest=True,
                        if_save_every_weights=True, exp_name='voice', half_weights_save_dir=weights.as_posix())
    gpt['data']['num_workers'] = 2
    gpt.update(pretrained_s1=checkpoint.as_posix(), train_semantic_path=(fit/'6-name2semantic.tsv').as_posix(),
               train_phoneme_path=(fit/'2-name2text.txt').as_posix(), output_dir=(fit/'logs_s1_v2').as_posix())
    gpt_config = work/'gpt.yaml'
    gpt_config.write_text(yaml.safe_dump(gpt), 'utf-8')
    invoke('gpt', '训练 GPT', engine/'s1_train.py', '--config_file', gpt_config)

    voice, = weights.glob('voice_e8_s*.pth')
    voice.replace(work/'voice.pth')
    (weights/'voice-e15.ckpt').replace(work/'voice.ckpt')


if __name__ == '__main__':
    if sys.argv[1] == 'exec':
        directory, script, *args = sys.argv[2:]
        root = Path(directory)
        sys.path[:0] = [str(root), str(root/'GPT_SoVITS'), str(root/'GPT_SoVITS/BigVGAN')]
        sys.argv = [script, *args]
        runpy.run_path(script, run_name='__main__')
    else:
        run(Path(sys.argv[1]), Path(sys.argv[2]))
