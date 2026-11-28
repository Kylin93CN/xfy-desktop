"""Silero speech detection on mono 16 kHz microphone audio."""
from functools import cache
from pathlib import Path

import numpy as np


WINDOW = 512
SPEECH_PROBABILITY = .65
SPEECH_WINDOWS = 4  # 128 ms, so a short wake word can still pass.
PADDING = 3200


@cache
def session():
    try:
        from onnxruntime import InferenceSession, SessionOptions
    except ImportError:
        raise ValueError('人声检测组件尚未安装，请运行 setup.cmd。') from None
    options = SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    path = Path(__file__).with_name('assets') / 'silero_vad.onnx'
    return InferenceSession(str(path), sess_options=options, providers=['CPUExecutionProvider'])


def speech_span(samples):
    """Keep pauses inside an utterance and trim excess audio around the speech."""
    infer = session()
    # The recurrent state belongs to this utterance only.
    h = np.zeros((2, 1, 64), dtype=np.float32)
    c = np.zeros_like(h)
    start = end = run = 0
    for offset in range(0, len(samples), WINDOW):
        block = samples[offset:offset + WINDOW]
        if len(block) < WINDOW:
            block = np.pad(block, (0, WINDOW - len(block)))
        probability, h, c = infer.run(None, {'x': block[None, :], 'h': h, 'c': c})
        run = run + 1 if probability.item() >= SPEECH_PROBABILITY else 0
        if run >= SPEECH_WINDOWS:
            if end == 0:
                start = max(0, offset - (SPEECH_WINDOWS - 1) * WINDOW - PADDING)
            end = offset + WINDOW
    if not end:
        return samples[:0]
    return samples[start:end + PADDING]
