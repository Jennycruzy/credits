// CREDITS demo backend — drives the live contract on QoreChain Diana testnet.
// Every button in the app becomes a real on-chain transaction here.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { buildRegisterPqcKeyMsg, signProofOfPossession, pqcSign } from "@qorechain/sdk";
import { makeWriter, ensureWindow, bankSend, authState, transport, pub, GAS, CHAIN_ID, REST, fp, fpCommit } from "./lib.mjs";
import { aiDraft, aiAvailable } from "./ai.mjs";

const DIR = "/root/credits/web";
const CFG = path.join(DIR, "demo-config.json");
const cfg = JSON.parse(fs.readFileSync(CFG, "utf8"));
const ABI = JSON.parse(fs.readFileSync("/root/credits/out/CreditsSplit.sol/CreditsSplit.json", "utf8")).abi;
const ADDR = cfg.contract;
const save = () => fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2));

let ada, blake, thief;
async function registerPqc(w) {
  const st = await authState(w.cosmos);
  const pop = signProofOfPossession({ chainId: CHAIN_ID, account: w.cosmos, keypair: w.u.pqc });
  const m = buildRegisterPqcKeyMsg(w.cosmos, { pqcKeypair: w.u.pqc, keyType: "hybrid", proofOfPossession: pop });
  const r = await w.signer.signAndBroadcast(transport, { chainId: CHAIN_ID, accountNumber: st.accountNumber, sequence: st.sequence, messages: [m], fee: { amount: [{ denom: "uqor", amount: "200000" }], gas: "1200000" } });
  return r.code === 0;
}
const wait = (h) => pub.waitForTransactionReceipt({ hash: h, timeout: 45000 });
async function boot() {
  ada = await makeWriter(cfg.ada.mnemonic);
  blake = await makeWriter(cfg.blake.mnemonic);
  if (!cfg.thief) {
    const m = (await DirectSecp256k1HdWallet.generate(24, { prefix: "qor" })).mnemonic;
    thief = await makeWriter(m);
    await ensureWindow(ada);
    await bankSend(ada, thief.cosmos, 4);
    await registerPqc(thief);
    cfg.thief = { mnemonic: m, addr: thief.addr, cosmos: thief.cosmos }; save();
    console.log("created thief", thief.addr);
  } else thief = await makeWriter(cfg.thief.mnemonic);
  console.log("backend ready. contract", ADDR);
}

async function read(fn, args = []) { return pub.readContract({ address: ADDR, abi: ABI, functionName: fn, args }); }
async function writeAs(w, fn, args, opts = {}) { await ensureWindow(w); const h = await w.wc.writeContract({ address: ADDR, abi: ABI, functionName: fn, args, gas: opts.gas || 1500000n, value: opts.value || 0n, ...GAS }); return wait(h); }
async function signSheet(w, id, idx) {
  const sb = await read("splitSignBytes", [BigInt(id)]);
  const sig = pqcSign(w.u.pqc.secretKey, Uint8Array.from(Buffer.from(sb.slice(2), "hex")));
  return writeAs(w, "sign", [BigInt(id), BigInt(idx), "0x" + Buffer.from(sig).toString("hex")]);
}
const eth = (wei) => (Number(wei) / 1e18).toFixed(4);

async function state() {
  const s1 = await read("songs", [1n]);
  const out = { contract: ADDR, explorer: `https://testnet.qorescan.com/address/${ADDR}`,
    original: { id: 1, live: s1[4] !== 0n, frozen: s1[5], escrow: eth(s1[8]) },
    writers: [{ name: "Ada", share: "60%", addr: cfg.ada.addr, balance: eth(await read("balance", [cfg.ada.addr])) },
              { name: "Blake", share: "40%", addr: cfg.blake.addr, balance: eth(await read("balance", [cfg.blake.addr])) }],
    copies: [] };
  for (const c of (cfg.copies || [])) {
    const cs = await read("songs", [BigInt(c.id)]);
    out.copies.push({ id: c.id, live: cs[4] !== 0n, frozen: cs[5], escrow: eth(cs[8]) });
  }
  return out;
}

