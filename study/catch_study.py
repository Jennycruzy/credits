#!/usr/bin/env python3
"""
CREDITS catch study — how often does the contract's fingerprint rule catch a
copy, and how often does it wrongly match a different song?

Reproducible: downloads the N most-downloaded Creative Commons tracks from the
Internet Archive's netlabels collection (audio is used locally and never
redistributed), makes the copies thieves make, and applies the contract's exact
rule (bit-error-rate < 30% over >= 64 aligned frames).

  python3 study/catch_study.py [N=150] [workdir=/tmp/credits-study]
Needs: ffmpeg, fpcalc (Chromaprint), numpy.  Writes results/catch-study.json.
"""
import hashlib, itertools, json, os, subprocess, sys, time, urllib.request
from multiprocessing import Pool
import numpy as np

N = int(sys.argv[1]) if len(sys.argv) > 1 else 150
WORK = sys.argv[2] if len(sys.argv) > 2 else "/tmp/credits-study"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "results", "catch-study.json")
TH, MIN_OVERLAP, SPAN = 3000, 64, 130
UA = {"user-agent": "credits-catch-study/1.0"}
os.makedirs(os.path.join(WORK, "songs"), exist_ok=True)
os.makedirs(os.path.join(WORK, "tmp"), exist_ok=True)

# ---------------------------------------------------------------- copies
PLAIN = {  # Tier A: the copy's own fingerprint must match
    "reencode_aac96": ["-c:a", "aac", "-b:a", "96k"],
    "trim_15s": ["-ss", "15"],
    "quiet_lowpass": ["-af", "volume=-8dB,lowpass=f=3500"],
    "noise": None,  # mixed with pink noise below
}
EVASIVE = {  # Tier B: a challenger must find the correction
    "speed_+3%": "asetrate=44100*1.03,aresample=44100",
    "pitch_+1_semitone": "asetrate=44100*1.0595,aresample=44100,atempo=0.9439",
    "tempo_+5%": "atempo=1.05",
}
# the challenger's correction search: inverse speed, pitch and tempo changes
GRID = [f"asetrate=44100/{r:.3f},aresample=44100" for r in np.arange(0.94, 1.0601, 0.01) if abs(r - 1) > 1e-9] + \
       [f"asetrate=44100/{p:.4f},aresample=44100,atempo={p:.4f}" for p in (2 ** (-1 / 12), 2 ** (-0.5 / 12), 2 ** (0.5 / 12), 2 ** (1 / 12))] + \
       [f"atempo={1 / t:.4f}" for t in (0.95, 0.975, 1.025, 1.05)]

def run(cmd): return subprocess.run(cmd, capture_output=True, check=True).stdout
def fp_of(path, af=None, ss=None, seconds=120):
    """Chromaprint raw fingerprint via fpcalc (the same tool as the demo)."""
    wav = os.path.join(WORK, "tmp", f"fp-{os.getpid()}.wav")
    run(["ffmpeg", "-v", "error", "-y"] + (["-ss", str(ss)] if ss else []) + ["-i", path] + (["-af", af] if af else []) + ["-vn", "-t", str(seconds), "-ac", "1", "-ar", "44100", wav])
    line = [l for l in run(["fpcalc", "-raw", "-length", str(seconds), "-algorithm", "2", wav]).decode().splitlines() if l.startswith("FINGERPRINT=")][0]
    os.remove(wav)
    return np.array([int(x) & 0xffffffff for x in line[12:].split(",")], dtype=np.uint32)
def ber(a, b):  # best alignment, the contract's rule
    best = 10000
    for off in range(-SPAN, SPAN + 1):
        x = a[max(0, -off):]; y = b[max(0, off):]; n = min(len(x), len(y))
        if n < MIN_OVERLAP: continue
        v = int(np.unpackbits((x[:n] ^ y[:n]).view(np.uint8)).sum()) * 10000 // (n * 32)
        if v < best: best = v
    return best

# ---------------------------------------------------------------- corpus
def corpus():
    q = "collection%3Anetlabels+AND+mediatype%3Aaudio+AND+licenseurl%3A*creativecommons.org*"
    url = f"https://archive.org/advancedsearch.php?q={q}&fl%5B%5D=identifier&fl%5B%5D=licenseurl&rows=1200&page=1&output=json&sort%5B%5D=downloads+desc"
    docs = json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60))["response"]["docs"]
    got = []
    for d in docs:
        if len(got) >= N: break
        ident = d["identifier"]; dst = os.path.join(WORK, "songs", ident + ".mp3")
        try:
            if not os.path.exists(dst):
                meta = json.load(urllib.request.urlopen(urllib.request.Request(f"https://archive.org/metadata/{ident}", headers=UA), timeout=60))
                mp3s = [f for f in meta.get("files", []) if f.get("name", "").lower().endswith(".mp3") and 1_000_000 < int(f.get("size", 0) or 0) < 15_000_000]
                if not mp3s: continue
                f = mp3s[0]["name"]
                data = urllib.request.urlopen(urllib.request.Request(f"https://archive.org/download/{ident}/{urllib.request.quote(f)}", headers=UA), timeout=120).read()
                open(dst, "wb").write(data)
            dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", dst], capture_output=True, text=True).stdout.strip() or 0)
            if dur < 60: continue
            got.append({"identifier": ident, "license": d.get("licenseurl"), "file": dst})
            print(f"  [{len(got)}/{N}] {ident}", flush=True)
        except Exception as e:
            print("  skip", ident, str(e)[:80], flush=True)
    return got

