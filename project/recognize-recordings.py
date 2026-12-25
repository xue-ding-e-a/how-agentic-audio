"""Extract word anchors once, offline. No model or transcripts go into the page.

python3 recognize-recordings.py --model /path/to/sensevoice-onnx --cache /tmp/reader-asr
Requires numpy, onnxruntime, kaldi-native-fbank, miniaudio, and the sherpa-onnx
SenseVoiceSmall int8 model with CMVN metadata and tokens.txt.
"""
import argparse
import hashlib
import json
from pathlib import Path
import time

import kaldi_native_fbank as knf
import miniaudio
import numpy as np
import onnxruntime as ort


ROOT = Path(__file__).resolve().parent.parent


def load_model(path, threads):
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = threads
    opts.add_session_config_entry('session.intra_op.allow_spinning', '0')
    model = ort.InferenceSession(str(path / 'model.int8.onnx'), opts,
                                 providers=['CPUExecutionProvider'])
    meta = model.get_modelmeta().custom_metadata_map
    assert meta['model_type'] == 'sense_voice_ctc'
    vocab = [line.rsplit(' ', 1)[0] for line in (path / 'tokens.txt').read_text().splitlines()]
    mean, inv = (np.fromstring(meta[k], dtype=np.float32, sep=',') for k in ('neg_mean', 'inv_stddev'))
    return model, vocab, mean, inv


def sections(levels):
    # Split on a real quiet interval so that a token is never decoded twice.
    # Each hop of the low-frame-rate model spans six 10 ms energy frames.
    quiet = np.flatnonzero(levels > np.percentile(levels, 90) - 33)
    gaps = [(a, b) for a, b in zip(quiet, quiet[1:]) if b - a >= 12]
    start = 0
    while len(levels) - start > 2500:
        choices = [(min(55, b-a) - abs((a+b)//2-start-1900)*.025, (a+b)//2)
                   for a, b in gaps if start+1100 < (a+b)//2 < start+2300]
        end = max(choices)[1] if choices else start+1900
        end = int(round(end/6)*6)
        yield start // 6, end // 6
        start = end
    yield start // 6, None


def recognize(path, engine):
    model, vocab, mean, inv = engine
    pcm = miniaudio.decode_file(str(path), miniaudio.SampleFormat.SIGNED16, 1, 16000)
    wave = np.asarray(pcm.samples, dtype=np.float32)
    power = np.mean(wave[:len(wave)//160*160].reshape(-1, 160)**2, axis=1)
    levels = np.rint(10*np.log10(1 + power)).astype(int)
    opts = knf.FbankOptions()
    opts.frame_opts.dither = 0
    opts.frame_opts.window_type = 'hamming'
    opts.mel_opts.num_bins = 80
    fb = knf.OnlineFbank(opts)
    fb.accept_waveform(16000, wave)
    frames = np.stack([fb.get_frame(j) for j in range(fb.num_frames_ready)])
    padded = np.pad(frames, ((3, 3), (0, 0)), mode='edge')
    stacked = np.lib.stride_tricks.sliding_window_view(padded, (7, 80))[::6].reshape(-1, 560)
    feats = (stacked + mean) * inv
    tokens = []
    for start, end in sections(levels):
        chunk = feats[start:end]
        inputs = {'x': chunk[None], 'x_length': np.array([len(chunk)], np.int32),
                  'language': np.array([3], np.int32), 'text_norm': np.array([15], np.int32)}
        # Discard the four non-speech tag positions before CTC collapse.
        ids = model.run(None, inputs)[0][0, 4:].argmax(-1)
        for j, k in enumerate(ids):
            if k and (not j or ids[j-1] != k) and not vocab[k].startswith('<|'):
                tokens.append([(start+j)*60, vocab[k].replace('▁', '')])
    return dict(ms=round(len(wave)/16), levels=levels.tolist(), tokens=tokens)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--cache', type=Path, required=True)
    cli.add_argument('--model', type=Path, required=True)
    cli.add_argument('--threads', type=int, default=4)
    args = cli.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    samples = [ROOT / name for name in ('0-0-0.mp3', '0-0-1.mp3', '1-0-0.mp3')]
    files = samples + sorted((ROOT / 'audio').glob('*.mp3'))
    engine = None
    start = time.monotonic()
    total = 0
    for i, path in enumerate(files, 1):
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        target = args.cache / (digest + '.json')
        if target.exists():
            continue
        if not engine:
            engine = load_model(args.model, args.threads)
        result = recognize(path, engine)
        total += result['ms'] / 1000
        tmp = target.with_suffix('.part')
        tmp.write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')))
        tmp.replace(target)
        if i <= 3 or i % 20 == 0 or i == len(files):
            elapsed = time.monotonic()-start
            print(f'{i}/{len(files)} · audio {total:.0f}s in {elapsed:.0f}s ({total/elapsed:.1f}x)', flush=True)


if __name__ == '__main__':
    main()
