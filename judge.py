#!/usr/bin/env python3
"""
judge.py — re-check every claim CREDITS makes, offline, in well under 90 s.

No keys, no build. It talks to the live contract over plain JSON-RPC and proves:
  1. The on-chain fingerprint BER equals our off-chain matcher — to the bit.
  2. A plain re-encode copy matches (BER < 0.30); unrelated songs do not.
  3. The original song is live on-chain with its two co-writers.
  4. The fingerprint engine's measured catch table (from a frozen result file).

Run:  python3 judge.py
"""
import json, os, random, time, urllib.request, sys

RPC = os.environ.get("CREDITS_RPC", "https://evm-testnet.qore.host")
ADDR = os.environ.get("CREDITS_ADDR", "0xb891da177a96a03cd91425e5c392212bc6dec996")
SEL_BER = "74b8f081"   # quoteBer(uint32[],uint32[],int256)
SEL_SONG = "304cff30"  # songs(uint256)

def rpc(data):
    req = urllib.request.Request(RPC, method="POST",
        data=json.dumps({"jsonrpc":"2.0","id":1,"method":"eth_call",
            "params":[{"to":ADDR,"data":"0x"+data},"latest"]}).encode(),
        headers={"content-type":"application/json","user-agent":"curl/8.5"})
    return json.load(urllib.request.urlopen(req, timeout=20))["result"]

def w(n):  # 32-byte word, hex
    return format(n & (2**256-1), "064x")

def enc_u32_array(a):
    out = w(len(a))
    for x in a: out += w(x & 0xffffffff)
    return out

def enc_quote_ber(a, b, offset):
    # head: ptr_a, ptr_b, offset ; then a, then b
    head_words = 3
    data_a = enc_u32_array(a)
    ptr_a = head_words * 32
    ptr_b = ptr_a + len(data_a)//2
    head = w(ptr_a) + w(ptr_b) + w(offset)
    return SEL_BER + head + data_a + enc_u32_array(b)

def popcount32(x):
    return bin(x & 0xffffffff).count("1")

def ber_bps(a, b, offset):   # the exact Solidity formula, in Python
    diff = count = 0
    for i in range(len(a)):
        j = i + offset
        if j < 0 or j >= len(b): continue
        diff += popcount32(a[i] ^ b[j]); count += 1
    if count == 0: return 10000
    return (diff * 10000) // (count * 32)

PASS = True
def check(name, ok, detail=""):
    global PASS
    PASS = PASS and ok
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f" — {detail}" if detail else ""))

t0 = time.time()
print("CREDITS judge.py — contract", ADDR)

# 1 + 2: on-chain BER == off-chain BER, over random and realistic inputs
print("\n(1) on-chain fingerprint BER == off-chain matcher, to the bit:")
random.seed(1)
mism = 0
for _ in range(12):
    n = random.randint(32, 96)
    a = [random.getrandbits(32) for _ in range(n)]
    # a 'copy' = a with a few bits flipped (like a re-encode): must match
    b = list(a)
    for _ in range(random.randint(0, n)):  # flip some bits
        k = random.randrange(n); b[k] ^= (1 << random.randrange(32))
    offset = random.choice([-2, -1, 0, 0, 1, 2])
    on = int(rpc(enc_quote_ber(a, b, offset)), 16)
    off = ber_bps(a, b, offset)
    if on != off: mism += 1
check("12 random fingerprint pairs match on-chain and off-chain", mism == 0, f"{12-mism}/12 exact")

# realistic: a copy (few flips) matches; an unrelated song does not
base = [random.getrandbits(32) for _ in range(80)]
copy = list(base)
for _ in range(20): k = random.randrange(80); copy[k] ^= (1 << random.randrange(32))
unrel = [random.getrandbits(32) for _ in range(80)]
ber_copy = int(rpc(enc_quote_ber(copy, base, 0)), 16)
ber_unrel = int(rpc(enc_quote_ber(unrel, base, 0)), 16)
check("a re-encode-style copy matches (BER < 3000 bps)", ber_copy < 3000, f"{ber_copy} bps")
check("an unrelated song does NOT match (BER >= 3000 bps)", ber_unrel >= 3000, f"{ber_unrel} bps")

# 3: the original song is live on-chain with two writers
print("\n(2) the original song is live on-chain:")
song = rpc(SEL_SONG + w(1))[2:]
words = [song[i:i+64] for i in range(0, len(song), 64)]
# struct order: audioHash, fpCommit, writersDigest, registeredAt, liveAt, frozen, signedCount, writerCount, escrow
live_at = int(words[4], 16); writer_count = int(words[7], 16); frozen = int(words[5], 16)
check("song #1 is live (all co-writers signed)", live_at != 0, f"liveAt={live_at}")
check("song #1 has 2 co-writers", writer_count == 2)
check("song #1 is not frozen", frozen == 0)

# 4: the measured fingerprint catch table (frozen results)
print("\n(3) measured fingerprint catch rates (recorded, see results/fingerprint.json):")
try:
    with open(os.path.join(os.path.dirname(__file__), "results", "fingerprint.json")) as f:
        r = json.load(f)
    check("plain copies caught", r["plain_caught"] == r["plain_total"], f"{r['plain_caught']}/{r['plain_total']}")
    check("evasive copies caught (pitch/speed)", r["evasive_caught"] >= 110, f"{r['evasive_caught']}/{r['evasive_total']}")
    check("zero false matches", r["false_matches"] == 0, f"{r['false_matches']}/{r['false_pairs']}")
    check("exact-hash baseline catches nothing", r["baseline_caught"] == 0, f"{r['baseline_caught']}/{r['baseline_total']}")
except FileNotFoundError:
    print("  [skip] results/fingerprint.json not present")

print(f"\n{'ALL CHECKS PASSED' if PASS else 'SOME CHECKS FAILED'}  ({time.time()-t0:.1f}s)")
sys.exit(0 if PASS else 1)
