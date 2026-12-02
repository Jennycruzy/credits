// Differential test of QoreChain's ML-DSA-87 verify precompile (0x…0a01)
// against an independent implementation (@noble/post-quantum). Read-only:
// plain eth_call, no account, no funds.
//
//   node fuzz-precompile.mjs [cases]     (default 300)
//
// Every forged or malformed signature must return false on-chain, exactly as
// the reference library says; the genuine one must return true.
import crypto from "node:crypto";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { createPublicClient, http } from "viem";

const pub = createPublicClient({ transport: http("https://evm-testnet.qore.host") });
const ABI = [{ type: "function", name: "pqcVerify", stateMutability: "view", inputs: [{ type: "bytes" }, { type: "bytes" }, { type: "bytes" }], outputs: [{ type: "bool" }] }];
const hx = (u) => "0x" + Buffer.from(u).toString("hex");
const chain = (pk, sig, msg) => pub.readContract({ address: "0x0000000000000000000000000000000000000a01", abi: ABI, functionName: "pqcVerify", args: [hx(pk), hx(sig), hx(msg)] }).catch(() => false);

const N = Number(process.argv[2] || 300);
const { publicKey: pk, secretKey: sk } = ml_dsa87.keygen(new Uint8Array(32).fill(7));
const other = ml_dsa87.keygen(new Uint8Array(32).fill(9));
const msg = new TextEncoder().encode("credits-split-v1 | Midnight Oil | Ada 6000 | Blake 4000");
const sig = ml_dsa87.sign(sk, msg);
const CT = 64, ZEND = 4544, SLEN = 4627, rnd = (n) => crypto.randomInt(n);

let n = 0, accepted = 0; const mismatches = [];
async function check(tag, s, m = msg, k = pk) {
  const ref = ml_dsa87.verify(k, m, s), got = await chain(k, s, m);
  n++; if (got) accepted++;
  if (ref !== got) mismatches.push({ tag, ref, got });
}
const mut = (f) => { const s = Uint8Array.from(sig); f(s); return s; };

// genuine
if (!(await chain(pk, sig, msg))) { console.log("FAIL: the genuine signature does not verify on-chain"); process.exit(1); }
// structural edge cases
await check("wrong message", sig, Uint8Array.from([...msg.slice(0, -1), msg[msg.length - 1] ^ 1]));
await check("empty message", sig, new Uint8Array(0));
await check("another writer's key", sig, msg, other.publicKey);
await check("another writer's signature", ml_dsa87.sign(other.secretKey, msg));
await check("truncated by 1", sig.subarray(0, SLEN - 1));
await check("padded by 1", Uint8Array.from([...sig, 0]));
await check("empty signature", new Uint8Array(0));
await check("all-zero signature", new Uint8Array(SLEN));
await check("c-tilde zeroed", mut(s => s.fill(0, 0, CT)));
await check("hint all 0xff", mut(s => s.fill(0xff, ZEND)));
await check("hint all zero", mut(s => s.fill(0, ZEND)));
await check("hint count above omega", mut(s => { s[SLEN - 1] = 200; }));
// random fuzz over the three regions of the signature
for (let t = n; t < N; t++) {
  const r = Math.random();
  await check("fuzz", mut(s => {
    if (r < 0.4) { for (let i = 0, k = 1 + rnd(8); i < k; i++) s[ZEND + rnd(SLEN - ZEND)] ^= 1 + rnd(255); }        // hint
    else if (r < 0.8) { for (let i = 0, k = 1 + rnd(4); i < k; i++) s[CT + rnd(ZEND - CT)] ^= 1 << rnd(8); }          // z
    else { for (let i = 0, k = 1 + rnd(4); i < k; i++) s[rnd(CT)] ^= 1 + rnd(255); }                                   // c-tilde
  }));
}
console.log(`genuine signature: verifies on-chain`);
console.log(`${n} forged/malformed cases: ${accepted} accepted on-chain, ${mismatches.length} disagreements with the reference library`);
if (mismatches.length) console.log(mismatches.slice(0, 10));
process.exit(accepted || mismatches.length ? 1 : 0);