// thief registers a copy of the original (same fingerprint), signs it live
async function registerCopy() {
  const id = cfg.nextSongId++; save();
  const frames = cfg.originalFrames;
  await writeAs(thief, "register", [BigInt(id), "0x" + "22".repeat(32), fpCommit(frames), [thief.addr], [10000]], { gas: 700000n });
  await signSheet(thief, id, 0);
  (cfg.copies = cfg.copies || []).push({ id, licensed: false }); save();
  return { id };
}
async function licenseCopy(id) { const r = await writeAs(thief, "license", [BigInt(id)], { value: 20000000000000000n, gas: 400000n }); return { tx: r.transactionHash }; }
async function challenge(id) {
  const frames = cfg.originalFrames;
  const r = await writeAs(ada, "challengeDirect", [BigInt(id), 1n, 0n, frames, frames], { gas: 1200000n });
  const cs = await read("songs", [BigInt(id)]);
  return { tx: r.transactionHash, frozen: cs[5] };
}

// --- attack panel (live) ---
async function attackChangePayee() {
  // leaked classical key tries to change a payee with a bogus ML-DSA signature
  try {
    await pub.simulateContract({ address: ADDR, abi: ABI, functionName: "requestPayeeChange", args: [1n, 0n, thief.addr, "0xdead"], account: ada.account });
    return { rejected: false, detail: "UNEXPECTEDLY ACCEPTED" };
  } catch (e) { return { rejected: true, detail: (e.shortMessage || e.message || "").slice(0, 140) }; }
}
async function attackClassicalOnly() {
  // a classical-only native tx from a PQ-registered account
  const { SigningStargateClient, defaultRegistryTypes } = await import("@cosmjs/stargate");
  const { DirectSecp256k1HdWallet, Registry } = await import("@cosmjs/proto-signing");
  const { qorechainRegistryTypes, toBase } = await import("@qorechain/sdk");
  const wallet = await DirectSecp256k1HdWallet.fromMnemonic(cfg.ada.mnemonic, { prefix: "qor" });
  const [acc] = await wallet.getAccounts();
  const registry = new Registry([...defaultRegistryTypes, ...qorechainRegistryTypes]);
  const ssc = await SigningStargateClient.connectWithSigner("https://rpc-testnet.qore.host", wallet, { registry });
  const a = await authState(acc.address);
  const txRaw = await ssc.sign(acc.address, [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: acc.address, toAddress: acc.address, amount: [{ denom: "uqor", amount: "1" }] } }], { amount: [{ denom: "uqor", amount: "150000" }], gas: "1000000" }, "", { accountNumber: a.accountNumber, sequence: a.sequence, chainId: CHAIN_ID });
  const { TxRaw } = await import("cosmjs-types/cosmos/tx/v1beta1/tx");
  const t = await transport.broadcastTx(TxRaw.encode(txRaw).finish());
  return { rejected: t.code !== 0, detail: (t.rawLog || "").slice(0, 140), code: t.code };
}

const routes = {
  "GET /api/state": () => state(),
  "POST /api/register-copy": () => registerCopy(),
  "POST /api/license-copy": (b) => licenseCopy(b.id),
  "POST /api/challenge": (b) => challenge(b.id),
  "POST /api/attack/change-payee": () => attackChangePayee(),
  "POST /api/attack/classical-only": () => attackClassicalOnly(),
  "GET /api/ai-status": () => ({ available: aiAvailable() }),
  "POST /api/ai-draft": (b) => aiDraft(b.text || ""),
};

const server = http.createServer(async (req, res) => {
  const key = req.method + " " + req.url.split("?")[0];
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json", "access-control-allow-origin": "*" }); res.end(JSON.stringify(obj)); };
  if (req.method === "OPTIONS") return send(200, {});
  const h = routes[key];
  if (!h) {
    // static files
    let f = req.url === "/" ? "/index.html" : (req.url.split("?")[0]);
    if (f === "/app" || f === "/app/") f = "/app.html";
    const fp2 = path.join(DIR, "public", f);
    if (fs.existsSync(fp2) && fs.statSync(fp2).isFile()) { const ext = path.extname(fp2); res.writeHead(200, { "content-type": ext === ".html" ? "text/html" : ext === ".js" ? "text/javascript" : ext === ".css" ? "text/css" : ext === ".mp4" ? "video/mp4" : "text/plain" }); return res.end(fs.readFileSync(fp2)); }
    return send(404, { error: "not found" });
  }
  let body = {}; if (req.method === "POST") { const chunks = []; for await (const c of req) chunks.push(c); try { body = JSON.parse(Buffer.concat(chunks).toString() || "{}"); } catch {} }
  try { send(200, await h(body)); } catch (e) { console.error(e); send(500, { error: (e.message || String(e)).slice(0, 200) }); }
});
await boot();
server.listen(8812, () => console.log("CREDITS demo on :8812"));
