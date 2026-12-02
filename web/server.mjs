// CREDITS demo backend: drives the live contract on QoreChain Diana testnet.
// Every button in the app is a real transaction or a real chain query here.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { Registry } from "@cosmjs/proto-signing";
import { pqcSign, bech32ToHex, generatePqcKeypair, EthNativeSigner, KEM_ALGORITHM_ML_KEM_1024, qorechainRegistryTypes } from "@qorechain/sdk";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import { decodeEventLog, parseEther, toHex, encodeFunctionData } from "viem";
import { makeWriter, ensureWindow, windowOf, nativeTx, transport, authState, pub, GAS, CHAIN_ID, REST, getJson, serial, fingerprintFile, bestOffset, fpCommit } from "./lib.mjs";
import { aiDraft, aiAvailable } from "./ai.mjs";
import { makeAttacks } from "./attacks.mjs";

const DIR = path.dirname(new URL(import.meta.url).pathname);
const PUBLIC = path.join(DIR, "public");
const CFG = path.join(DIR, "demo-config.json");
const cfg = JSON.parse(fs.readFileSync(CFG, "utf8"));
const ABI = JSON.parse(fs.readFileSync(path.join(DIR, "../out/CreditsSplit.sol/CreditsSplit.json"), "utf8")).abi;
const FP = JSON.parse(fs.readFileSync(path.join(PUBLIC, "audio/fingerprints.json"), "utf8"));
const ADDR = cfg.contract;
const TARGETS = { targets: [ADDR] };
// QoreChain's cross-VM bridge precompile and the shared CosmWasm receipts
// contract it may call (already on x/crossvm bridge_allowed_targets).
const BRIDGE = "0x0000000000000000000000000000000000000901";
const RECEIPTS = "qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8";
const BRIDGE_ABI = [{ type: "function", name: "executeCrossVMCall", stateMutability: "nonpayable", inputs: [{ name: "targetVM", type: "uint8" }, { name: "targetContract", type: "string" }, { name: "payload", type: "bytes" }], outputs: [{ name: "result", type: "bytes" }] }];
// Ada's window is scoped to exactly two targets: CREDITS and the bridge.
const ADA_TARGETS = { targets: [ADDR, BRIDGE] };
cfg.copies = cfg.copies || {};
const save = () => fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2), { mode: 0o600 });
const explorerTx = (h) => `https://testnet.qorescan.com/tx/${h}`;

let ada, blake, thief, cara;
const read = (fn, args = []) => pub.readContract({ address: ADDR, abi: ABI, functionName: fn, args });
const wait = (h) => pub.waitForTransactionReceipt({ hash: h, timeout: 60000 });
async function writeAs(w, fn, args, { gas = 1500000n, value = 0n } = {}) {
  await ensureWindow(w, w === ada ? ADA_TARGETS : TARGETS);
  const r = await wait(await w.wc.writeContract({ address: ADDR, abi: ABI, functionName: fn, args, gas, value, ...GAS }));
  if (r.status !== "success") throw new Error(fn + " reverted on-chain");
  return r;
}
const hexOf = (u8) => "0x" + Buffer.from(u8).toString("hex");
const bytesOf = (hex) => Uint8Array.from(Buffer.from(hex.replace(/^0x/, ""), "hex"));
const eth = (wei) => (Number(wei) / 1e18).toFixed(4);
const rawLog = (e) => (e?.details || e?.shortMessage || e?.message || String(e)).replace(/\s+/g, " ");
const songView = (s) => ({ live: s[4] !== 0n, frozen: s[5], signed: Number(s[6]), writers: Number(s[7]), escrow: eth(s[8]) });

// ------------------------------------------------------------------ state
async function state(q) {
  const ids = String(q.get("ids") || "").split(",").map(Number).filter(n => n > 1 && cfg.copies[n]).slice(-6);
  const now = Number((await pub.getBlock()).timestamp); // contract time = block time
  const out = {
    contract: ADDR, explorer: `https://testnet.qorescan.com/address/${ADDR}`, counterWindow: cfg.counterWindow,
    original: { id: 1, title: "Midnight Oil", ...songView(await read("songs", [1n])) },
    writers: [{ name: "Ada", share: "60%", addr: cfg.ada.addr, balance: eth(await read("balance", [cfg.ada.addr])) },
              { name: "Blake", share: "40%", addr: cfg.blake.addr, balance: eth(await read("balance", [cfg.blake.addr])) }],
    copies: [],
  };
  for (const id of ids) {
    const c = cfg.copies[id];
    const v = { id, kind: c.kind, title: c.title, file: c.file, ...songView(await read("songs", [BigInt(id)])) };
    if (c.cid) {
      const ch = await read("variantChallenges", [BigInt(c.cid)]);
      v.challenge = { id: c.cid, resolveAt: Number(ch[4]), disputed: ch[5], resolved: ch[6], secondsLeft: Math.max(0, Number(ch[4]) - now) };
    }
    out.copies.push(v);
  }
  return out;
}

