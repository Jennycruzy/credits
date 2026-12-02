#!/usr/bin/env python3
"""
judge.py: re-check what CREDITS claims, from scratch, in about a minute.

No keys, no build, no packages: plain Python 3 and JSON-RPC to the live
contract on QoreChain Diana testnet. It checks that:
  1. the on-chain fingerprint maths equals an independent matcher, to the bit,
     and a tiny overlap can never fake a match;
  2. the original song's on-chain commitments are the real audio in this repo;
  3. on that real audio, the contract catches the re-upload, misses the pitched
     copy on its own fingerprint, catches the pitch-corrected one, and does not
     match an unrelated song;
  4. the original is live, signed by both co-writers;
  5. QoreChain's ML-DSA-87 precompile accepts a genuine signature and rejects
     forged ones (fixed vectors made with an independent library);
  6. the demo writer's EVM window is scoped to this contract only;
  7. (if fpcalc is installed) the published audio re-fingerprints to the
     committed fingerprints.

Run:  python3 judge.py
"""
import json, os, random, subprocess, sys, time, urllib.request, shutil

HERE = os.path.dirname(os.path.abspath(__file__))
RPC = os.environ.get("CREDITS_RPC", "https://evm-testnet.qore.host")
REST = "https://api-testnet.qore.host"
ADDR = os.environ.get("CREDITS_ADDR", "0x434f8699d537ee58e0ceccbca678faffd2c485ed")
ADA_QOR = "qor1zmxjrcwqp6578r6pl0hvfkd0ejlg5hnsxkukwj"
AUDIO = os.path.join(HERE, "web", "public", "audio")
FP = json.load(open(os.path.join(AUDIO, "fingerprints.json")))

# ---------------------------------------------------------------- keccak-256 (pure Python)
_RC = [0x0000000000000001, 0x0000000000008082, 0x800000000000808A, 0x8000000080008000, 0x000000000000808B, 0x0000000080000001,
       0x8000000080008081, 0x8000000000008009, 0x000000000000008A, 0x0000000000000088, 0x0000000080008009, 0x000000008000000A,
       0x000000008000808B, 0x800000000000008B, 0x8000000000008089, 0x8000000000008003, 0x8000000000008002, 0x8000000000000080,
       0x000000000000800A, 0x800000008000000A, 0x8000000080008081, 0x8000000000008080, 0x0000000080000001, 0x8000000080008008]
_ROT = [[0, 36, 3, 41, 18], [1, 44, 10, 45, 2], [62, 6, 43, 15, 61], [28, 55, 25, 21, 56], [27, 20, 39, 8, 14]]
M64 = (1 << 64) - 1
def _f(A):
    for rc in _RC:
        C = [A[x][0] ^ A[x][1] ^ A[x][2] ^ A[x][3] ^ A[x][4] for x in range(5)]
        D = [C[(x - 1) % 5] ^ (((C[(x + 1) % 5] << 1) | (C[(x + 1) % 5] >> 63)) & M64) for x in range(5)]
        A = [[A[x][y] ^ D[x] for y in range(5)] for x in range(5)]
        B = [[0] * 5 for _ in range(5)]
        for x in range(5):
            for y in range(5):
                r = _ROT[x][y]; v = A[x][y]
                B[y][(2 * x + 3 * y) % 5] = ((v << r) | (v >> (64 - r))) & M64 if r else v
        A = [[B[x][y] ^ ((~B[(x + 1) % 5][y]) & B[(x + 2) % 5][y]) for y in range(5)] for x in range(5)]
        A[0][0] ^= rc
    return A
