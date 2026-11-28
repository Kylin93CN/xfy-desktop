"""Launch a verified portable TTS service with this application's own settings."""
import argparse
import importlib.util
from pathlib import Path
import sys


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('bundle', type=Path)
    parser.add_argument('voice', type=Path, nargs='?')
    args = parser.parse_args()
    bundle = args.bundle.resolve(strict=True)
    sys.path.insert(0, str(bundle))
    spec = importlib.util.spec_from_file_location('portable_voice_app', bundle / 'app.py')
    app = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(app)
    if args.voice:
        app.VOICE = args.voice.resolve(strict=True)
    sys.argv = [sys.argv[0]]
    app.main()
