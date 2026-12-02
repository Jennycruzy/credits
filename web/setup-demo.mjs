// One-time setup for the live demo:
//  1. fingerprints the demo audio (Chromaprint),
//  2. deploys CreditsSplit,
//  3. registers the original song "Midnight Oil" (Ada 60 / Blake 40) and
//     relays both writers' ML-DSA-87 signatures, so it goes live,
//  4. registers ML-KEM-1024 keys for Ada and Blake (for sealed deal terms).
// Writes demo-config.json (holds demo secrets; gitignored) and the public
// fingerprint file the app and judge.py use.
//
//   CREDITS_MNEMONIC="<funded qor1 testnet mnemonic>" node setup-demo.mjs
import fs from "node:fs";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { buildRegisterPqcKeyMsg, signProofOfPossession, pqcSign, KEM_ALGORITHM_ML_KEM_1024 } from "@qorechain/sdk";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import { makeWriter, ensureWindow, bankSend, nativeTx, pub, GAS, CHAIN_ID, getJson, fingerprintFile, bestOffset, fpCommit, keccak256 } from "./lib.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const WEB = ROOT + "web/";
const CFG = WEB + "demo-config.json";

const old = fs.existsSync(CFG) ? JSON.parse(fs.readFileSync(CFG, "utf8")) : {};
const art = JSON.parse(fs.readFileSync(ROOT + "out/CreditsSplit.sol/CreditsSplit.json", "utf8"));
const ABI = art.abi, BYTECODE = art.bytecode.object;
const wait = (h) => pub.waitForTransactionReceipt({ hash: h, timeout: 60000 });

// ---- 1. audio + fingerprints ----
const A = ROOT + "audio/", PUB = WEB + "public/audio/";
fs.mkdirSync(PUB, { recursive: true });
for (const f of ["midnight-oil.mp3", "copy-reupload.m4a", "copy-pitched.mp3", "paper-lanterns.mp3", "lights-out.mp3"]) fs.copyFileSync(A + f, PUB + f);
// Tier B: the challenger's pitch-normalised version of the pitched copy
execFileSync("ffmpeg", ["-v", "error", "-y", "-i", PUB + "copy-pitched.mp3", "-af", "asetrate=44100/1.0595,aresample=44100,atempo=1.0595", "-c:a", "pcm_s16le", A + "copy-pitched-normalised.wav"]);
const fileHash = (p) => keccak256(fs.readFileSync(p));
const fp = {
  original: fingerprintFile(PUB + "midnight-oil.mp3"),
  reupload: fingerprintFile(PUB + "copy-reupload.m4a"),
  pitched: fingerprintFile(PUB + "copy-pitched.mp3"),
  pitchedNormalised: fingerprintFile(A + "copy-pitched-normalised.wav"),
  unrelated: fingerprintFile(PUB + "paper-lanterns.mp3"),
  sample: fingerprintFile(PUB + "lights-out.mp3"),
};
const vs = (k) => bestOffset(fp[k], fp.original);
const fingerprints = {
  note: "Chromaprint (fpcalc -raw -algorithm 2) fingerprints of the demo audio. offset/bps = best alignment against the original, by the contract's own BER rule.",
  tool: execFileSync("fpcalc", ["-version"], { encoding: "utf8" }).trim(),
  original: { file: "midnight-oil.mp3", audioHash: fileHash(PUB + "midnight-oil.mp3"), frames: fp.original },
  reupload: { file: "copy-reupload.m4a", audioHash: fileHash(PUB + "copy-reupload.m4a"), frames: fp.reupload, ...vs("reupload"), how: "trimmed 2.5 s, -6 dB, low-pass 5 kHz, AAC 96k" },
  pitched: { file: "copy-pitched.mp3", audioHash: fileHash(PUB + "copy-pitched.mp3"), frames: fp.pitched, ...vs("pitched"), how: "pitched up one semitone, same tempo, MP3 128k" },
  pitchedNormalised: { from: "copy-pitched.mp3", transform: "asetrate=44100/1.0595,aresample=44100,atempo=1.0595", frames: fp.pitchedNormalised, ...vs("pitchedNormalised") },
  unrelated: { file: "paper-lanterns.mp3", audioHash: fileHash(PUB + "paper-lanterns.mp3"), frames: fp.unrelated, ...vs("unrelated") },
  sample: { file: "lights-out.mp3", audioHash: fileHash(PUB + "lights-out.mp3"), frames: fp.sample, ...vs("sample"), how: "a new track by Cara with a loop from Midnight Oil mixed in" },
};
fs.writeFileSync(PUB + "fingerprints.json", JSON.stringify(fingerprints));
for (const k of ["reupload", "pitched", "pitchedNormalised", "unrelated"]) console.log(k.padEnd(18), "BER", (fingerprints[k].bps / 100).toFixed(2) + "%", "offset", fingerprints[k].offset);