async function windowView() {
  const w = await windowOf(ada);
  return { live: w.live, allowedTargets: w.allowed_targets, remainingTxs: w.remaining_txs, remainingValueQor: (Number(w.remaining_value || 0) / 1e6).toFixed(2), remainingBlocks: w.remaining_blocks };
}

// ------------------------------------------------------------------ the thief + the catch
const COPY = {
  reupload: { title: "Midnight Oil (re-upload)", ...FP.reupload },
  pitched: { title: "Midnight Lights", ...FP.pitched },
};
async function registerCopy({ kind }) {
  const c = COPY[kind]; if (!c) throw new Error("unknown copy");
  return serial(async () => {
    const r = await writeAs(thief, "register", [c.audioHash, fpCommit(c.frames), [thief.addr], [10000]], { gas: 600000n });
    const id = Number(await read("songCount"));
    const sb = await read("splitSignBytes", [BigInt(id)]);
    const r2 = await writeAs(thief, "sign", [BigInt(id), 0n, hexOf(pqcSign(thief.u.pqc.secretKey, bytesOf(sb))), false]);
    cfg.copies[id] = { kind, title: c.title, file: c.file }; save();
    return { id, txs: [explorerTx(r.transactionHash), explorerTx(r2.transactionHash)] };
  });
}
async function licenseCopy({ id }) {
  if (!cfg.copies[id]) throw new Error("not a demo copy");
  return serial(async () => {
    const r = await writeAs(blake, "license", [BigInt(id)], { gas: 300000n, value: parseEther("0.02") });
    return { tx: explorerTx(r.transactionHash), paid: "0.02" };
  });
}
// After a catch, write a receipt into a CosmWasm contract from the EVM, through
// QoreChain's cross-VM bridge (0x0901). The receipt names the frozen copy, the
// original, the on-chain BER and the catch transaction.
const receiptQuery = (id) => `${REST}/cosmwasm/wasm/v1/contract/${RECEIPTS}/smart/${Buffer.from(JSON.stringify({ receipt: { id } })).toString("base64")}`;
async function crossVmReceipt(note) {
  try {
    await ensureWindow(ada, ADA_TARGETS);
    const args = [1, RECEIPTS, toHex(JSON.stringify({ record: { note } }))];
    const sim = await pub.simulateContract({ address: BRIDGE, abi: BRIDGE_ABI, functionName: "executeCrossVMCall", args, account: ada.account, gas: 1500000n });
    const r = await wait(await ada.wc.writeContract({ address: BRIDGE, abi: BRIDGE_ABI, functionName: "executeCrossVMCall", args, gas: 1500000n, ...GAS }));
    if (r.status !== "success") throw new Error("bridge call reverted");
    let id = null;
    try { id = JSON.parse(Buffer.from(sim.result.slice(2), "hex").toString()).id; } catch {}
    const latest = (await getJson(`/cosmwasm/wasm/v1/contract/${RECEIPTS}/smart/${Buffer.from(JSON.stringify({ latest: {} })).toString("base64")}`)).data?.receipts || [];
    const mine = latest.find(x => x.note === note && x.sender === ada.cosmos);
    if (mine) id = mine.id;
    return { ok: true, id, note, tx: explorerTx(r.transactionHash), query: id ? receiptQuery(id) : null, contract: RECEIPTS };
  } catch (e) { return { ok: false, reason: rawLog(e).slice(0, 160) }; }
}

