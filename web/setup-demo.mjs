// One-time setup: create the two demo co-writers, deploy CREDITS, seed the
// original song. Writes demo-config.json (secrets; gitignored).
import fs from "node:fs";
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { buildRegisterPqcKeyMsg, signProofOfPossession, pqcSign } from "@qorechain/sdk";
import { makeWriter, ensureWindow, bankSend, authState, transport, pub, GAS, CHAIN_ID, fp, fpCommit } from "./lib.mjs";

const ADA_MNEMONIC = process.env.CREDITS_MNEMONIC || fs.readFileSync(process.env.CREDITS_MNEMONIC_FILE || "./ada.mnemonic", "utf8").trim();
const art = JSON.parse(fs.readFileSync("/root/credits/out/CreditsSplit.sol/CreditsSplit.json", "utf8"));
const ABI = art.abi, BYTECODE = art.bytecode.object;

async function registerPqc(w) {
  const st = await authState(w.cosmos);
  const pop = signProofOfPossession({ chainId: CHAIN_ID, account: w.cosmos, keypair: w.u.pqc });
  const m = buildRegisterPqcKeyMsg(w.cosmos, { pqcKeypair: w.u.pqc, keyType: "hybrid", proofOfPossession: pop });
  const r = await w.signer.signAndBroadcast(transport, { chainId: CHAIN_ID, accountNumber: st.accountNumber, sequence: st.sequence, messages: [m], fee: { amount: [{ denom: "uqor", amount: "200000" }], gas: "1200000" } });
  return r.code === 0 ? "registered" : (r.rawLog || "").slice(0, 80);
}
async function isRegistered(cosmos) { const k = await fetch("https://api-testnet.qore.host/qorechain/pqc/v1/account/" + cosmos, { headers: { "user-agent": "curl/8.5" } }).then(r => r.json()).catch(() => ({})); return !!k.found; }
async function wait(h) { return pub.waitForTransactionReceipt({ hash: h, timeout: 45000 }); }

const ada = await makeWriter(ADA_MNEMONIC);
const blakeMnemonic = (await DirectSecp256k1HdWallet.generate(24, { prefix: "qor" })).mnemonic;
const blake = await makeWriter(blakeMnemonic);
console.log("Ada ", ada.addr, ada.cosmos);
console.log("Blake", blake.addr, blake.cosmos);

// fund Blake from Ada, then register Blake's PQC key
await ensureWindow(ada);
if (!(await isRegistered(blake.cosmos))) { await bankSend(ada, blake.cosmos, 4); console.log("funded Blake"); console.log("Blake PQC:", await registerPqc(blake)); }
await ensureWindow(blake);

// deploy final contract
const bond = 100000000000000000n; // 0.1 QOR
const dh = await ada.wc.deployContract({ abi: ABI, bytecode: BYTECODE, args: [bond, ada.addr], gas: 5000000n, ...GAS });
const ADDR = (await wait(dh)).contractAddress;
console.log("CREDITS deployed:", ADDR);

// seed the original song (id 1): Ada 60%, Blake 40%
const frames = fp(1001);
const h1 = await ada.wc.writeContract({ address: ADDR, abi: ABI, functionName: "register", args: [1n, "0x" + "11".repeat(32), fpCommit(frames), [ada.addr, blake.addr], [6000, 4000]], gas: 700000n, ...GAS });
await wait(h1);
async function signAs(w, id, idx) {
  await ensureWindow(w);
  const sb = await pub.readContract({ address: ADDR, abi: ABI, functionName: "splitSignBytes", args: [BigInt(id)] });
  const sig = pqcSign(w.u.pqc.secretKey, Uint8Array.from(Buffer.from(sb.slice(2), "hex")));
  const h = await w.wc.writeContract({ address: ADDR, abi: ABI, functionName: "sign", args: [BigInt(id), BigInt(idx), "0x" + Buffer.from(sig).toString("hex")], gas: 1500000n, ...GAS });
  return (await wait(h)).status;
}
console.log("Ada sign:", await signAs(ada, 1, 0));
console.log("Blake sign:", await signAs(blake, 1, 1));
const song = await pub.readContract({ address: ADDR, abi: ABI, functionName: "songs", args: [1n] });
console.log("song1 liveAt:", song[4].toString(), "(0 = not live)");

fs.writeFileSync("/root/credits/web/demo-config.json", JSON.stringify({
  contract: ADDR, bond: bond.toString(),
  ada: { mnemonic: ADA_MNEMONIC, addr: ada.addr, cosmos: ada.cosmos },
  blake: { mnemonic: blakeMnemonic, addr: blake.addr, cosmos: blake.cosmos },
  originalFrames: frames, nextSongId: 2, nextCopy: 0
}, null, 2));
console.log("wrote demo-config.json");
