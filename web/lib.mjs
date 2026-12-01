// Shared helpers for the CREDITS demo backend (QoreChain Diana testnet).
import fs from "node:fs";
import { deriveUnifiedAccount, EthNativeSigner, openEvmWindowMsg, pqcSign } from "@qorechain/sdk";
import { privateKeyToAccount } from "viem/accounts";
import { createWalletClient, createPublicClient, http, defineChain, encodePacked, keccak256 } from "viem";

export const REST = "https://api-testnet.qore.host";
export const EVM = "https://evm-testnet.qore.host";
export const CHAIN_ID = "qorechain-diana";
export const chain = defineChain({ id: 9800, name: "qore", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: [EVM] } } });
export const pub = createPublicClient({ chain, transport: http(EVM) });
export const GAS = { maxFeePerGas: 150000000000n, maxPriorityFeePerGas: 150000000000n };
export const uqor = (n) => BigInt(Math.round(n * 1e6));

export async function post(bytes) {
  const j = await fetch(REST + "/cosmos/tx/v1beta1/txs", { method: "POST", headers: { "content-type": "application/json", "user-agent": "curl/8.5" }, body: JSON.stringify({ tx_bytes: Buffer.from(bytes).toString("base64"), mode: "BROADCAST_MODE_SYNC" }) }).then(r => r.json());
  return j.tx_response || j;
}
export async function pollf(h) {
  for (let i = 0; i < 10; i++) { await new Promise(r => setTimeout(r, 1200)); const j = await fetch(REST + "/cosmos/tx/v1beta1/txs/" + h, { headers: { "user-agent": "curl/8.5" } }).then(r => r.json()).catch(() => ({})); if (j.tx_response) return j.tx_response; }
  return null;
}
export const transport = {
  async broadcastTx(b) { const t = await post(b); if (t.code && t.code !== 0) return { transactionHash: t.txhash, code: t.code, rawLog: t.raw_log, height: 0 }; const f = await pollf(t.txhash) || t; return { transactionHash: f.txhash, code: f.code || 0, rawLog: f.raw_log || "", height: Number(f.height || 0) }; }
};
export async function authState(addr) { const j = await fetch(REST + "/cosmos/auth/v1beta1/accounts/" + addr, { headers: { "user-agent": "curl/8.5" } }).then(r => r.json()); const b = j.account?.base_account || j.account || {}; return { accountNumber: Number(b.account_number || 0), sequence: Number(b.sequence || 0) }; }

// A demo writer: unified account + its native hybrid signer + an EVM wallet client.
export async function makeWriter(mnemonic) {
  const u = await deriveUnifiedAccount(mnemonic);
  const signer = new EthNativeSigner(u, { rest: REST });
  const account = privateKeyToAccount(u.privateKey);
  const wc = createWalletClient({ account, chain, transport: http(EVM) });
  return { u, signer, account, wc, addr: account.address, cosmos: u.cosmos };
}

// Open (or refresh) an unrestricted EVM window so the writer's classical key may act.
export async function ensureWindow(w, { blocks = 400, maxTxs = 60, maxQor = 8 } = {}) {
  const win = await fetch(REST + "/qorechain/pqc/v1/evm_window/" + w.cosmos, { headers: { "user-agent": "curl/8.5" } }).then(r => r.json()).catch(() => ({}));
  if (win && win.live && Number(win.remaining_blocks) > 40 && Number(win.remaining_txs) > 4) return "reused";
  const st = await authState(w.cosmos);
  const m = openEvmWindowMsg({ sender: w.cosmos, blocks, maxTxs, maxValue: String(uqor(maxQor)) });
  const r = await w.signer.signAndBroadcast(transport, { chainId: CHAIN_ID, accountNumber: st.accountNumber, sequence: st.sequence, messages: [m], fee: { amount: [{ denom: "uqor", amount: "200000" }], gas: "1500000" } });
  if (r.code !== 0) throw new Error("open window failed: " + (r.rawLog || "").slice(0, 100));
  return "opened";
}

export async function bankSend(fromWriter, toCosmos, qor) {
  const st = await authState(fromWriter.cosmos);
  const m = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: fromWriter.cosmos, toAddress: toCosmos, amount: [{ denom: "uqor", amount: String(uqor(qor)) }] } };
  const r = await fromWriter.signer.signAndBroadcast(transport, { chainId: CHAIN_ID, accountNumber: st.accountNumber, sequence: st.sequence, messages: [m], fee: { amount: [{ denom: "uqor", amount: "200000" }], gas: "400000" } });
  if (r.code !== 0) throw new Error("bankSend failed: " + (r.rawLog || "").slice(0, 100));
}

export function fp(seed) { const f = []; for (let i = 0; i < 80; i++) f.push(Number(BigInt(keccak256(encodePacked(["uint32", "uint32"], [seed, i]))) & 0xffffffffn)); return f; }
export function fpCommit(frames) { return keccak256(encodePacked(["uint32[]"], [frames])); }
export { encodePacked, keccak256 };