// Tier A: the copy's OWN fingerprint matches -> trustless freeze, now.
async function catchDirect({ id }) {
  const c = cfg.copies[id]; if (!c) throw new Error("not a demo copy");
  const fpc = COPY[c.kind];
  const best = bestOffset(fpc.frames, FP.original.frames);
  const onchainBer = Number(await read("quoteBer", [fpc.frames, FP.original.frames, BigInt(best.offset)]));
  if (onchainBer >= 3000) return { caught: false, ber: onchainBer, offset: best.offset, reason: "no match: the copy's own fingerprint is too far from the original (pitch/speed changed). Tier A cannot catch it. Use the bonded challenge." };
  return serial(async () => {
    const r = await writeAs(ada, "challengeDirect", [BigInt(id), 1n, BigInt(best.offset), fpc.frames, FP.original.frames], { gas: 4000000n });
    const receipt = await crossVmReceipt(`credits1|caught|copy:${id}|of:1|ber_bps:${onchainBer}|evm_tx:${r.transactionHash}`);
    return { caught: true, ber: onchainBer, offset: best.offset, tx: explorerTx(r.transactionHash), gasUsed: r.gasUsed.toString(), receipt };
  });
}
// Tier B: a challenger posts a pitch-normalised fingerprint of the copy + a bond.
async function catchVariant({ id }) {
  const c = cfg.copies[id]; if (!c || c.kind !== "pitched") throw new Error("Tier B is for the pitched copy");
  if (c.cid) return { already: true, cid: c.cid };
  return serial(async () => {
    const n = FP.pitchedNormalised;
    const r = await writeAs(ada, "challengeVariant", [BigInt(id), 1n, BigInt(n.offset), n.frames, FP.original.frames], { gas: 4000000n, value: BigInt(cfg.bond) });
    c.cid = Number(await read("variantCount")); save();
    return { cid: c.cid, ber: n.bps, tx: explorerTx(r.transactionHash), bond: eth(BigInt(cfg.bond)), windowSeconds: cfg.counterWindow };
  });
}
// Anyone can check a Tier-B claim: re-derive the normalised fingerprint from
// the copy's published audio and compare on-chain.
async function recompute({ id }) {
  const c = cfg.copies[id]; if (!c || c.kind !== "pitched") throw new Error("only the pitched copy");
  const tmp = path.join("/tmp", "credits-norm-" + crypto.randomBytes(4).toString("hex") + ".wav");
  try {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", path.join(PUBLIC, "audio", FP.pitched.file), "-af", FP.pitchedNormalised.transform, "-c:a", "pcm_s16le", tmp]);
    const frames = fingerprintFile(tmp);
    const best = bestOffset(frames, FP.original.frames);
    const ber = Number(await read("quoteBer", [frames, FP.original.frames, BigInt(best.offset)]));
    return { frames: frames.length, offset: best.offset, ber, sameAsPosted: JSON.stringify(frames) === JSON.stringify(FP.pitchedNormalised.frames), transform: FP.pitchedNormalised.transform };
  } finally { fs.rmSync(tmp, { force: true }); }
}
async function resolve({ id }) {
  const c = cfg.copies[id]; if (!c?.cid) throw new Error("no challenge");
  return serial(async () => {
    try { await pub.simulateContract({ address: ADDR, abi: ABI, functionName: "resolveVariant", args: [BigInt(c.cid)], account: ada.account }); }
    catch (e) { const ch = await read("variantChallenges", [BigInt(c.cid)]); const left = Number(ch[4]) - Number((await pub.getBlock()).timestamp); return { ok: false, reason: left >= 0 ? `the counter-window is still open (${left + 1} s by block time), anyone can dispute until then` : rawLog(e).slice(0, 120) }; }
    const r = await writeAs(ada, "resolveVariant", [BigInt(c.cid)], { gas: 600000n });
    const receipt = await crossVmReceipt(`credits1|caught|copy:${id}|of:1|challenge:${c.cid}|evm_tx:${r.transactionHash}`);
    return { ok: true, tx: explorerTx(r.transactionHash), receipt };
  });
}

// ------------------------------------------------------------------ co-write with your own QoreX wallet
const NO_PQ_KEY = "This QoreX account has no post-quantum key on testnet yet. Two steps in QoreX: (1) if it shows mainnet, click the version number at the bottom (v0.4.6) seven times, then \"Switch to testnet (diana)\"; (2) with test QOR in the account, send any small amount (to yourself or anyone): QoreX registers your ML-DSA-87 key with your first send. Then try again.";
async function cowriteStart({ address }) {
  if (!/^qor1[02-9ac-hj-np-z]{38}$/.test(String(address))) throw new Error("expected a qor1… address");
  const hex = bech32ToHex(address);
  const st = await pub.readContract({ address: "0x0000000000000000000000000000000000000a02", abi: [{ type: "function", name: "pqcKeyStatus", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "bool" }, { type: "uint8" }, { type: "bytes" }, { type: "bool" }] }], functionName: "pqcKeyStatus", args: [hex] });
  if (!st[0] || !st[3] || st[1] !== 1) return { ok: false, reason: NO_PQ_KEY };
  return serial(async () => {
    const r = await writeAs(ada, "register", [FP.unrelated.audioHash, fpCommit(FP.unrelated.frames), [hex, ada.addr], [5000, 5000]], { gas: 700000n });
    const id = Number(await read("songCount"));
    const sb = await read("splitSignBytes", [BigInt(id)]);
    await writeAs(ada, "sign", [BigInt(id), 1n, hexOf(pqcSign(ada.u.pqc.secretKey, bytesOf(sb))), false]);
    cfg.cowrites = cfg.cowrites || {}; cfg.cowrites[id] = { address }; save();
    return { ok: true, id, evmAddress: hex, signBytes: sb, walletBytes: await read("walletSignBytes", [sb]), pubkeyBytes: (st[2].length - 2) / 2, tx: explorerTx(r.transactionHash) };
  });
}
async function cowriteSign({ id, signature }) {
  if (!cfg.cowrites?.[id]) throw new Error("not a co-write song");
  let sig = String(signature || "").trim();
  sig = /^(0x)?[0-9a-fA-F]+$/.test(sig) ? "0x" + sig.replace(/^0x/, "") : hexOf(Buffer.from(sig, "base64"));
  if ((sig.length - 2) / 2 !== 4627) throw new Error("expected a 4627-byte ML-DSA-87 signature");
  return serial(async () => {
    try { await pub.simulateContract({ address: ADDR, abi: ABI, functionName: "sign", args: [BigInt(id), 0n, sig, true], account: ada.account }); }
    catch (e) { return { ok: false, reason: (e.shortMessage || e.message || "").slice(0, 160) }; }
    const r = await writeAs(ada, "sign", [BigInt(id), 0n, sig, true]);
    const s = songView(await read("songs", [BigInt(id)]));
    return { ok: true, live: s.live, tx: explorerTx(r.transactionHash) };
  });
}

