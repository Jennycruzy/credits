// The live attack panel. Each attack runs against QoreChain Diana testnet and
// should be REFUSED. Used by the demo server and runnable on its own:
//
//   node attacks.mjs                 # uses demo-config.json (the demo writers)
//   CREDITS_MNEMONIC="…" CREDITS_THIEF_MNEMONIC="…" CREDITS_CONTRACT=0x… node attacks.mjs
//
// The victim account must have a registered ML-DSA-87 key (and a little test
// QOR for the window attacks); refused transactions are not charged.
import fs from "node:fs";
import crypto from "node:crypto";
import { Registry } from "@cosmjs/proto-signing";
import { pqcSign, generatePqcKeypair, EthNativeSigner, KEM_ALGORITHM_ML_KEM_1024, qorechainRegistryTypes, openEvmWindowMsg } from "@qorechain/sdk";
import { makeWriter, ensureWindow, windowOf, nativeTx, transport, authState, pub, GAS, CHAIN_ID, REST, serial } from "./lib.mjs";

const hexOf = (u8) => "0x" + Buffer.from(u8).toString("hex");
const bytesOf = (hex) => Uint8Array.from(Buffer.from(hex.replace(/^0x/, ""), "hex"));

export function makeAttacks({ ada, thief, ADDR, ABI }) {
  const TARGETS = { targets: [ADDR] };
  const read = (fn, args = []) => pub.readContract({ address: ADDR, abi: ABI, functionName: fn, args });
const ADA_PUB = async () => (await pub.readContract({ address: "0x0000000000000000000000000000000000000a02", abi: [{ type: "function", name: "pqcKeyStatus", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "bool" }, { type: "uint8" }, { type: "bytes" }, { type: "bool" }] }], functionName: "pqcKeyStatus", args: [ada.addr] }))[2];
const VERIFY_ABI = [{ type: "function", name: "pqcVerify", stateMutability: "view", inputs: [{ type: "bytes" }, { type: "bytes" }, { type: "bytes" }], outputs: [{ type: "bool" }] }];
const verify = (pk, sig, msg) => pub.readContract({ address: "0x0000000000000000000000000000000000000a01", abi: VERIFY_ABI, functionName: "pqcVerify", args: [pk, sig, msg] }).catch(() => false);
const refused = (detail, extra = {}) => ({ rejected: true, detail: String(detail).slice(0, 220), ...extra });
const ACCEPTED = (detail) => ({ rejected: false, detail: "UNEXPECTEDLY ACCEPTED " + String(detail).slice(0, 160) });
const rawLog = (e) => (e?.details || e?.shortMessage || e?.message || String(e)).replace(/\s+/g, " ");
// the SDK wraps chain rejections ("transaction is too large (…)", "failed in module sdk with code N: …"); show the chain's own words
const chainWords = (r) => { const t = String(r.rawLog || ""); const code = r.code > 0 ? r.code : Number((/with code (\d+)/.exec(t) || [])[1]) || null; const words = t.replace(/^transaction is too large \(/, "").replace(/^transaction failed in module "sdk" with code \d+: /, "").replace(/\)\s*$/, ""); return (code ? `code ${code}: ` : "") + words; };

  const attacks = {
  // 1. 24 forged signatures against the chain's own ML-DSA-87 verifier
  async "forge-signature"() {
    const pk = await ADA_PUB();
    const msg = await read("splitSignBytes", [1n]);
    const good = pqcSign(ada.u.pqc.secretKey, bytesOf(msg));
    const okGood = await verify(pk, hexOf(good), msg);
    let accepted = 0, tried = 0;
    for (let k = 0; k < 20; k++) { const s = Uint8Array.from(good); const p = crypto.randomInt(s.length); s[p] ^= 1 << crypto.randomInt(8); tried++; if (await verify(pk, hexOf(s), msg)) accepted++; }
    const other = bytesOf(msg); other[other.length - 1] ^= 1; tried++; if (await verify(pk, hexOf(good), hexOf(other))) accepted++;
    tried++; if (await verify(pk, hexOf(good.subarray(0, 4626)), msg)) accepted++;
    tried++; if (await verify(pk, "0x", msg)) accepted++;
    const thiefKey = pqcSign(thief.u.pqc.secretKey, bytesOf(msg)); tried++; if (await verify(pk, hexOf(thiefKey), msg)) accepted++;
    if (!okGood || accepted) return ACCEPTED(`genuine=${okGood} forged accepted=${accepted}`);
    return refused(`the genuine signature verifies; all ${tried} forgeries (bit flips, wrong message, truncated, empty, another key) return false from pqcVerify (0x…0a01)`, { tried });
  },
  // 2. leaked classical key signs a payout change (ECDSA)
  async "leaked-key-payout"() {
    const msg = await read("payeeSignBytes", [1n, 0n, thief.addr]);
    const ecdsa = await ada.account.signMessage({ message: { raw: msg } });
    try { await pub.simulateContract({ address: ADDR, abi: ABI, functionName: "requestPayeeChange", args: [1n, 0n, thief.addr, ecdsa, false], account: ada.account }); return ACCEPTED("payee change"); }
    catch (e) { return refused("contract reverted: " + (rawLog(e).match(/bad PQ sig|no PQ key/)?.[0] || rawLog(e).slice(0, 100)) + " — a valid ECDSA signature from the writer's own classical key is not enough"); }
  },
  // 3. classical-only native transaction from the writer's post-quantum account:
  //    signed with the account's real classical key, but no ML-DSA half
  async "classical-only"() {
    const { defaultRegistryTypes } = await import("@cosmjs/stargate");
    const { signClassicalEth } = await import("@qorechain/sdk");
    const registry = new Registry([...defaultRegistryTypes, ...qorechainRegistryTypes]);
    const st = await authState(ada.cosmos);
    const m = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: ada.cosmos, toAddress: thief.cosmos, amount: [{ denom: "uqor", amount: "1" }] } };
    const signed = signClassicalEth({ account: ada.u, chainId: CHAIN_ID, accountNumber: st.accountNumber, sequence: st.sequence, messages: [m], fee: { amount: [{ denom: "uqor", amount: "200000" }], gas: "400000" }, encodeMessage: (x) => registry.encodeAsAny(x), signBytesVersion: "v2" });
    const t = await serial(() => transport.broadcastTx(signed.txRawBytes)).catch(e => ({ code: -1, rawLog: rawLog(e) }));
    return t.code === 0 ? ACCEPTED(t.transactionHash) : refused("chain refused — " + chainWords(t).slice(0, 170));
  },
  // 4. attacker attaches their OWN post-quantum key to the writer's transaction
  async "key-swap"() {
    const fake = { ...ada.u, pqc: generatePqcKeypair(crypto.randomBytes(32)) };
    const s = new EthNativeSigner(fake, { rest: REST });
    const st = await authState(ada.cosmos);
    const m = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: ada.cosmos, toAddress: thief.cosmos, amount: [{ denom: "uqor", amount: "1" }] } };
    const r = await serial(() => s.signAndBroadcast(transport, { chainId: CHAIN_ID, accountNumber: st.accountNumber, sequence: st.sequence, messages: [m], fee: { amount: [{ denom: "uqor", amount: "200000" }], gas: "400000" } })).catch(e => ({ code: -1, rawLog: rawLog(e) }));
    return r.code === 0 ? ACCEPTED(r.transactionHash) : refused("chain refused — " + chainWords(r).slice(0, 170));
  },
  // 5. the writer's classical EVM key sends to an address outside the scoped window
  async "window-target"() {
    return serial(async () => {
      await ensureWindow(ada, TARGETS);
      try { const h = await ada.wc.sendTransaction({ to: thief.addr, value: 1n, gas: 30000n, ...GAS }); return ACCEPTED(h); }
      catch (e) { return refused("EVM transaction refused: " + rawLog(e).replace(/.*?(window[^.]*)\..*/i, "$1").slice(0, 180)); }
    });
  },
  // 6. ...or tries to move more than the window's value cap. The account
  //    must be able to afford the amount, so a refusal can only be the cap.
  async "window-cap"() {
    return serial(async () => {
      const balU = Number((await pub.getBalance({ address: ada.addr })) / 1000000000000n); // uqor
      let w = await windowOf(ada);
      let rem = Number(w.remaining_value || 0);
      if (!w.live || rem + 1500000 > balU) {
        // open a scoped window whose cap sits well below the balance
        const cap = Math.max(300000, Math.floor((balU - 1500000) / 2));
        const r = await nativeTx(ada, [openEvmWindowMsg({ sender: ada.cosmos, blocks: 300, maxTxs: 20, maxValue: String(cap), allowedTargets: [ADDR] })], "1500000");
        if (r.code !== 0) return { rejected: false, detail: "could not open a test window: " + (r.rawLog || "").slice(0, 120) };
        w = await windowOf(ada); rem = Number(w.remaining_value);
      }
      const overU = rem + 500000; // cap + 0.5 QOR
      if (overU + 500000 > balU) return { rejected: false, detail: `balance ${(balU / 1e6).toFixed(2)} QOR is too low to test the cap honestly` };
      try { const h = await ada.wc.sendTransaction({ to: ADDR, value: BigInt(overU) * 1000000000000n, gas: 60000n, ...GAS }); return ACCEPTED(h); }
      catch (e) {
        const why = rawLog(e);
        if (!/does not admit/i.test(why)) return { rejected: false, detail: "refused for another reason, not the cap: " + why.slice(0, 140) };
        return refused(`tried ${(overU / 1e6).toFixed(2)} QOR — the account holds ${(balU / 1e6).toFixed(2)} — against a ${(rem / 1e6).toFixed(2)} QOR cap: ` + why.replace(/.*?(window[^.]*)\..*/i, "$1").slice(0, 140));
      }
    });
  },
  // 7. register a degenerate ML-KEM key (anything sealed to it would be readable by anyone)
  async "kem-degenerate"() {
    const zero = new Uint8Array(1568);
    const r = await serial(() => nativeTx(thief, [{ typeUrl: "/qorechain.pqc.v1.MsgRegisterKEMKey", value: { sender: thief.cosmos, algorithmId: KEM_ALGORITHM_ML_KEM_1024, publicKey: zero } }], "600000")).catch(e => ({ code: -1, rawLog: rawLog(e) }));
    return r.code === 0 ? ACCEPTED(r.transactionHash) : refused("chain refused — " + chainWords(r).slice(0, 170));
  },
};
  return attacks;
}