# ---------------------------------------------------------------- per song
def study(song):
    p = song["file"]; tmp = os.path.join(WORK, "tmp", song["identifier"])
    os.makedirs(tmp, exist_ok=True)
    orig = fp_of(p)
    res = {"identifier": song["identifier"], "plain": {}, "evasive_own": {}, "evasive_corrected": {}, "hash_equal": {}}
    h0 = hashlib.sha256(open(p, "rb").read()).hexdigest()
    for name, args in PLAIN.items():
        if name == "noise":
            out = os.path.join(tmp, "noise.wav")
            run(["ffmpeg", "-v", "error", "-y", "-i", p, "-f", "lavfi", "-i", "anoisesrc=a=0.03:c=pink", "-filter_complex", "[0:a]aformat=channel_layouts=stereo,aresample=44100[a];[1:a]aformat=channel_layouts=stereo,aresample=44100[n];[a][n]amix=inputs=2:duration=first[o]", "-map", "[o]", "-t", "130", out])
            cp = fp_of(out)
        elif name == "trim_15s":
            out = os.path.join(tmp, "trim.mp3"); run(["ffmpeg", "-v", "error", "-y", "-ss", "15", "-i", p, "-t", "130", out]); cp = fp_of(out)
        elif name == "reencode_aac96":
            out = os.path.join(tmp, "re.m4a"); run(["ffmpeg", "-v", "error", "-y", "-i", p, "-vn", "-t", "130"] + args + [out]); cp = fp_of(out)
        else:
            out = os.path.join(tmp, "ql.mp3"); run(["ffmpeg", "-v", "error", "-y", "-i", p, "-t", "130"] + args + [out]); cp = fp_of(out)
        res["plain"][name] = ber(cp, orig)
        res["hash_equal"][name] = hashlib.sha256(open(out, "rb").read()).hexdigest() == h0
    for name, af in EVASIVE.items():
        out = os.path.join(tmp, "ev.wav"); run(["ffmpeg", "-v", "error", "-y", "-i", p, "-t", "130", "-af", af, out])
        res["evasive_own"][name] = ber(fp_of(out), orig)
        res["evasive_corrected"][name] = min(ber(fp_of(out, af=g, seconds=60), orig) for g in GRID)
    for f in os.listdir(tmp): os.remove(os.path.join(tmp, f))
    return res, orig.tolist()

def grid_false(pair):  # can the correction search make an UNRELATED song match?
    a, b, fa, fb = pair
    return min(ber(fp_of(a, af=g, seconds=60), np.array(fb, dtype=np.uint32)) for g in GRID)

if __name__ == "__main__":
    t0 = time.time()
    print("corpus…", flush=True); songs = corpus()
    print("copies…", flush=True)
    with Pool(2) as pool: out = pool.map(study, songs)
    per, fps = [r for r, _ in out], [np.array(f, dtype=np.uint32) for _, f in out]
    print("false matches between different songs…", flush=True)
    neg = [ber(fps[i], fps[j]) for i, j in itertools.combinations(range(len(fps)), 2)]
    rng = np.random.default_rng(7); pairs = []
    for _ in range(150):
        i, j = rng.choice(len(songs), 2, replace=False); pairs.append((songs[i]["file"], songs[j]["file"], None, fps[j].tolist()))
    print("false matches through the correction search…", flush=True)
    with Pool(2) as pool: gneg = pool.map(grid_false, pairs)
    def tally(key, names): return {n: {"caught": sum(r[key][n] < TH for r in per), "of": len(per), "ber_median_pct": round(float(np.median([r[key][n] for r in per])) / 100, 2), "ber_max_pct": round(max(r[key][n] for r in per) / 100, 2)} for n in names}
    result = {
        "note": "Contract rule: match when bit-error-rate < 30% over >= 64 aligned frames. Plain copies must match on their own fingerprint (Tier A, on-chain). Pitch/speed/tempo copies are caught when the challenger's correction search finds a version that matches (Tier B, bonded). Audio from the Internet Archive netlabels collection (Creative Commons), used for measurement only.",
        "songs": len(per), "grid_settings": len(GRID), "seconds": round(time.time() - t0),
        "tierA_plain_copies": tally("plain", PLAIN), "evasive_own_fingerprint": tally("evasive_own", EVASIVE), "tierB_after_correction": tally("evasive_corrected", EVASIVE),
        "false_matches_between_songs": {"matched": int(sum(v < TH for v in neg)), "pairs": len(neg), "nearest_pct": round(min(neg) / 100, 2), "p1_pct": round(float(np.percentile(neg, 1)) / 100, 2)},
        "false_matches_via_correction_search": {"matched": int(sum(v < TH for v in gneg)), "pairs": len(gneg), "nearest_pct": round(min(gneg) / 100, 2)},
        "exact_hash_baseline": {"caught": sum(sum(r["hash_equal"].values()) for r in per), "of": len(per) * len(PLAIN)},
        "tracks": [{"identifier": s["identifier"], "license": s["license"]} for s in songs],
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(result, open(OUT, "w"), indent=1)
    print(json.dumps({k: v for k, v in result.items() if k != "tracks"}, indent=1))
