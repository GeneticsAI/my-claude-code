"""Generate the narration clips (audio/cXX.mp3) from the cue list in index.html.

Uses sherpa-onnx with the Kokoro v1.1 multi-language model (Chinese voice).
Usage: python3 tools/gen_audio.py <model_dir> [speaker_id] [cue ids...]
"""
import json, re, subprocess, sys, pathlib
import sherpa_onnx, soundfile as sf

root = pathlib.Path(__file__).resolve().parent.parent
d = sys.argv[1].rstrip('/') + '/'
sid = int(sys.argv[2]) if len(sys.argv) > 2 else 3
html = (root / 'index.html').read_text(encoding='utf-8')
cues = json.loads(re.search(r'<script type="application/json" id="cues">(.*?)</script>', html, re.S).group(1))

cfg = sherpa_onnx.OfflineTtsConfig(
    model=sherpa_onnx.OfflineTtsModelConfig(
        kokoro=sherpa_onnx.OfflineTtsKokoroModelConfig(
            model=d + 'model.int8.onnx', voices=d + 'voices.bin', tokens=d + 'tokens.txt',
            data_dir=d + 'espeak-ng-data', dict_dir=d + 'dict',
            lexicon=d + 'lexicon-us-en.txt,' + d + 'lexicon-zh.txt'),
        num_threads=4),
    rule_fsts=d + 'phone-zh.fst,' + d + 'date-zh.fst,' + d + 'number-zh.fst',
    max_num_sentences=1)
tts = sherpa_onnx.OfflineTts(cfg)
out = root / 'audio'
out.mkdir(exist_ok=True)
total = 0
only = set(sys.argv[3:])
for q in cues:
    if only and q['id'] not in only:
        continue
    a = tts.generate(q['say'], sid=sid, speed=1.0)
    wav = out / (q['id'] + '.wav')
    sf.write(wav, a.samples, a.sample_rate)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(wav), '-ac', '1', '-ar', '24000',
                    '-b:a', '48k', str(out / (q['id'] + '.mp3'))], check=True)
    wav.unlink()
    dur = len(a.samples) / a.sample_rate
    total += dur
    print(q['id'], f'{dur:.1f}s')
print(f'total {total:.0f}s')