// ------------------------------------------------------------------ who owns this song? + register your own
// The registry lists every live song whose full fingerprint is published, so a
// browser can fingerprint any file and look for its owner. Anyone can check a
// listed fingerprint against the song's on-chain fpCommit (keccak256).
const REG = path.join(DIR, "registry.json");
const reg = fs.existsSync(REG) ? JSON.parse(fs.readFileSync(REG, "utf8")) : { songs: {} };
const saveReg = () => fs.writeFileSync(REG, JSON.stringify(reg));
const PQC_STATUS_ABI = [{ type: "function", name: "pqcKeyStatus", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "bool" }, { type: "uint8" }, { type: "bytes" }, { type: "bool" }] }];
const pqcStatus = (hex) => pub.readContract({ address: "0x0000000000000000000000000000000000000a02", abi: PQC_STATUS_ABI, functionName: "pqcKeyStatus", args: [hex] });
const clean = (t) => String(t || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 80);

async function registry() {
  const entries = [{ id: 1, title: "Midnight Oil", frames: FP.original.frames, writers: [{ name: "Ada", share: 6000, addr: cfg.ada.addr }, { name: "Blake", share: 4000, addr: cfg.blake.addr }] }];
  for (const [id, c] of Object.entries(cfg.cowrites || {})) entries.push({ id: Number(id), title: "Paper Lanterns", frames: FP.unrelated.frames, writers: [{ name: "co-writer", share: 5000, addr: bech32ToHex(c.address) }, { name: "Ada", share: 5000, addr: cfg.ada.addr }] });
  for (const [id, r] of Object.entries(reg.songs)) entries.push({ id: Number(id), title: r.title, frames: r.frames, writers: [{ name: r.address, share: 10000, addr: r.evm }] });
  const out = [];
  for (const e of entries) {
    const s = await read("songs", [BigInt(e.id)]);
    out.push({ ...e, live: s[4] !== 0n, frozen: s[5], fpCommit: s[1], liveAt: Number(s[4]), registeredAt: Number(s[3]) });
  }
  return { contract: ADDR, songs: out.filter(x => !x.frozen) };
}
// the contract's own verdict on a match the browser found
async function quote({ frames, songId, offset }) {
  if (!Array.isArray(frames) || frames.length < 64 || frames.length > 2048 || !frames.every(x => Number.isInteger(x) && x >= 0 && x <= 0xffffffff)) throw new Error("frames: 64–2048 uint32 values");
  const all = (await registry()).songs; const e = all.find(x => x.id === Number(songId)); if (!e) throw new Error("no such song");
  const bps = Number(await read("quoteBer", [frames, e.frames, BigInt(Math.trunc(Number(offset) || 0))]));
  return { songId: e.id, bps, match: bps < 3000 };
}
async function ownRegister({ address, title, audioHash, frames }) {
  if (!/^qor1[02-9ac-hj-np-z]{38}$/.test(String(address))) throw new Error("expected a qor1… address");
  if (!/^0x[0-9a-f]{64}$/i.test(String(audioHash))) throw new Error("audioHash");
  if (!Array.isArray(frames) || frames.length < 64 || frames.length > 2048 || !frames.every(x => Number.isInteger(x) && x >= 0 && x <= 0xffffffff)) throw new Error("fingerprint must be 64–2048 frames (about 8 s to 4 min of audio)");
  const hex = bech32ToHex(address);
  const st = await pqcStatus(hex);
  if (!st[0] || !st[3] || st[1] !== 1) return { ok: false, reason: NO_PQ_KEY };
  return serial(async () => {
    const r = await writeAs(ada, "register", [audioHash, fpCommit(frames), [hex], [10000]], { gas: 700000n });
    const id = Number(await read("songCount"));
    reg.songs[id] = { title: clean(title) || "Untitled", address, evm: hex, frames }; saveReg();
    const sb = await read("splitSignBytes", [BigInt(id)]);
    return { ok: true, id, evmAddress: hex, signBytes: sb, tx: explorerTx(r.transactionHash) };
  });
}
async function ownSign({ id, signature }) {
  if (!reg.songs[id]) throw new Error("not a song registered here");
  let sig = String(signature || "").trim();
  sig = /^(0x)?[0-9a-fA-F]+$/.test(sig) ? "0x" + sig.replace(/^0x/, "") : hexOf(Buffer.from(sig, "base64"));
  if ((sig.length - 2) / 2 !== 4627) throw new Error("expected a 4627-byte ML-DSA-87 signature");
  return serial(async () => {
    try { await pub.simulateContract({ address: ADDR, abi: ABI, functionName: "sign", args: [BigInt(id), 0n, sig, true], account: ada.account }); }
    catch (e) { return { ok: false, reason: rawLog(e).slice(0, 160) }; }
    const r = await writeAs(ada, "sign", [BigInt(id), 0n, sig, true]);
    return { ok: true, live: songView(await read("songs", [BigInt(id)])).live, tx: explorerTx(r.transactionHash) };
  });
}
// ------------------------------------------------------------------ your own wallet sends it
// A QoreX wallet can sign and broadcast a native MsgCrossVMCall into the EVM:
// the call reaches CREDITS with msg.sender = the user's own EVM address, signed
// by the user's hybrid ML-DSA-87 + classical key, with no EVM window and no
// relayer. The server only builds the message bytes (and simulates the call as
// the user first); the wallet shows it, signs it and sends it.
const XVM_TYPE = "/qorechain.crossvm.v1.MsgCrossVMCall";
const XVM_ENC = qorechainRegistryTypes.find(x => x[0] === XVM_TYPE)[1];
const checkAddr = (a) => { if (!/^qor1[02-9ac-hj-np-z]{38}$/.test(String(a))) throw new Error("expected a qor1… address"); return bech32ToHex(a); };
const toSig = (s) => { let sig = String(s || "").trim(); sig = /^(0x)?[0-9a-fA-F]+$/.test(sig) ? "0x" + sig.replace(/^0x/, "") : hexOf(Buffer.from(sig, "base64")); if ((sig.length - 2) / 2 !== 4627) throw new Error("expected a 4627-byte ML-DSA-87 signature"); return sig; };
async function walletMsg(address, fn, args) {
  const evm = checkAddr(address);
  try { await pub.simulateContract({ address: ADDR, abi: ABI, functionName: fn, args, account: evm }); }
  catch (e) { return { ok: false, reason: "the contract would refuse it: " + rawLog(e).slice(0, 140) }; }
  const payload = bytesOf(encodeFunctionData({ abi: ABI, functionName: fn, args }));
  const value = XVM_ENC.encode(XVM_ENC.fromPartial({ sender: address, sourceVm: "cosmwasm", targetVm: "evm", targetContract: ADDR, payload, funds: [] })).finish();
  return { ok: true, typeUrl: XVM_TYPE, value: [...value], call: `${fn}(…) on ${ADDR}`, from: evm };
}
async function walletPrepare({ address, action, id, signature, audioHash, frames }) {
  const evm = checkAddr(address);
  if (action === "register") {
    if (!/^0x[0-9a-f]{64}$/i.test(String(audioHash))) throw new Error("audioHash");
    if (!Array.isArray(frames) || frames.length < 64 || frames.length > 2048 || !frames.every(x => Number.isInteger(x) && x >= 0 && x <= 0xffffffff)) throw new Error("fingerprint must be 64–2048 frames");
    const st = await pqcStatus(evm);
    if (!st[0] || !st[3] || st[1] !== 1) return { ok: false, reason: NO_PQ_KEY };
    return walletMsg(address, "register", [audioHash, fpCommit(frames), [evm], [10000]]);
  }
  if (action === "sign") return walletMsg(address, "sign", [BigInt(id), 0n, toSig(signature), true]);
  if (action === "withdraw") return walletMsg(address, "withdraw", []);
  throw new Error("unknown action");
}
// After the wallet registered a song: find it on-chain and list its fingerprint.
async function walletRegistered({ address, title, audioHash, frames }) {
  const evm = checkAddr(address); const fc = fpCommit(frames);
  const n = Number(await read("songCount"));
  for (let id = n; id > Math.max(0, n - 30); id--) {
    const s = await read("songs", [BigInt(id)]);
    if (s[0].toLowerCase() !== String(audioHash).toLowerCase() || s[1] !== fc) continue;
    const w = await read("writerOf", [BigInt(id), 0n]);
    if (w[0].toLowerCase() !== evm.toLowerCase()) continue;
    reg.songs[id] = { title: clean(title) || "Untitled", address, evm, frames }; saveReg();
    return { ok: true, id, evmAddress: evm, signBytes: await read("splitSignBytes", [BigInt(id)]) };
  }
  return { ok: false, reason: "not on-chain yet" };
}
async function songStatus({ id }) { const s = songView(await read("songs", [BigInt(id)])); return { ok: true, ...s }; }
async function walletBalance({ address }) { const evm = checkAddr(address); return { ok: true, balance: eth(await read("balance", [evm])), wallet: eth(await pub.getBalance({ address: evm })) }; }

