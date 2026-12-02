// Shared helpers for the CREDITS demo backend (QoreChain Diana testnet).
import { execFileSync } from "node:child_process";
import { deriveUnifiedAccount, EthNativeSigner, openEvmWindowMsg } from "@qorechain/sdk";
import { privateKeyToAccount } from "viem/accounts";
import { createWalletClient, createPublicClient, http, defineChain, encodePacked, keccak256 } from "viem";

export const REST = "https://api-testnet.qore.host";
export const EVM = "https://evm-testnet.qore.host";
export const CHAIN_ID = "qorechain-diana";
export const chain = defineChain({ id: 9800, name: "qore", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: [EVM] } } });
export const pub = createPublicClient({ chain, transport: http(EVM, { retryCount: 4, retryDelay: 800 }) });
// base fee on Diana is 100 gwei (minimum), suggested tip 12.5 gwei
export const GAS = { maxFeePerGas: 125000000000n, maxPriorityFeePerGas: 12500000000n };
export const uqor = (n) => BigInt(Math.round(n * 1e6));
const UA = { "user-agent": "curl/8.5" };

export async function getJson(path) { return fetch(REST + path, { headers: UA }).then(r => r.json()); }
export async function post(bytes) {
  const j = await fetch(REST + "/cosmos/tx/v1beta1/txs", { method: "POST", headers: { "content-type": "application/json", ...UA }, body: JSON.stringify({ tx_bytes: Buffer.from(bytes).toString("base64"), mode: "BROADCAST_MODE_SYNC" }) }).then(r => r.json());
  return j.tx_response || j;
}
export async function pollf(h) {
  for (let i = 0; i < 15; i++) { await new Promise(r => setTimeout(r, 1200)); const j = await getJson("/cosmos/tx/v1beta1/txs/" + h).catch(() => ({})); if (j.tx_response) return j.tx_response; }
  return null;
}
export const transport = {
  async broadcastTx(b) { const t = await post(b); if (t.code && t.code !== 0) return { transactionHash: t.txhash, code: t.code, rawLog: t.raw_log, height: 0 }; const f = await pollf(t.txhash) || t; return { transactionHash: f.txhash, code: f.code || 0, rawLog: f.raw_log || "", height: Number(f.height || 0) }; }
};
export async function authState(addr) { const j = await getJson("/cosmos/auth/v1beta1/accounts/" + addr); const b = j.account?.base_account || j.account || {}; return { accountNumber: Number(b.account_number || 0), sequence: Number(b.sequence || 0) }; }

// One queue for every transaction the backend sends, so concurrent visitors
// never race on an account's nonce or window.
let chainQueue = Promise.resolve();
export function serial(fn) { const run = chainQueue.then(fn, fn); chainQueue = run.catch(() => {}); return run; }

// A demo writer: unified account + its native hybrid signer + an EVM wallet client.
export async function makeWriter(mnemonic) {
  const u = await deriveUnifiedAccount(mnemonic);
  const signer = new EthNativeSigner(u, { rest: REST });
  const account = privateKeyToAccount(u.privateKey);
  const wc = createWalletClient({ account, chain, transport: http(EVM) });
  return { u, signer, account, wc, addr: account.address, cosmos: u.cosmos };
}

export async function nativeTx(w, messages, gas = "1200000") {
  const st = await authState(w.cosmos);
  // minimum gas price is 0.1 uqor per gas unit
  const fee = String(Math.ceil(Number(gas) * 0.1) + 1000);
  return w.signer.signAndBroadcast(transport, { chainId: CHAIN_ID, accountNumber: st.accountNumber, sequence: st.sequence, messages, fee: { amount: [{ denom: "uqor", amount: fee }], gas } });
}

export async function windowOf(w) { return getJson("/qorechain/pqc/v1/evm_window/" + w.cosmos).catch(() => ({})); }

// Open (or reuse) an EVM window for a post-quantum account. With `targets`
// the window is SCOPED: the chain refuses any EVM transaction to another
// address, and the total value + fees are capped. Pass targets = null only
// for a contract deployment (which has no target).
export async function ensureWindow(w, { targets, blocks = 400, maxTxs = 40, maxQor = 6 } = {}) {
  const want = targets ? targets.map(t => t.toLowerCase()).sort() : [];
  const win = await windowOf(w);
  const have = (win.allowed_targets || []).map(t => t.toLowerCase()).sort();
  const sameScope = JSON.stringify(have) === JSON.stringify(want);
  if (win.live && sameScope && Number(win.remaining_blocks) > 40 && Number(win.remaining_txs) > 4 && Number(win.remaining_value) > 1500000) return "reused";
  const m = openEvmWindowMsg({ sender: w.cosmos, blocks, maxTxs, maxValue: String(uqor(maxQor)), ...(targets ? { allowedTargets: targets } : {}) });
  const r = await nativeTx(w, [m], "1500000");
  if (r.code !== 0) throw new Error("open window failed: " + (r.rawLog || "").slice(0, 120));
  return "opened";
}

export async function bankSend(fromWriter, toCosmos, qor) {
  const m = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: fromWriter.cosmos, toAddress: toCosmos, amount: [{ denom: "uqor", amount: String(uqor(qor)) }] } };
  const r = await nativeTx(fromWriter, [m], "400000");
  if (r.code !== 0) throw new Error("bankSend failed: " + (r.rawLog || "").slice(0, 100));
}

// ---- acoustic fingerprints (Chromaprint via fpcalc) ----
export function fingerprintFile(path) {
  const out = execFileSync("fpcalc", ["-raw", "-length", "120", "-algorithm", "2", path], { encoding: "utf8" });
  const line = out.split("\n").find(l => l.startsWith("FINGERPRINT="));
  return line.slice(12).split(",").map(x => Number(BigInt(x) & 0xffffffffn));
}
export const MIN_OVERLAP = 64;
export function berBps(a, b, off) {
  let diff = 0, cnt = 0;
  for (let i = 0; i < a.length; i++) { const j = i + off; if (j < 0 || j >= b.length) continue; let x = (a[i] ^ b[j]) >>> 0; while (x) { diff += x & 1; x >>>= 1; } cnt++; }
  return cnt < MIN_OVERLAP ? 10000 : Math.floor(diff * 10000 / (cnt * 32));
}
export function bestOffset(a, b, span = 130) {
  let best = [10001, 0];
  for (let o = -span; o <= span; o++) { const v = berBps(a, b, o); if (v < best[0]) best = [v, o]; }
  return { bps: best[0], offset: best[1] };
}
export function fpCommit(frames) { return keccak256(encodePacked(["uint32[]"], [frames])); }
export { encodePacked, keccak256 };