// ---- 2. accounts + deploy ----
const ADA_MNEMONIC = process.env.CREDITS_MNEMONIC || old.ada?.mnemonic;
const ada = await makeWriter(ADA_MNEMONIC);
const blakeM = old.blake?.mnemonic || (await DirectSecp256k1HdWallet.generate(24, { prefix: "qor" })).mnemonic;
const blake = await makeWriter(blakeM);
const thiefM = old.thief?.mnemonic || (await DirectSecp256k1HdWallet.generate(24, { prefix: "qor" })).mnemonic;
const thief = await makeWriter(thiefM);
const caraM = old.cara?.mnemonic || (await DirectSecp256k1HdWallet.generate(24, { prefix: "qor" })).mnemonic;
const cara = await makeWriter(caraM); // writes a song that samples Midnight Oil
const pqcOf = async (w) => (await getJson("/qorechain/pqc/v1/account/" + w.cosmos).catch(() => ({}))).found;
for (const w of [blake, thief, cara]) {
  if (!(await pqcOf(w))) {
    await bankSend(ada, w.cosmos, w === cara ? 0.6 : 3);
    const pop = signProofOfPossession({ chainId: CHAIN_ID, account: w.cosmos, keypair: w.u.pqc });
    const r = await nativeTx(w, [buildRegisterPqcKeyMsg(w.cosmos, { pqcKeypair: w.u.pqc, keyType: "hybrid", proofOfPossession: pop })]);
    console.log("PQC key", w.cosmos, r.code === 0 ? "registered" : r.rawLog);
  }
}
await ensureWindow(ada, { targets: null, maxTxs: 4, blocks: 60 }); // deployment only: a creation has no target
const BOND = 50000000000000000n; // 0.05 QOR
const COUNTER = 180n; // Tier-B window on this demo deployment: 3 minutes (production: 24 h)
const dh = await ada.wc.deployContract({ abi: ABI, bytecode: BYTECODE, args: [BOND, ada.addr, 72n * 3600n, COUNTER, 72n * 3600n, CHAIN_ID], gas: 6000000n, ...GAS });
const ADDR = (await wait(dh)).contractAddress;
console.log("CREDITS deployed:", ADDR);

// from here on every EVM window is scoped to the contract alone
await ensureWindow(ada, { targets: [ADDR] });
const write = async (w, fn, args, gas = 1500000n, value = 0n) => { await ensureWindow(w, { targets: [ADDR] }); const r = await wait(await w.wc.writeContract({ address: ADDR, abi: ABI, functionName: fn, args, gas, value, ...GAS })); if (r.status !== "success") throw new Error(fn + " reverted"); return r; };
const read = (fn, args = []) => pub.readContract({ address: ADDR, abi: ABI, functionName: fn, args });

// ---- 3. original song, signed by both writers (Ada relays both) ----
await write(ada, "register", [fingerprints.original.audioHash, fpCommit(fp.original), [ada.addr, blake.addr], [6000, 4000]], 900000n);
const sb = Buffer.from((await read("splitSignBytes", [1n])).slice(2), "hex");
for (const [i, w] of [[0, ada], [1, blake]]) await write(ada, "sign", [1n, BigInt(i), "0x" + Buffer.from(pqcSign(w.u.pqc.secretKey, sb)).toString("hex"), false]);
const s1 = await read("songs", [1n]);
console.log("Midnight Oil live at", s1[4].toString());

// ---- 4. ML-KEM-1024 keys for sealed deal terms ----
const kem = {};
for (const [name, w] of [["ada", ada], ["blake", blake]]) {
  const seed = old.kem?.[name] || crypto.randomBytes(64).toString("hex");
  const { publicKey } = ml_kem1024.keygen(Uint8Array.from(Buffer.from(seed, "hex")));
  const onchain = await getJson("/qorechain/pqc/v1/kem/" + w.cosmos).catch(() => ({}));
  if (onchain.key?.public_key !== Buffer.from(publicKey).toString("base64")) {
    const r = await nativeTx(w, [{ typeUrl: "/qorechain.pqc.v1.MsgRegisterKEMKey", value: { sender: w.cosmos, algorithmId: KEM_ALGORITHM_ML_KEM_1024, publicKey } }]);
    console.log("KEM key", name, r.code === 0 ? "registered" : r.rawLog);
  }
  kem[name] = seed;
}

fs.writeFileSync(CFG, JSON.stringify({
  contract: ADDR, bond: BOND.toString(), counterWindow: Number(COUNTER),
  ada: { mnemonic: ADA_MNEMONIC, addr: ada.addr, cosmos: ada.cosmos },
  blake: { mnemonic: blakeM, addr: blake.addr, cosmos: blake.cosmos },
  thief: { mnemonic: thiefM, addr: thief.addr, cosmos: thief.cosmos },
  cara: { mnemonic: caraM, addr: cara.addr, cosmos: cara.cosmos },
  kem,
}, null, 2));
fs.chmodSync(CFG, 0o600);
fs.rmSync(WEB + "registry.json", { force: true }); // songs registered on a previous deployment
console.log("wrote demo-config.json");