async function licenseSong({ id }) {
  const s = songView(await read("songs", [BigInt(id)]));
  if (!s.live || s.frozen) throw new Error("not licensable");
  return serial(async () => {
    const r = await writeAs(blake, "license", [BigInt(id)], { gas: 400000n, value: parseEther("0.01") });
    return { tx: explorerTx(r.transactionHash), paid: "0.01" };
  });
}

// ------------------------------------------------------------------ sample royalties
// Cara's "Lights Out" samples Midnight Oil and offers its writers 15% of every
// payment. It goes live only when Cara has signed AND Ada and Blake have cleared it.
cfg.samples = cfg.samples || {};
async function sampleView(id) {
  const s = songView(await read("songs", [BigInt(id)]));
  const sm = await read("sampleOf", [BigInt(id)]);
  const cleared = [Boolean(await read("sampleCleared", [BigInt(id), 0n])), Boolean(await read("sampleCleared", [BigInt(id), 1n]))];
  const pv = await read("previewSplit", [BigInt(id), parseEther("0.1")]);
  return { id, title: "Lights Out", parentId: Number(sm[0]), shareBps: Number(sm[1]), cleared, ...s,
    preview: { paid: "0.1", toOriginal: eth(pv[0]), originalId: Number(pv[1]), toWriters: eth(pv[2]), ada: eth(pv[0] * 6000n / 10000n), blake: eth(pv[0] * 4000n / 10000n), cara: eth(pv[2]) } };
}
async function sampleRegister() {
  return serial(async () => {
    const r = await writeAs(ada, "registerSample", [FP.sample.audioHash, fpCommit(FP.sample.frames), [cfg.cara.addr], [10000], 1n, 1500], { gas: 800000n });
    const id = Number(await read("songCount"));
    const sb = await read("splitSignBytes", [BigInt(id)]);
    const r2 = await writeAs(ada, "sign", [BigInt(id), 0n, hexOf(pqcSign(cara.u.pqc.secretKey, bytesOf(sb))), false]);
    cfg.samples[id] = { at: Date.now() }; save();
    return { id, txs: [explorerTx(r.transactionHash), explorerTx(r2.transactionHash)], ...(await sampleView(id)) };
  });
}
async function sampleClear({ id, who }) {
  if (!cfg.samples[id]) throw new Error("not a demo sample");
  const i = Number(who); if (i !== 0 && i !== 1) throw new Error("who: 0 (Ada) or 1 (Blake)");
  return serial(async () => {
    const w = i === 0 ? ada : blake;
    const cb = await read("clearSignBytes", [BigInt(id)]);
    const r = await writeAs(ada, "clearSample", [BigInt(id), BigInt(i), hexOf(pqcSign(w.u.pqc.secretKey, bytesOf(cb))), false]);
    return { tx: explorerTx(r.transactionHash), ...(await sampleView(id)) };
  });
}
async function sampleLicense({ id }) {
  if (!cfg.samples[id]) throw new Error("not a demo sample");
  return serial(async () => {
    const r = await writeAs(thief, "license", [BigInt(id)], { gas: 400000n, value: parseEther("0.1") });
    return { tx: explorerTx(r.transactionHash), ...(await sampleView(id)) };
  });
}
// a cleared sample contains the original's audio: it must not be "caught" as a copy
async function sampleCatch({ id }) {
  if (!cfg.samples[id]) throw new Error("not a demo sample");
  try { await pub.simulateContract({ address: ADDR, abi: ABI, functionName: "challengeDirect", args: [BigInt(id), 1n, 0n, FP.sample.frames, FP.original.frames], account: ada.account }); return { refused: false }; }
  catch (e) { return { refused: true, reason: (rawLog(e).match(/cleared sample of this song|no match|frozen/) || [rawLog(e).slice(0, 80)])[0] }; }
}

