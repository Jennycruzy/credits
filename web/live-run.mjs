// One end-to-end run of every CREDITS feature against the live contract on
// QoreChain Diana testnet, through the same API the demo page uses. Every
// step is timestamped; every transaction is linked. Writes results/live-run.json.
//
//   node live-run.mjs [http://127.0.0.1:8812]
//   (optional) CREDITS_OWNER_MNEMONIC_FILE / CREDITS_OWNER_PQC_SEED_FILE:
//   a QoreX-style account whose ML-DSA-87 key is registered on testnet, used
//   to register and sign a song exactly as the QoreX wallet frames it.
import fs from "node:fs";
import crypto from "node:crypto";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import { generatePqcKeypair, pqcSign } from "@qorechain/sdk";

const API = (process.argv[2] || "http://127.0.0.1:8812") + "/api/";
const OUT = new URL("../results/live-run.json", import.meta.url).pathname;
const FP = JSON.parse(fs.readFileSync(new URL("./public/audio/fingerprints.json", import.meta.url), "utf8"));
// reads retry on a transient RPC hiccup; writes never retry blindly
async function get(p) { for (let i = 0; ; i++) { const j = await fetch(API + p).then(r => r.json()).catch(e => ({ error: String(e) })); if (!j.error || i >= 5) return j; await new Promise(r => setTimeout(r, 3000)); } }
const post = (p, b = {}) => fetch(API + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then(r => r.json());
const steps = [];
function step(section, what, data) {
  const s = { at: new Date().toISOString(), section, what, ...data };
  steps.push(s);
  console.log(`${s.at}  ${section.padEnd(14)} ${what}${data.result ? "  ->  " + data.result : ""}${data.tx ? "  " + data.tx : ""}`);
  if (data.error) throw new Error(what + ": " + data.error);
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const pct = (bps) => (bps / 100).toFixed(2) + "%";

const st0 = await get("state");
const meta = { contract: st0.contract, explorer: st0.explorer, startedAt: new Date().toISOString() };

// ---- 1. the original
step("original", "Midnight Oil is live, signed by both co-writers with ML-DSA-87", { result: `live=${st0.original.live}, ${st0.original.signed}/${st0.original.writers} signed` });

// ---- 2. who owns this song? (owner lookup + the contract's own verdict)
{
  const q = await post("quote", { frames: FP.reupload.frames, songId: 1, offset: FP.reupload.offset });
  step("owner lookup", "the thief's re-upload, looked up against the registry", { result: `“Midnight Oil” · contract quoteBer ${q.bps} bps · ${q.match ? "MATCH" : "no match"}`, error: q.error });
}

// ---- 3. Tier A: a re-upload, caught on-chain in one transaction
{
  const c = await post("copy", { kind: "reupload" }); step("tier A", "thief registers a re-encoded, trimmed, quieter copy and signs it", { tx: c.txs?.[0], error: c.error, songId: c.id });
  const l = await post("license", { id: c.id }); step("tier A", "a fan pays 0.02 QOR for the copy (held in escrow)", { tx: l.tx, error: l.error });
  const before = (await get("state")).writers.map(w => +w.balance);
  const k = await post("catch-direct", { id: c.id }); step("tier A", "anyone catches it: the contract compares the fingerprints itself", { tx: k.tx, result: `${pct(k.ber)} bit errors at offset ${k.offset} · caught=${k.caught}`, error: k.error });
  const after = await get(`state?ids=${c.id}`);
  step("tier A", "the copy is frozen; its escrow went to the real writers", { result: `frozen=${after.copies[0].frozen} · Ada +${(+after.writers[0].balance - before[0]).toFixed(4)} · Blake +${(+after.writers[1].balance - before[1]).toFixed(4)} QOR` });
}

// ---- 4. Tier B: a pitched copy, caught through a bonded challenge
{
  const c = await post("copy", { kind: "pitched" }); step("tier B", "thief registers a copy pitched up a semitone", { tx: c.txs?.[0], error: c.error, songId: c.id });
  const l = await post("license", { id: c.id }); step("tier B", "a fan pays 0.02 QOR for it", { tx: l.tx, error: l.error });
  const d = await post("catch-direct", { id: c.id }); step("tier B", "the plain match misses it (its own fingerprint moved)", { result: `${pct(d.ber)} · caught=${d.caught}` });
  const v = await post("catch-variant", { id: c.id }); step("tier B", "a challenger posts the pitch-corrected fingerprint with a bond", { tx: v.tx, result: `${pct(v.ber)} vs the original · bond ${v.bond} QOR · ${v.windowSeconds}s dispute window`, error: v.error });
  const r = await post("recompute", { id: c.id }); step("tier B", "anyone rebuilds that fingerprint from the copy's published audio", { result: `${r.frames} frames · ${pct(r.ber)} · identical to the posted one: ${r.sameAsPosted}`, error: r.error });
  for (let i = 0; i < 120; i++) { const s = await get(`state?ids=${c.id}`); if (s.copies?.[0]?.challenge?.secondsLeft === 0) break; await sleep(10000); }
  await sleep(8000);
  let x; for (let i = 0; i < 12; i++) { x = await post("resolve", { id: c.id }); if (x.ok) break; await sleep(10000); }
  const s = await get(`state?ids=${c.id}`);
  step("tier B", "nobody disputed: the copy freezes, its money goes to the real writers, the bond returns", { tx: x.tx, result: `frozen=${s.copies[0].frozen}`, error: x.ok ? undefined : x.reason });
}

// ---- 5. sample royalties
{
  const r = await post("sample/register"); step("samples", "Cara registers “Lights Out”, sampling Midnight Oil at 15%, and signs", { tx: r.txs?.[0], result: `live=${r.live}`, error: r.error, songId: r.id });
  const a = await post("sample/clear", { id: r.id, who: 0 }); step("samples", "Ada clears the sample with her ML-DSA-87 key", { tx: a.tx, result: `live=${a.live}`, error: a.error });
  const b = await post("sample/clear", { id: r.id, who: 1 }); step("samples", "Blake clears it — now it goes live", { tx: b.tx, result: `live=${b.live}`, error: b.error });
  const l = await post("sample/license", { id: r.id }); step("samples", "a fan pays 0.1 QOR; the contract's split", { tx: l.tx, result: `Ada ${l.preview.ada} · Blake ${l.preview.blake} · Cara ${l.preview.cara} QOR`, error: l.error });
  const k = await post("sample/catch", { id: r.id }); step("samples", "trying to “catch” the cleared sample as a copy", { result: k.refused ? `refused: ${k.reason}` : "NOT refused" });
}

// ---- 6. register your own song, signed exactly as QoreX frames it
if (process.env.CREDITS_OWNER_ADDRESS && process.env.CREDITS_OWNER_PQC_SEED_FILE) {
  const K = generatePqcKeypair(Uint8Array.from(Buffer.from(fs.readFileSync(process.env.CREDITS_OWNER_PQC_SEED_FILE, "utf8").trim(), "hex")));
  const r = await post("own/register", { address: process.env.CREDITS_OWNER_ADDRESS, title: "Paper Lanterns", audioHash: FP.unrelated.audioHash, frames: FP.unrelated.frames });
  step("own song", "a wallet account registers its own song", { tx: r.tx, error: r.error || (r.ok ? undefined : r.reason), songId: r.id });
  const framed = Buffer.concat([Buffer.from("qorechain-msg-v1|qorechain-diana|"), Buffer.from(r.signBytes.slice(2), "hex")]);
  const g = await post("own/sign", { id: r.id, signature: Buffer.from(pqcSign(K.secretKey, framed)).toString("base64") });
  step("own song", "it signs with its own registered ML-DSA-87 key, in the QoreX wallet framing", { tx: g.tx, result: `live=${g.live}`, error: g.error || (g.ok ? undefined : g.reason) });
  const q = await post("quote", { frames: FP.unrelated.frames, songId: r.id, offset: 0 });
  step("own song", "dropping that song again finds its new owner", { result: `song #${r.id} · quoteBer ${q.bps} bps · ${q.match ? "MATCH" : "no match"}` });
}

// ---- 7. sealed side letter (ML-KEM-1024)
{
  const keys = await get("kem"); const w = keys.writers[1];
  const terms = "Side letter for Midnight Oil: Blake gets a 5% producer point on sync deals over $10k.";
  const { cipherText, sharedSecret } = ml_kem1024.encapsulate(Uint8Array.from(Buffer.from(w.publicKey, "base64")));
  const key = crypto.hkdfSync("sha256", sharedSecret, new Uint8Array(0), Buffer.from("credits-terms-v1|1|1"), 32);
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv("aes-256-gcm", Buffer.from(key), iv);
  const box = Buffer.concat([iv, c.update(terms, "utf8"), c.final(), c.getAuthTag()]);
  const p = await post("seal", { writerIndex: 1, kemCiphertext: "0x" + Buffer.from(cipherText).toString("hex"), box: "0x" + box.toString("hex") });
  step("sealed terms", "terms sealed to Blake's on-chain ML-KEM-1024 key; only ciphertext posted", { tx: p.tx, error: p.error });
  const o = await post("open", { hash: p.hash });
  step("sealed terms", "opened with Blake's key", { result: o.text === terms ? "exact text recovered" : "MISMATCH", error: o.error });
}

// ---- 8. the attacks
for (const a of ["forge-signature", "leaked-key-payout", "classical-only", "key-swap", "window-target", "window-cap", "kem-degenerate"]) {
  const r = await post("attack/" + a);
  step("attack", a, { result: (r.rejected ? "REFUSED — " : "NOT REFUSED — ") + String(r.detail || r.error).slice(0, 150) });
}

meta.finishedAt = new Date().toISOString();
fs.writeFileSync(OUT, JSON.stringify({ ...meta, steps }, null, 1));
console.log("wrote", OUT);
