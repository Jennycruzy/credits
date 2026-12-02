# Composes the CREDITS demo tracks (original instrumental music, written for this demo).
# usage: python3 compose.py OUT_WAV SEED KEY_SEMITONES BPM PROGRESSION
import sys, wave, numpy as np
out, seed, key, bpm, prog = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), float(sys.argv[4]), sys.argv[5]
SR = 44100; rng = np.random.default_rng(seed)
beat = 60.0 / bpm; bars = 16; total = bars * 4 * beat
N = int(total * SR) + SR; mix = np.zeros(N)
def hz(m): return 440.0 * 2 ** ((m - 69 + key) / 12)
def env(n, a=0.01, r=0.3):
    t = np.arange(n) / SR; e = np.minimum(1, t / a) * np.exp(-t / r); return e
def add(sig, t0):
    i = int(t0 * SR); j = min(N, i + len(sig)); mix[i:j] += sig[: j - i]
def tone(f, dur, kind="saw", a=0.01, r=0.4, amp=0.2):
    n = int(dur * SR); t = np.arange(n) / SR
    if kind == "saw": s = sum(np.sin(2*np.pi*f*k*t)/k for k in range(1, 8))
    elif kind == "square": s = sum(np.sin(2*np.pi*f*k*t)/k for k in range(1, 9, 2))
    else: s = np.sin(2*np.pi*f*t)
    return amp * s * env(n, a, r)
CH = {"I":[0,4,7],"ii":[2,5,9],"iii":[4,7,11],"IV":[5,9,12],"V":[7,11,14],"vi":[9,12,16]}
chords = prog.split("-")
scale = [0,2,4,5,7,9,11,12,14,16]
motif = rng.integers(0, len(scale), 8)
for bar in range(bars):
    c = CH[chords[bar % len(chords)]]; t0 = bar * 4 * beat
    for m in c: add(tone(hz(60 + m), 4 * beat, "saw", 0.08, 1.6, 0.05), t0)          # pad
    for b in range(4):                                                              # bass
        add(tone(hz(36 + c[0] + (12 if b == 2 else 0)), beat * 0.9, "square", 0.005, 0.25, 0.16), t0 + b * beat)
    for b in range(4):                                                              # drums
        n = int(0.25 * SR); t = np.arange(n) / SR
        if b % 2 == 0: add(0.6 * np.sin(2*np.pi*(55 + 90*np.exp(-t*30))*t) * np.exp(-t*12), t0 + b*beat)
        else: add(0.25 * rng.standard_normal(n) * np.exp(-t*18), t0 + b*beat)
        for h in range(2):
            m = int(0.05 * SR); add(0.06 * rng.standard_normal(m) * np.exp(-np.arange(m)/SR*80), t0 + b*beat + h*beat/2)
    if bar >= 2:                                                                    # lead melody
        var = (bar // 4) % 2
        for k in range(8):
            deg = scale[(motif[k] + var * (k % 3)) % len(scale)]
            if (bar + k) % 5 == 4: continue
            add(tone(hz(72 + deg), beat * 0.48, "sine", 0.01, 0.35, 0.14), t0 + k * beat / 2)
mix = mix[: int(total * SR)]; mix = mix / np.max(np.abs(mix)) * 0.89
pcm = (mix * 32767).astype(np.int16)
with wave.open(out, "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print(out, round(total, 1), "s")