// ------------------------------------------------------------------ sealed deal terms (ML-KEM-1024)
const WRITERS = () => [{ name: "Ada", w: ada, seed: cfg.kem.ada }, { name: "Blake", w: blake, seed: cfg.kem.blake }];
async function kemKeys() {
  const out = [];
  for (const { name, w } of WRITERS()) { const k = await getJson("/qorechain/pqc/v1/kem/" + w.cosmos); out.push({ name, cosmos: w.cosmos, publicKey: k.key?.public_key, algorithm: k.key?.algorithm_name }); }
  return { songId: 1, writers: out };
}
async function sealPost({ writerIndex, kemCiphertext, box }) {
  const i = Number(writerIndex); if (i !== 0 && i !== 1) throw new Error("writer 0 or 1");
  const ct = String(kemCiphertext), bx = String(box);
  if (!/^0x[0-9a-f]{3136}$/i.test(ct)) throw new Error("ML-KEM-1024 ciphertext must be 1568 bytes");
  if (!/^0x[0-9a-f]+$/i.test(bx) || bx.length > 2 + 8192) throw new Error("bad box");
  return serial(async () => {
    const r = await writeAs(ada, "postSealedTerms", [1n, BigInt(i), ct, bx], { gas: 600000n });
    return { tx: explorerTx(r.transactionHash), hash: r.transactionHash };
  });
}
// Opening needs the writer's ML-KEM secret key. In a real deployment that key
// lives on the writer's device; for the two demo writers the demo server holds it.
async function openSealed({ hash }) {
  if (!/^0x[0-9a-f]{64}$/i.test(String(hash))) throw new Error("tx hash");
  const rc = await pub.getTransactionReceipt({ hash });
  const log = rc.logs.find(l => l.address.toLowerCase() === ADDR.toLowerCase());
  const ev = decodeEventLog({ abi: ABI, data: log.data, topics: log.topics });
  if (ev.eventName !== "SealedTerms") throw new Error("not a sealed-terms tx");
  const idx = Number(ev.args.writerIndex);
  const { name, seed } = WRITERS()[idx];
  const { secretKey } = ml_kem1024.keygen(bytesOf(seed));
  const shared = ml_kem1024.decapsulate(bytesOf(ev.args.kemCiphertext), secretKey);
  const key = crypto.hkdfSync("sha256", shared, new Uint8Array(0), Buffer.from(`credits-terms-v1|${ev.args.songId}|${idx}`), 32);
  const box = bytesOf(ev.args.box);
  const d = crypto.createDecipheriv("aes-256-gcm", Buffer.from(key), box.subarray(0, 12));
  d.setAuthTag(box.subarray(box.length - 16));
  const text = Buffer.concat([d.update(box.subarray(12, box.length - 16)), d.final()]).toString("utf8");
  return { writer: name, text, block: rc.blockNumber.toString() };
}