// ---- command line
if (process.argv[1] && import.meta.url === new URL("file://" + fs.realpathSync(process.argv[1])).href) {
  const dir = new URL(".", import.meta.url).pathname;
  const cfgPath = dir + "demo-config.json";
  const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, "utf8")) : {};
  const ABI = JSON.parse(fs.readFileSync(dir + "../out/CreditsSplit.sol/CreditsSplit.json", "utf8")).abi;
  const ada = await makeWriter(process.env.CREDITS_MNEMONIC || cfg.ada.mnemonic);
  const thief = await makeWriter(process.env.CREDITS_THIEF_MNEMONIC || cfg.thief.mnemonic);
  const ADDR = process.env.CREDITS_CONTRACT || cfg.contract;
  const attacks = makeAttacks({ ada, thief, ADDR, ABI });
  let bad = 0;
  for (const [name, fn] of Object.entries(attacks)) {
    const r = await fn().catch(e => ({ rejected: false, detail: "ERROR " + (e.message || e) }));
    if (!r.rejected) bad++;
    console.log(`${r.rejected ? "REFUSED " : "ACCEPTED"}  ${name.padEnd(18)} ${r.detail}`);
  }
  console.log(bad ? `\n${bad} attack(s) were NOT refused` : "\nall attacks refused");
  process.exit(bad ? 1 : 0);
}