def keccak256(data: bytes) -> str:
    rate = 136; p = bytearray(data); p.append(0x01)
    while len(p) % rate: p.append(0)
    p[-1] |= 0x80
    A = [[0] * 5 for _ in range(5)]
    for off in range(0, len(p), rate):
        for i in range(rate // 8):
            A[i % 5][i // 5] ^= int.from_bytes(p[off + 8 * i: off + 8 * i + 8], "little")
        A = _f(A)
    out = b"".join(A[i % 5][i // 5].to_bytes(8, "little") for i in range(4))
    return "0x" + out.hex()
assert keccak256(b"") == "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"
assert keccak256(b"a" * 135) == "0x34367dc248bbd832f4e3e69dfaac2f92638bd0bbd18f2912ba4ef454919cf446"  # one-byte pad

# ---------------------------------------------------------------- RPC + ABI helpers
def post(url, payload):
    req = urllib.request.Request(url, method="POST", data=json.dumps(payload).encode(), headers={"content-type": "application/json", "user-agent": "curl/8.5"})
    return json.load(urllib.request.urlopen(req, timeout=30))
def call(to, data):
    return post(RPC, {"jsonrpc": "2.0", "id": 1, "method": "eth_call", "params": [{"to": to, "data": "0x" + data}, "latest"]}).get("result", "0x")
def get(path):
    req = urllib.request.Request(REST + path, headers={"user-agent": "curl/8.5"})
    return json.load(urllib.request.urlopen(req, timeout=30))
def sel(sig): return keccak256(sig.encode())[2:10]
def w(n): return format(n & (2**256 - 1), "064x")
def enc_u32s(a): return w(len(a)) + "".join(w(x & 0xffffffff) for x in a)
def enc_bytes(b): return w(len(b)) + b.hex() + "00" * ((-len(b)) % 32)
def quote_ber(a, b, off):
    da = enc_u32s(a)
    return int(call(ADDR, sel("quoteBer(uint32[],uint32[],int256)") + w(96) + w(96 + len(da) // 2) + w(off) + da + enc_u32s(b)), 16)
def pqc_verify(pk, sig, msg):
    parts = [enc_bytes(pk), enc_bytes(sig), enc_bytes(msg)]
    o1 = 96; o2 = o1 + len(parts[0]) // 2; o3 = o2 + len(parts[1]) // 2
    r = call("0x0000000000000000000000000000000000000a01", sel("pqcVerify(bytes,bytes,bytes)") + w(o1) + w(o2) + w(o3) + "".join(parts))
    return r not in ("0x", "") and int(r, 16) == 1

MIN_OVERLAP = 64
def ber_bps(a, b, off):  # the contract's exact rule, in Python
    diff = cnt = 0
    for i in range(len(a)):
        j = i + off
        if 0 <= j < len(b): diff += bin((a[i] ^ b[j]) & 0xffffffff).count("1"); cnt += 1
    return 10000 if cnt < MIN_OVERLAP else diff * 10000 // (cnt * 32)
def best(a, b, span=130): return min((ber_bps(a, b, o), o) for o in range(-span, span + 1))
def commit(frames): return keccak256(b"".join(x.to_bytes(32, "big") for x in frames))  # abi.encodePacked(uint32[]) pads each item to 32 bytes

PASS = True
def check(name, ok, detail=""):
    global PASS
    PASS = PASS and bool(ok)
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f": {detail}" if detail else ""))

t0 = time.time()
print("CREDITS judge.py, contract", ADDR)

print("\n(1) the contract's fingerprint maths, against an independent matcher:")
random.seed(1); mism = 0
for _ in range(12):
    n = random.randint(64, 160); a = [random.getrandbits(32) for _ in range(n)]; b = list(a)
    for _ in range(random.randint(0, 3 * n)): k = random.randrange(n); b[k] ^= 1 << random.randrange(32)
    off = random.choice([-3, -1, 0, 0, 2, 5])
    if quote_ber(a, b, off) != ber_bps(a, b, off): mism += 1
check("12 random pairs: on-chain BER == off-chain BER, to the bit", mism == 0, f"{12 - mism}/12 exact")
a = [random.getrandbits(32) for _ in range(64)]; b = [random.getrandbits(32) for _ in range(64)]; b[63] = a[0]
check("a 1-frame overlap can never fake a match (min 64 frames)", quote_ber(b, a, -63) == 10000, f"{quote_ber(b, a, -63)} bps at offset -63")

print("\n(2) the original's on-chain commitments are the real audio in this repo:")
song = call(ADDR, sel("songs(uint256)") + w(1))[2:]
words = [song[i:i + 64] for i in range(0, len(song), 64)]
audio_hash, fp_commit = "0x" + words[0], "0x" + words[1]
with open(os.path.join(AUDIO, FP["original"]["file"]), "rb") as f: file_hash = keccak256(f.read())
check("audioHash on-chain == keccak256(midnight-oil.mp3)", audio_hash == file_hash, file_hash[:18] + "…")
check("fpCommit on-chain == keccak256(the published fingerprint)", fp_commit == commit(FP["original"]["frames"]), f"{len(FP['original']['frames'])} frames")

print("\n(3) on the real audio, the contract decides:")
orig = FP["original"]["frames"]
for key, should, label in [("reupload", True, "re-upload (trimmed, quieter, re-encoded) MATCHES"),
                           ("pitched", False, "pitched copy does NOT match on its own fingerprint"),
                           ("pitchedNormalised", True, "pitch-corrected copy MATCHES (the Tier-B claim)"),
                           ("unrelated", False, "unrelated song does NOT match")]:
    fr = FP[key]["frames"]; bps, off = best(fr, orig)
    on = quote_ber(fr, orig, off)
    check(label, (on < 3000) == should and on == bps, f"on-chain BER {on / 100:.2f}% at offset {off}")

print("\n(4) the original is live, signed by both co-writers:")
check("song #1 is live", int(words[4], 16) != 0, f"liveAt={int(words[4], 16)}")
check("2 of 2 writers signed with ML-DSA-87", int(words[6], 16) == 2 and int(words[7], 16) == 2)
check("song #1 is not frozen", int(words[5], 16) == 0)

print("\n(5) QoreChain's ML-DSA-87 verify precompile (0x…0a01):")
V = json.load(open(os.path.join(HERE, "results", "pq-vectors.json")))
pk, msg, sig = (bytes.fromhex(V[k]) for k in ("publicKey", "message", "signature"))
check("genuine signature verifies", pqc_verify(pk, sig, msg))
bad = [x for x in V["forgeries"] if pqc_verify(pk, bytes.fromhex(x["signature"]), bytes.fromhex(x.get("message", V["message"])))]
check(f"{len(V['forgeries'])} forged signatures are all rejected", not bad, f"{len(bad)} accepted")

BRIDGE = "0x0000000000000000000000000000000000000901"
RECEIPTS = "qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8"
print("\n(6) the demo writer's EVM window is scoped to this contract and the cross-VM bridge:")
win = get("/qorechain/pqc/v1/evm_window/" + ADA_QOR)
targets = sorted(t.lower() for t in win.get("allowed_targets", []))
scoped = set(targets) <= {ADDR.lower(), BRIDGE} and ADDR.lower() in targets
if win.get("live"):
    check("open window lists ONLY this contract (+ the bridge)", scoped, f"allowed_targets={targets}, cap {int(win['max_value']) / 1e6:.2f} QOR")
else:
    check("last window listed ONLY this contract (+ the bridge); none open right now", scoped, f"allowed_targets={targets}")

print("\n(7) the published audio re-fingerprints to the committed fingerprints:")
if shutil.which("fpcalc"):
    for key in ("original", "reupload", "pitched", "unrelated"):
        out = subprocess.run(["fpcalc", "-raw", "-length", "120", "-algorithm", "2", os.path.join(AUDIO, FP[key]["file"])], capture_output=True, text=True).stdout
        fr = [int(x) & 0xffffffff for x in [l for l in out.splitlines() if l.startswith("FINGERPRINT=")][0][12:].split(",")]
        same = fr == FP[key]["frames"]; d = best(fr, FP[key]["frames"])[0]
        check(f"{FP[key]['file']}", same or d < 300, "identical" if same else f"BER {d / 100:.2f}% vs committed (different fpcalc build)")
else:
    print("  [skip] fpcalc not installed (apt install libchromaprint-tools / brew install chromaprint)")

print("\n(8) the 150-track catch study (recorded; rerun with study/catch_study.py):")
r = json.load(open(os.path.join(HERE, "results", "catch-study.json")))
tot = lambda k: (sum(v["caught"] for v in r[k].values()), sum(v["of"] for v in r[k].values()))
a, b, c = tot("tierA_plain_copies"), tot("evasive_own_fingerprint"), tot("tierB_after_correction")
f1, f2 = r["false_matches_between_songs"], r["false_matches_via_correction_search"]
print(f"  plain copies {a[0]}/{a[1]} · pitch/speed/tempo on own fingerprint {b[0]}/{b[1]} · after correction {c[0]}/{c[1]}")
print(f"  false matches {f1['matched']}/{f1['pairs']} pairs · via correction search {f2['matched']}/{f2['pairs']} · exact-hash baseline {r['exact_hash_baseline']['caught']}/{r['exact_hash_baseline']['of']}")

print("\n(9) every catch writes a cross-VM receipt into CosmWasm, through the 0x0901 bridge:")
import base64
def smart(q): return get(f"/cosmwasm/wasm/v1/contract/{RECEIPTS}/smart/" + base64.b64encode(json.dumps(q).encode()).decode())["data"]
allowed = get("/qorechain/crossvm/v1/params").get("bridge_allowed_targets", [])
check("the receipts contract is on the chain's cross-VM bridge allowlist", f"cosmwasm:{RECEIPTS}" in allowed)
n = smart({"count": {}})["count"]; mine = None
for i in range(n, max(0, n - 200), -1):
    rc = smart({"receipt": {"id": i}})
    if rc["sender"] == ADA_QOR and rc["note"].startswith("credits1|caught|"): mine = rc; break
check("a CREDITS catch receipt is stored in the CosmWasm contract", mine is not None, f"receipt #{mine['id']}: {mine['note'][:60]}..." if mine else "none in the last 200")
if mine:
    f = dict(kv.split(":", 1) for kv in mine["note"].split("|")[2:])
    rcpt = post(RPC, {"jsonrpc": "2.0", "id": 1, "method": "eth_getTransactionReceipt", "params": [f["evm_tx"]]})["result"]
    topic = keccak256(b"FrozenDirect(uint256,uint256,uint256)") if "ber_bps" in f else keccak256(b"VariantResolved(uint256,bool)")
    hit = [l for l in rcpt["logs"] if l["address"].lower() == ADDR.lower() and l["topics"][0] == topic]
    check("the receipt's EVM transaction really froze that copy in this contract", rcpt["status"] == "0x1" and bool(hit) and ("ber_bps" not in f or int(hit[0]["topics"][1], 16) == int(f["copy"])), f"copy #{f['copy']}, tx {f['evm_tx'][:14]}...")

print("\n(10) a real user's own QoreX wallet sent its signature into the contract (native cross-VM call, no relayer):")
import urllib.parse
DEMO = {ADA_QOR, "qor1yl5hp5h4vaqfhpm7flqryz79y5jhu0arvnjzxn", "qor1e75vque59yn4thf7ugeumal4psv5h4mu5xkkw5", "qor1p0cgr88psp3tw43rn3ukhhynfaveeqv02mvrv3"}  # the demo's own accounts
def bech32_to_hex(a):
    CH = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"; data = [CH.index(c) for c in a[a.rindex("1") + 1:-6]]
    acc = bits = 0; out = bytearray()
    for v in data:
        acc = (acc << 5) | v; bits += 5
        while bits >= 8: bits -= 8; out.append((acc >> bits) & 0xff)
    return "0x" + out.hex()
def attrs(tx, kind): return [{a["key"]: a["value"] for a in e["attributes"]} for e in tx["events"] if e["type"] == kind]
q = urllib.parse.quote(f"crossvm_request.target_contract='{ADDR.lower()}'")
txs = get(f"/cosmos/tx/v1beta1/txs?query={q}&limit=50&order_by=2").get("tx_responses", [])
SIGN = sel("sign(uint256,uint256,bytes,bool)"); found = None
for tx in txs:
    req = attrs(tx, "crossvm_request"); m = tx["tx"]["body"]["messages"][0]
    if tx["code"] != 0 or not req or req[0].get("sender") in DEMO or m.get("@type") != "/qorechain.crossvm.v1.MsgCrossVMCall": continue
    data = base64.b64decode(m["payload"]).hex()
    if not data.startswith(SIGN): continue
    found = (tx, req[0]["sender"], int(data[8:72], 16), int(data[72:136], 16)); break
check("a wallet that is not one of the demo's accounts sent a sign() call as a native MsgCrossVMCall", found is not None, f"{found[1][:14]}..., tx {found[0]['txhash'][:12]}..." if found else "none in the latest 50 cross-VM calls")
if found:
    tx, sender, sid, wi = found
    check("the chain verified that transaction's hybrid ML-DSA-87 signature and executed the call",
          any(a.get("status") == "verified" and a.get("address") == sender for a in attrs(tx, "pqc_hybrid_verify")) and any(a.get("status") == "executed" for a in attrs(tx, "crossvm_response")))
    wr = call(ADDR, sel("writerOf(uint256,uint256)") + w(sid) + w(wi))[2:]; sw = call(ADDR, sel("songs(uint256)") + w(sid))[2:]
    sw = [sw[i:i + 64] for i in range(0, len(sw), 64)]
    check(f"that wallet is writer {wi} of song #{sid}, has signed, and the song is live",
          "0x" + wr[24:64] == bech32_to_hex(sender).lower() and int(wr[128:192], 16) == 1 and int(sw[4], 16) != 0, f"payee {('0x' + wr[24:64])[:12]}...")

print("\n(11) the Solidity PQC precompiles take transactions directly from a writer's post-quantum account:")
BLAKE_EVM = "0x27e970d2f567409b877e4fc0320bc525257e3fa3"
for name, h, pc in [("pqcKeyStatus (0x...0a02)", "0x91cf1f802fd832e8c48441f83206c9ba36854380579183af98b4fde365195b9c", "0x0000000000000000000000000000000000000a02"),
                    ("pqcVerify (0x...0a01)", "0xe0848e2a792c50917fed6924426eb08201b64759b1592683f75e8d41c343c638", "0x0000000000000000000000000000000000000a01")]:
    r = post(RPC, {"jsonrpc": "2.0", "id": 1, "method": "eth_getTransactionReceipt", "params": [h]}).get("result") or {}
    check(f"Blake's transaction to {name} is on-chain and succeeded", r.get("status") == "0x1" and (r.get("to") or "").lower() == pc and (r.get("from") or "").lower() == BLAKE_EVM, f"block {int(r.get('blockNumber', '0x0'), 16)}")

print(f"\n{'ALL CHECKS PASSED' if PASS else 'SOME CHECKS FAILED'}  ({time.time() - t0:.1f}s)")
sys.exit(0 if PASS else 1)