// ------------------------------------------------------------------ attack panel (live), see attacks.mjs
let attacks;
// ------------------------------------------------------------------ http
const routes = {
  "GET /api/state": (b, q) => state(q),
  "GET /api/window": () => windowView(),
  "GET /api/fingerprints": () => ({ reupload: { bps: FP.reupload.bps, offset: FP.reupload.offset, how: FP.reupload.how }, pitched: { bps: FP.pitched.bps, how: FP.pitched.how }, normalised: { bps: FP.pitchedNormalised.bps }, unrelated: { bps: FP.unrelated.bps }, frames: { original: FP.original.frames.length } }),
  "POST /api/copy": (b) => registerCopy(b),
  "POST /api/license": (b) => licenseCopy(b),
  "POST /api/catch-direct": (b) => catchDirect(b),
  "POST /api/catch-variant": (b) => catchVariant(b),
  "POST /api/recompute": (b) => recompute(b),
  "POST /api/resolve": (b) => resolve(b),
  "POST /api/cowrite/start": (b) => cowriteStart(b),
  "POST /api/cowrite/sign": (b) => cowriteSign(b),
  "GET /api/registry": () => registry(),
  "POST /api/quote": (b) => quote(b),
  "POST /api/own/register": (b) => ownRegister(b),
  "POST /api/wallet/prepare": (b) => walletPrepare(b),
  "POST /api/wallet/registered": (b) => walletRegistered(b),
  "POST /api/wallet/balance": (b) => walletBalance(b),
  "POST /api/song/status": (b) => songStatus(b),
  "POST /api/own/sign": (b) => ownSign(b),
  "POST /api/license-song": (b) => licenseSong(b),
  "POST /api/sample/register": () => sampleRegister(),
  "POST /api/sample/clear": (b) => sampleClear(b),
  "POST /api/sample/license": (b) => sampleLicense(b),
  "POST /api/sample/catch": (b) => sampleCatch(b),
  "GET /api/sample": (b, q) => cfg.samples[Number(q.get("id"))] ? sampleView(Number(q.get("id"))) : { error: "no such sample" },
  "GET /api/kem": () => kemKeys(),
  "POST /api/seal": (b) => sealPost(b),
  "POST /api/open": (b) => openSealed(b),
  "GET /api/ai-status": () => ({ available: aiAvailable() }),
  "POST /api/ai-draft": (b) => aiDraft(b.text || ""),
};
for (const name of ["forge-signature", "leaked-key-payout", "classical-only", "key-swap", "window-target", "window-cap", "kem-degenerate"]) routes["POST /api/attack/" + name] = () => attacks[name]();

