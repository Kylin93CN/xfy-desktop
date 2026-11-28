"""Install an existing copy of the dsh-pet animation pack for local use."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil


ROOT = Path(__file__).resolve().parents[1]
METADATA = ROOT/'apps/desktop/public/pet-assets/upstream-shenshen'


def import_animations(source, destination=ROOT/'data/dsh-pet', *, defaults_only=False):
    if (source/'assets/characters/shenshen/videos').is_dir():
        source = source/'assets/characters/shenshen'
    manifest = json.loads((METADATA/'manifest.json').read_text('utf-8'))
    items = manifest['clips']
    if defaults_only:
        config = json.loads((METADATA.parent/'animation-config.json').read_text('utf-8'))
        defaults = set(config['default_dsh_animations'].values())
        items = [item for item in items if item['id'] in defaults]
        if not defaults or {item['id'] for item in items} != defaults:
            raise ValueError('Default animations do not match the upstream manifest.')
    clips = []
    for item in items:
        filename = Path(item['file'])
        path = source/filename
        if not path.is_file():
            raise ValueError(f'Missing animation: {filename}')
        with path.open('rb') as file:
            checksum = hashlib.file_digest(file, 'sha256').hexdigest()
        if checksum != item['sha256']:
            raise ValueError(f'Animation differs from the verified pack: {filename}')
        clips.append(filename)

    for filename in clips:
        target = destination/filename
        target.parent.mkdir(parents=True, exist_ok=True)
        if not target.exists() or not (source/filename).samefile(target):
            shutil.copyfile(source/filename, target)
    for filename in ('ATTRIBUTION.md', 'UPSTREAM-LICENSE', 'UPSTREAM-THIRD_PARTY_NOTICES.md'):
        shutil.copyfile(METADATA/filename, destination/filename)
    print(f'Copied {len(clips)} verified dsh-pet animations to {destination}.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Upstream repository or a directory containing videos/')
    parser.add_argument('--destination', type=Path, default=ROOT/'data/dsh-pet')
    parser.add_argument('--defaults-only', action='store_true', help='Copy only the animations for the default character states')
    args = parser.parse_args()
    import_animations(args.source, args.destination, defaults_only=args.defaults_only)
