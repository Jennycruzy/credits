// Sends one on-chain transaction to each of QoreChain's two Solidity PQC
// precompiles from Blake's post-quantum account, through an EVM window scoped
// to exactly those two addresses, so the calls are recorded on-chain.
import fs from "node:fs";
import { encodeFunctionData } from "viem";
import { pqcSign } from "@qorechain/sdk";
import { makeWriter, ensureWindow, pub, GAS } from "./lib.mjs";
const cfg = JSON.parse(fs.readFileSync(new URL("./demo-config.json", import.meta.url)));
const VERIFY = "0x0000000000000000000000000000000000000a01", STATUS = "0x0000000000000000000000000000000000000a02";
const hx = b => "0x" + Buffer.from(b).toString("hex");
const w = await makeWriter(cfg.blake.mnemonic);
console.log("window:", await ensureWindow(w, { targets: [VERIFY, STATUS], blocks: 200, maxTxs: 6, maxQor: 2 }));
const msg = Buffer.from("credits: Blake verifies his own ML-DSA-87 signature on QoreChain");
const sig = pqcSign(w.u.pqc.secretKey, msg);
const STATUS_ABI = [{ type: "function", name: "pqcKeyStatus", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "bool" }, { type: "uint8" }, { type: "bytes" }, { type: "bool" }] }];
const VERIFY_ABI = [{ type: "function", name: "pqcVerify", stateMutability: "view", inputs: [{ type: "bytes" }, { type: "bytes" }, { type: "bytes" }], outputs: [{ type: "bool" }] }];
const st = await pub.readContract({ address: STATUS, abi: STATUS_ABI, functionName: "pqcKeyStatus", args: [w.addr] });
const ok = await pub.readContract({ address: VERIFY, abi: VERIFY_ABI, functionName: "pqcVerify", args: [st[2], hx(sig), hx(msg)] });
console.log("view: registered", st[0], "verify", ok);
const out = {};
for (const [name, to, data] of [
  ["pqcKeyStatus", STATUS, encodeFunctionData({ abi: STATUS_ABI, functionName: "pqcKeyStatus", args: [w.addr] })],
  ["pqcVerify", VERIFY, encodeFunctionData({ abi: VERIFY_ABI, functionName: "pqcVerify", args: [st[2], hx(sig), hx(msg)] })]]) {
  const h = await w.wc.sendTransaction({ to, data, gas: 3000000n, ...GAS });
  const r = await pub.waitForTransactionReceipt({ hash: h });
  out[name] = { tx: h, status: r.status, block: Number(r.blockNumber) };
  console.log(name, h, r.status, Number(r.blockNumber));
}
fs.writeFileSync(new URL("../results/precompile-proof.json", import.meta.url), JSON.stringify({ account: w.addr, cosmos: w.cosmos, message: msg.toString(), keyRegistered: st[0], signatureVerifies: ok, ...out }, null, 2) + "\n");