// light per-visitor limit on anything that sends a transaction
const hits = new Map();
function limited(ip, key) {
  if (!key.startsWith("POST") || key.includes("ai-draft") || key.includes("recompute")) return false;
  const now = Date.now(), arr = (hits.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
  arr.push(now); hits.set(ip, arr); return arr.length > 40;
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".mp4": "video/mp4", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".wasm": "application/wasm", ".md": "text/plain; charset=utf-8" };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const key = req.method + " " + url.pathname;
  // the page may also be served from another host (a static mirror), so the API answers any origin; it uses no cookies
  const cors = url.pathname.startsWith("/api/") ? { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type", "access-control-max-age": "86400" } : {};
  if (req.method === "OPTIONS" && url.pathname.startsWith("/api/")) { res.writeHead(204, cors); return res.end(); }
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", ...cors }); res.end(JSON.stringify(obj)); };
  const h = routes[key];
  if (!h) {
    if (req.method !== "GET" && req.method !== "HEAD") return send(405, { error: "method" });
    let f = url.pathname === "/" ? "/index.html" : (url.pathname === "/app" || url.pathname === "/app/" || url.pathname === "/app.html") ? "/app/index.html" : url.pathname;
    let full;
    try { full = path.resolve(PUBLIC, "." + decodeURIComponent(f)); } catch { return send(400, { error: "bad path" }); }
    if (!full.startsWith(PUBLIC + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return send(404, { error: "not found" });
    const size = fs.statSync(full).size, type = TYPES[path.extname(full)] || "application/octet-stream";
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
    if (range && (type.startsWith("audio") || type.startsWith("video"))) {
      const start = range[1] ? Number(range[1]) : 0, end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      res.writeHead(206, { "content-type": type, "content-range": `bytes ${start}-${end}/${size}`, "accept-ranges": "bytes", "content-length": end - start + 1 });
      return fs.createReadStream(full, { start, end }).pipe(res);
    }
    const dl = url.searchParams.has("download") ? { "content-disposition": `attachment; filename="${path.basename(full)}"` } : {};
    res.writeHead(200, { "content-type": type, "content-length": size, "accept-ranges": "bytes", ...dl });
    return fs.createReadStream(full).pipe(res);
  }
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",").pop().trim(); // nginx appends the real client last
  if (limited(ip, key)) return send(429, { error: "Easy: that's a lot of transactions from one visitor. Try again in a few minutes." });
  let body = {};
  if (req.method === "POST") { const chunks = []; let n = 0; for await (const c of req) { n += c.length; if (n > 256 * 1024) return send(413, { error: "too large" }); chunks.push(c); } try { body = JSON.parse(Buffer.concat(chunks).toString() || "{}"); } catch {} }
  try { send(200, await h(body, url.searchParams)); } catch (e) { console.error(key, e); send(500, { error: rawLog(e).slice(0, 220) }); }
});

async function boot() {
  ada = await makeWriter(cfg.ada.mnemonic);
  blake = await makeWriter(cfg.blake.mnemonic);
  thief = await makeWriter(cfg.thief.mnemonic);
  cara = await makeWriter(cfg.cara.mnemonic);
  attacks = makeAttacks({ ada, thief, ADDR, ABI });
  console.log("backend ready. contract", ADDR);
}
await boot();
const PORT = Number(process.env.PORT || 8812);
server.listen(PORT, "127.0.0.1", () => console.log("CREDITS demo on 127.0.0.1:" + PORT));
