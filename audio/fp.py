# Chromaprint fingerprints + the exact BER rule the contract uses (min 64-frame overlap).
import subprocess, sys, json
MIN_OVERLAP = 64
def fingerprint(path):
    out = subprocess.run(["fpcalc", "-raw", "-length", "120", "-algorithm", "2", path], capture_output=True, text=True, check=True).stdout
    line = [l for l in out.splitlines() if l.startswith("FINGERPRINT=")][0]
    return [int(x) & 0xffffffff for x in line.split("=", 1)[1].split(",")]
def ber_bps(a, b, off):
    diff = cnt = 0
    for i in range(len(a)):
        j = i + off
        if 0 <= j < len(b): diff += bin(a[i] ^ b[j]).count("1"); cnt += 1
    return 10000 if cnt < MIN_OVERLAP else diff * 10000 // (cnt * 32)
def best(a, b, span=130):
    return min((ber_bps(a, b, o), o) for o in range(-span, span + 1))
if __name__ == "__main__":
    fps = {p: fingerprint(p) for p in sys.argv[1:]}
    ref = sys.argv[1]
    for p in sys.argv[2:]:
        bps, off = best(fps[p], fps[ref]); print(f"{p:34s} frames={len(fps[p]):4d} BER={bps/100:6.2f}%  offset={off}  {'MATCH' if bps < 3000 else 'no match'}")
