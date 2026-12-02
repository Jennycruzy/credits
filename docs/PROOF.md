# CREDITS: every on-chain proof

Everything below is on QoreChain's Diana testnet (EVM chain 9800). Each line links to the chain itself, and `python3 judge.py` re-checks the key ones from a fresh clone in about 15 seconds, with no keys and no packages (11 sections, `ALL CHECKS PASSED`).

## The contract

- **CreditsSplit:** [`0x434f8699d537ee58e0ceccbca678faffd2c485ed`](https://testnet.qorescan.com/address/0x434f8699d537ee58e0ceccbca678faffd2c485ed) · `qor1gd8cdxw4xlh93cxwej72v786llfvfp0dnj3ef3`
- **46 Foundry tests** (`forge test`), including a 256-run fuzz and a test for every audit finding.
- **Three QoreChain AI audits** (draft, final, final on the QoreChain setting): [`docs/AUDIT.md`](AUDIT.md).

## A copy caught by its sound, end to end

The full timestamped run of 2 Dec 2026, 14:29:54 to 14:34:15 UTC, every transaction linked: [README, "A complete live run"](../README.md#a-complete-live-run) · raw record [`results/live-run.json`](../results/live-run.json).

- Re-upload caught on-chain at **3.69%** bit errors, frozen, its money sent to Ada and Blake: [catch tx](https://testnet.qorescan.com/tx/0x8bd4e58c82dea9e8d448e4369047184895789516852baf1a6adf59deacfbe5d8).
- Pitched copy caught by a bonded challenge (**3.00%** after correction), rebuilt by anyone from the copy's audio, then frozen: [freeze tx](https://testnet.qorescan.com/tx/0xd1aca7130289d45d42083f95ca73e942255c58953a28a58a4c0ceb13d6a91345).
- A cleared sample pays three writers in one transaction: [split tx](https://testnet.qorescan.com/tx/0x5ff7ef33e93c3985d251c58647c5c7791f108851a18359ec48f8c32ae9c34449).

## Post-quantum signatures

- **Real QoreX wallet** (Chrome extension 0.4.6, not one of our accounts) co-signs song #22 with a native `MsgCrossVMCall`; the chain reports `pqc_hybrid_verify: verified` and `crossvm_response: executed`: [tx A7468196…C86E](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/A7468196A65357288DE030AA1FD8BA40152C331CB6C6992E0E7010D1FFF2C86E). `judge.py` section 10.
- **A second real QoreX wallet** co-signs song #23 the same way: [tx C87FD0FA…86BF](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/C87FD0FA3F2BA7A20F1F344FBB1F58A123FDCC1DAF5C1FA057FD58C600BC86BF), `pqc_hybrid_verify: verified`, `crossvm_response: executed`.
- **`pqcKeyStatus` precompile** (0x…0a02) called directly by the writer Blake's post-quantum account: [tx](). `judge.py` section 11.
- **`pqcVerify` precompile** (0x…0a01) called directly by Blake with his own ML-DSA-87 signature: [tx](). `judge.py` section 11.
- **Forgeries refused:** `pqcVerify` accepts the genuine signature and rejects every forgery (8 in `judge.py` section 5, 24 in the live run, 785 in the differential fuzz [`web/fuzz-precompile.mjs`](../web/fuzz-precompile.mjs)).

## Seven live attacks, all refused

From the live run (re-run any time with `cd web && npm ci && npm run attacks`, or the **Try to break it** panel in the app):

| Attack | Refused by |
|---|---|
| 24 forged ML-DSA-87 signatures | `pqcVerify` |
| Redirect a payout with the leaked classical key | the contract (`bad PQ sig`) |
| Classical-only transaction from a PQC account | the chain, code 20 |
| Attacker attaches their own quantum key | the chain, hybrid PQC verification failed |
| Pay someone through the EVM window | the scoped window |
| Spend over the window cap | the window's value cap |
| Register a see-through ML-KEM key | the chain, code 251 |

## Cross-VM

- **EVM to CosmWasm:** every catch writes a receipt through the `0x0901` bridge into a CosmWasm contract on the chain's `bridge_allowed_targets`: [receipt #164](https://api-testnet.qore.host/cosmwasm/wasm/v1/contract/qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8/smart/eyJyZWNlaXB0Ijp7ImlkIjoxNjR9fQ==) traces back to the exact EVM transaction that froze the copy. `judge.py` section 9.
- **Native to EVM:** the real wallet's `MsgCrossVMCall` above.

## Sealed terms (ML-KEM-1024)

Deal terms sealed in the browser to Blake's on-chain ML-KEM-1024 key; only ciphertext goes on-chain: [tx](https://testnet.qorescan.com/tx/0xea893be36815d96f58f2793abaa207e2701182104343c92e5297b5cceb4c4593).

## The fingerprint, measured

Catch study on 150 Creative Commons tracks ([`results/catch-study.json`](../results/catch-study.json), [`study/catch_study.py`](../study/catch_study.py)): plain copies **600/600**, pitched or sped-up copies **441/450** after correction, false matches **0/11,175**. The contract's on-chain bit error rate equals an independent matcher to the bit (`judge.py` sections 1 to 3, 7 and 8).
