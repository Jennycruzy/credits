# CREDITS

[![Built on QoreChain](https://build.qorechain.io/badge/credits.svg)](https://build.qorechain.io/p/credits)

**Catch a stolen song by its sound. Post-quantum song ownership on QoreChain.**

Co-writers sign who owns a song with post-quantum keys. When someone uploads a copy (re-encoded, trimmed, even re-pitched), the contract recognises the recording itself, freezes the copy and sends the money it earned back to the real writers.

Built on QoreChain from end to end:

- **ML-DSA-87 signatures checked on-chain** by QoreChain's `pqcKeyStatus` and `pqcVerify` precompiles, inside the contract, for every ownership, sample and payout decision.
- **Cross-VM in both directions:** writers sign from their own **QoreX wallet**, which sends a native `MsgCrossVMCall` straight into the EVM contract, and every catch writes a receipt from the EVM into **CosmWasm** through the `0x0901` bridge.
- **Hybrid post-quantum transactions** and key registration with proof of possession for every writer.
- **Scoped EVM windows** with spend caps, so a leaked classical key can only touch this contract.
- **ML-KEM-1024 sealed deal terms:** encrypted in the browser to the writer's on-chain key.
- **QoreChain AI audits:** three reports, every finding answered with a test.

| | |
|---|---|
| **Live app** (every button is a real testnet transaction) | https://credits-song.vercel.app/app |
| **Landing page** | https://credits-song.vercel.app |
| **Demo video** | https://youtu.be/L0Gl2JfT0AI |
| **Contract** (QoreChain Diana testnet, EVM chain 9800) | [`0x434f8699d537ee58e0ceccbca678faffd2c485ed`](https://testnet.qorescan.com/address/0x434f8699d537ee58e0ceccbca678faffd2c485ed) · `qor1gd8cdxw4xlh93cxwej72v786llfvfp0dnj3ef3` |
| **Verify everything in ~15 seconds** | `python3 judge.py` (no keys, no packages) |
| **Every on-chain proof on one page** | [`docs/PROOF.md`](docs/PROOF.md) |
| **Built in public** | [Launch post on X](https://x.com/jennyoliver57/status/2128270267818610860) |

## At a glance: what is built and proven on QoreChain

- **A copy caught by its sound, on-chain.** The contract itself compares two recordings' fingerprints and caught a re-upload at **3.69%** bit errors, froze it and paid its money to the real writers in the same transaction ([tx](https://testnet.qorescan.com/tx/0x8bd4e58c82dea9e8d448e4369047184895789516852baf1a6adf59deacfbe5d8)).
- **600 / 600 copies caught, 0 / 11,175 false matches** across 150 real tracks; pitched and sped-up copies **441 / 450** through a bonded challenge anyone can recompute.
- **Every ownership signature is ML-DSA-87**, checked inside the contract by QoreChain's `pqcKeyStatus` and `pqcVerify` precompiles, with domain-separated sign bytes that cannot be replayed.
- **Two real QoreX wallets** co-signed songs #22 and #23 from the live app, sending their own native `MsgCrossVMCall` into the contract: hybrid signature `verified`, call `executed`.
- **Both directions of cross-VM:** native to EVM from the wallet, and EVM to CosmWasm through the `0x0901` bridge, where every catch leaves a receipt.
- **7 / 7 live attacks refused** by the chain or the contract: forged signatures, a leaked classical key, a swapped quantum key, scoped-window escapes, a see-through ML-KEM key.
- **ML-KEM-1024 sealed deal terms**, scoped EVM windows with spend caps, sample royalties cleared by post-quantum signatures.
- **46 Foundry tests, three QoreChain AI audits, and `judge.py`**: 11 sections that re-check all of it against the live chain in about 15 seconds.

## What's at stake

A song's ownership record has to hold for a very long time. In the US, the UK and the EU, copyright lasts for the writer's life plus 70 years, so a split sheet signed today decides who gets paid for a century. Today those records are signed, if at all, with classical keys: one leaked key, or one future quantum computer, and an "earlier" claim can be forged after the fact. The money is already being taken without any of that:

- **$20.8M to $23M** in YouTube royalties: what the U.S. Department of Justice says the MediaMuv scheme in Arizona took from 2017 to 2021 by falsely claiming about **50,000 songs** it did not own. The real writers had to prove, song by song, that the music was theirs.
- **About $328M** in royalties that The Mechanical Licensing Collective could not match to a song: money owed to writers who cannot prove the match.
- **Split disputes freeze income.** While co-writers disagree about shares, publishers and collection societies hold the royalties back until the dispute is settled.

## The problem

1. **Claims are first come, first paid.** Whoever registers a recording first collects. A thief re-uploads a song and starts earning before anyone notices.
2. **Exact-hash registries miss every real copy.** Re-encode, trim, or lower the volume and the file hash changes. In our study, a hash registry caught **0 of 600** copies.
3. **Proof is slow and manual.** Writers prove ownership with emails, sessions and lawyers, long after the money has gone.
4. **Signatures that should last a century use cryptography that won't.** A classical signature on a split sheet can be forged by whoever steals the key, today, or by a quantum computer, later.

**CREDITS answers each one on-chain:** every co-writer signs the split sheet with an ML-DSA-87 key checked by QoreChain's own `pqcVerify` precompile; the contract stores the song's acoustic fingerprint commitment and compares a later copy's fingerprint itself; a match freezes the copy and redirects its income to the real writers in the same transaction.

## Verify it in seconds

You do not have to trust this README. Each check below runs against the live testnet contract.

| Time | Do this | What you will see |
|---|---|---|
| **~15 s** | `python3 judge.py` from a fresh clone (plain Python 3, no packages, no keys) | 11 sections ending in `ALL CHECKS PASSED`: the contract's fingerprint maths equals an independent matcher to the bit; the on-chain commitments are the real audio in this repo; on that audio the contract catches the re-upload (3.69%), misses the pitched copy on its own fingerprint (42.22%), catches the pitch-corrected one (3.00%) and never matches an unrelated song (39.63%); `pqcVerify` accepts a genuine ML-DSA-87 signature and rejects 8 forgeries; the writer's EVM window is scoped to this contract and the bridge; and the latest cross-VM receipt in CosmWasm traces back to the exact EVM transaction that froze the copy; and a real user's own QoreX wallet (not one of our accounts) sent its signature into the contract as a native cross-VM call, which the chain verified, making a song live; and the writer Blake's own transactions to the `pqcKeyStatus` and `pqcVerify` precompiles are on-chain and succeeded. |
| **~25 s** | Open the [live app](https://credits-song.vercel.app/app#catch), press **Register**, **Pay**, **Catch** on the re-upload card | A thief registers a re-upload, a fan pays for it, the contract matches the fingerprints at 3.69% and freezes it; the money lands in Ada's and Blake's balances, and a cross-VM receipt is written. Every step links to its transaction. |
| **~5 s** | Read [receipt #164](https://api-testnet.qore.host/cosmwasm/wasm/v1/contract/qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8/smart/eyJyZWNlaXB0Ijp7ImlkIjoxNjR9fQ==) in the CosmWasm receipts contract | `credits1|caught|copy:14|of:1|ber_bps:369|evm_tx:0xa17c2bee…`, written by Ada's account from the EVM through `0x0901`. |
| **~5 s** | Read [a real QoreX wallet's transaction](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/A7468196A65357288DE030AA1FD8BA40152C331CB6C6992E0E7010D1FFF2C86E) | `/qorechain.crossvm.v1.MsgCrossVMCall` from `qor1gekdm…g3tjuh` into the CREDITS contract, events `pqc_hybrid_verify: verified` and `crossvm_response: executed`. That wallet co-signed song #22, “Paper Lanterns”, from the QoreX Chrome extension, with no relayer. |
| **~60 s** | The [Try to break it](https://credits-song.vercel.app/app#attack) panel, or `cd web && npm ci && npm run attacks` | 7 live attacks on the post-quantum guarantees, all refused by the chain or the contract. |
| **~5 s** | Read Blake's transactions to [`pqcKeyStatus`](https://testnet.qorescan.com/tx/0x91cf1f802fd832e8c48441f83206c9ba36854380579183af98b4fde365195b9c) and [`pqcVerify`](https://testnet.qorescan.com/tx/0xe0848e2a792c50917fed6924426eb08201b64759b1592683f75e8d41c343c638) | Sent straight to `0x…0a02` and `0x…0a01` from his post-quantum account, through an EVM window scoped to just those two addresses; both succeeded. |
| **~2 s** | `forge test` | 46 contract tests pass, including a 256-run fuzz and a test for every audit finding. |
| **~1 min** | [`docs/AUDIT.md`](docs/AUDIT.md) | Three QoreChain AI audit reports (draft, final, final on the QoreChain setting: quantum readiness **HYBRID**), each finding answered with a test. |

**The numbers behind it:**

| | |
|---|---|
| Plain copies caught on-chain, 150 Creative Commons tracks | **600 / 600** |
| Pitch / speed / tempo copies caught after correction | **441 / 450** |
| False matches between different songs | **0 / 11,175** |
| Exact file-hash registry on the same copies, for comparison | 0 / 600 |
| Forged ML-DSA-87 signatures accepted by the chain (differential fuzz) | **0 / 300** |
| Live attacks the chain or contract refused | **7 / 7** |
| Contract tests (incl. a 256-run fuzz) | **46 / 46** |
| QoreChain AI audits (QCAI) | draft, final, and final on the QoreChain setting (quantum readiness **HYBRID**); every finding covered by a test |

## A complete live run

On 2026-12-02 from 14:29:54 to 14:34:15 UTC, [`web/live-run.mjs`](web/live-run.mjs) drove every feature against the live contract, through the same API the live app uses. Every step is timestamped and every transaction is on the explorer; the full record is [`results/live-run.json`](results/live-run.json).

| UTC | | What happened | Result |
|---|---|---|---|
| 14:29:54 | Original | Midnight Oil is live, signed by both co-writers with ML-DSA-87 | live=true, 2/2 signed |
| 14:29:54 | Who owns it? | the thief's re-upload, looked up against the registry | “Midnight Oil” · contract quoteBer 369 bps · MATCH |
| 14:30:00 | Re-upload | thief registers a re-encoded, trimmed, quieter copy and signs it |  [tx ↗](https://testnet.qorescan.com/tx/0x970e61b71d54675f825c7360e1518fa1cb73300e91e7a483572a5f75e404654a) |
| 14:30:03 | Re-upload | a fan pays 0.02 QOR for the copy (held in escrow) |  [tx ↗](https://testnet.qorescan.com/tx/0x9669d2eb5acabd552a29fb49e54342cc1e9c021147eba0d38cfa2ba2e9b19055) |
| 14:30:07 | Re-upload | anyone catches it: the contract compares the fingerprints itself | 3.69% bit errors at offset 20 · caught=true [tx ↗](https://testnet.qorescan.com/tx/0x8bd4e58c82dea9e8d448e4369047184895789516852baf1a6adf59deacfbe5d8) |
| 14:30:08 | Re-upload | the copy is frozen; its escrow went to the real writers | frozen=true · Ada +0.0120 · Blake +0.0080 QOR |
| 14:30:15 | Pitched copy | thief registers a copy pitched up a semitone |  [tx ↗](https://testnet.qorescan.com/tx/0xda77567f054374fa3cb473114b1bedcd05a686af3f81e1c11b129b3abf6f79ab) |
| 14:30:17 | Pitched copy | a fan pays 0.02 QOR for it |  [tx ↗](https://testnet.qorescan.com/tx/0xa5a8b973cf2075732ca9309c5310ef631dfad7daf58ab3623475ef4cf06683a2) |
| 14:30:17 | Pitched copy | the plain match misses it (its own fingerprint moved) | 42.22% · caught=false |
| 14:30:23 | Pitched copy | a challenger posts the pitch-corrected fingerprint with a bond | 3.00% vs the original · bond 0.0500 QOR · 180s dispute window [tx ↗](https://testnet.qorescan.com/tx/0x169b5c9b7eac75d54265617ab197543490c32f67e47b018ee836b865d5832d02) |
| 14:30:24 | Pitched copy | anyone rebuilds that fingerprint from the copy's published audio | 277 frames · 3.00% · identical to the posted one: true |
| 14:33:40 | Pitched copy | nobody disputed: the copy freezes, its money goes to the real writers, the bond returns | frozen=true [tx ↗](https://testnet.qorescan.com/tx/0xd1aca7130289d45d42083f95ca73e942255c58953a28a58a4c0ceb13d6a91345) |
| 14:33:44 | Sample | Cara registers “Lights Out”, sampling Midnight Oil at 15%, and signs | live=false [tx ↗](https://testnet.qorescan.com/tx/0x386d3f0a18d8110772272b1613c3fa8121df4f40440ba2e6008fe39ca2f53425) |
| 14:33:47 | Sample | Ada clears the sample with her ML-DSA-87 key | live=false [tx ↗](https://testnet.qorescan.com/tx/0xcf1ae8c830e3c934ba70efeb3fdb6cf8a194ba13291e2dd6eba59832f8276df2) |
| 14:33:50 | Sample | Blake clears it: now it goes live | live=true [tx ↗](https://testnet.qorescan.com/tx/0x2e3bb4578a01f4f89d180754362e4e09a043f4940bcd72572250dd2a555b54aa) |
| 14:33:55 | Sample | a fan pays 0.1 QOR; the contract's split | Ada 0.0090 · Blake 0.0060 · Cara 0.0850 QOR [tx ↗](https://testnet.qorescan.com/tx/0x5ff7ef33e93c3985d251c58647c5c7791f108851a18359ec48f8c32ae9c34449) |
| 14:33:56 | Sample | trying to “catch” the cleared sample as a copy | refused: cleared sample of this song |
| 14:34:01 | Your own song | a wallet account registers its own song |  [tx ↗](https://testnet.qorescan.com/tx/0xde90baedb74350c655c411ecb575b27070dbf43e9fd342e13e3a3559e39118ba) |
| 14:34:04 | Your own song | it signs with its own registered ML-DSA-87 key, in the QoreX wallet framing | live=true [tx ↗](https://testnet.qorescan.com/tx/0xa16ce79672cbde20689b60491a3affd52b91c805f3e55eefc78ceaa7a8a0e472) |
| 14:34:04 | Your own song | dropping that song again finds its new owner | song #12 · quoteBer 0 bps · MATCH |
| 14:34:07 | Sealed terms | terms sealed to Blake's on-chain ML-KEM-1024 key; only ciphertext posted |  [tx ↗](https://testnet.qorescan.com/tx/0xea893be36815d96f58f2793abaa207e2701182104343c92e5297b5cceb4c4593) |
| 14:34:07 | Sealed terms | opened with Blake's key | exact text recovered |
| 14:34:10 | Attack | 24 forged ML-DSA-87 signatures | **refused**: the genuine signature verifies; all 24 forgeries (bit flips, wrong message, truncated, empty, another key)… |
| 14:34:10 | Attack | redirect a payout with the leaked classical key | **refused**: contract reverted with `bad PQ sig`. A valid ECDSA signature from the writer's own classical key is not enough |
| 14:34:11 | Attack | classical-only transaction | **refused**: chain refused, code 20: account qor1zmxjrcwqp6578r6pl0hvfkd0ejlg5hnsxkukwj has a registered PQC key and m… |
| 14:34:12 | Attack | attacker attaches their own quantum key | **refused**: chain refused, PQC signature verification failed for qor1zmxjrcwqp6578r6pl0hvfkd0ejlg5hnsxkukwj: hybrid P… |
| 14:34:12 | Attack | pay someone through the EVM window | **refused**: EVM transaction refused, window for qor1zmxjrcwqp6578r6pl0hvfkd0ejlg5hnsxkukwj does not admit this transac… |
| 14:34:14 | Attack | spend over the window cap | **refused**: tried 0.80 QOR (the account holds 1.78) against a 0.30 QOR cap; window for qor1zmxjrcwqp6578r6pl0hvfkd0e… |
| 14:34:15 | Attack | register a see-through ML-KEM key | **refused**: chain refused, code 251: the key's t_hat part is all zero, so anything encrypted to it is readable by any… |

### With a real wallet

On 2026-12-02 at 21:50 UTC a fresh QoreX wallet (Chrome extension 0.4.6), created that evening and not one of our accounts, co-wrote “Paper Lanterns” with Ada from the live page:

| UTC | What happened | Result |
|---|---|---|
| 21:48:54 | QoreX registers the wallet's ML-DSA-87 key with its first send | `MsgRegisterPQCKeyV2` |
| 21:49:53 | Ada registers song #22, the wallet 50%, Ada 50%, and signs her half | the page finds the wallet's registered key on-chain (2,592 bytes) |
| 21:50:24 | The wallet signs the split sheet in QoreX, then approves a “Cross-VM call” that sends the signature to the contract itself | [tx](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/A7468196A65357288DE030AA1FD8BA40152C331CB6C6992E0E7010D1FFF2C86E) · hybrid signature verified · song #22 **live** |

A second fresh QoreX wallet did the same at 23:47:54 UTC: it registered its ML-DSA-87 key with its first send, then co-signed song #23 with a native cross-VM call ([tx](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/C87FD0FA3F2BA7A20F1F344FBB1F58A123FDCC1DAF5C1FA057FD58C600BC86BF) · `pqc_hybrid_verify: verified` · `crossvm_response: executed` · song #23 **live**).

`judge.py` section 10 finds the latest such transaction on its own and checks it against the contract.

### The PQC precompiles, called directly

Inside the contract, every signature goes through `pqcVerify` and `pqcKeyStatus`. On 2026-12-02 the writer Blake also called both precompiles straight from his post-quantum account, through an EVM window scoped to exactly `0x…0a01` and `0x…0a02` ([`web/precompile-proof.mjs`](web/precompile-proof.mjs), record in [`results/precompile-proof.json`](results/precompile-proof.json)):

| Block | Call | Result |
|---|---|---|
| 11173649 | `pqcKeyStatus(Blake)` | key registered · [tx](https://testnet.qorescan.com/tx/0x91cf1f802fd832e8c48441f83206c9ba36854380579183af98b4fde365195b9c) |
| 11173650 | `pqcVerify(Blake's key, his ML-DSA-87 signature, the message)` | signature verifies · [tx](https://testnet.qorescan.com/tx/0xe0848e2a792c50917fed6924426eb08201b64759b1592683f75e8d41c343c638) |

`judge.py` section 11 checks both receipts.

## What it does

1. **Find the owner of any song.** Drop an audio file on the page. Your browser fingerprints it with Chromaprint compiled to WebAssembly (the same engine as `fpcalc`, bit-identical on the song audio), so the file never leaves your device. It is compared with every registered song by the contract's own rule; the page shows the owner, the writers' shares and the contract's own verdict (`quoteBer`), and checks in your browser that the registered fingerprint is the one committed on-chain. One click licenses the song to its writers. If nobody owns it, **register it as yours** and sign with your QoreX wallet.
2. **Sign who owns it.** Co-writers sign the split sheet (audio hash, fingerprint commitment, each share and payout address) with their ML-DSA-87 keys. The contract reads each writer's registered key with `pqcKeyStatus` (`0x…0A02`) and checks the signature with `pqcVerify` (`0x…0A01`). The song is live only when every writer has signed. A writer signs in QoreX, and their own wallet sends the transaction: a native `MsgCrossVMCall` into the EVM that QoreX shows as a "Cross-VM call". It is signed with the wallet's hybrid ML-DSA-87 key, and the contract sees the writer's own address as the sender. Signatures can also be relayed, since only the writer's key can make one.
3. **License it.** A payment splits to the writers in the same transaction. A brand-new registration's income waits in escrow for 72 hours.
4. **Catch the copies.**
   - **A re-upload: trustless, one transaction.** The copy's own fingerprint still matches. The contract compares the two fingerprints itself (bit-error-rate under 30% over at least 64 aligned frames, ~8 s), freezes the copy and sends its escrow to the real writers.
   - **A pitched or sped-up copy: bonded, checkable by anyone.** A challenger posts the corrected fingerprint with a bond; the contract checks it matches the original; anyone can rebuild it from the copy's published audio. Undisputed within the window, the copy freezes and its money goes to the real writers. A dispute needs a matching bond; the loser's bond goes to the winner.
5. **Sample royalties.** A song that samples another (`registerSample`) names the original and its share, up to 50%. It goes live only when its own writers have signed **and every writer of the original has cleared the sample** with their ML-DSA-87 key (`clearSample`). From then on every payment routes the share automatically (`previewSplit`). A cleared sample can never be frozen as a copy of the song it samples, and if the sampled song is later caught as a stolen copy, the share follows the money on to the real original.
6. **Seal the side letter.** Deal terms are sealed **in the browser** to a writer's ML-KEM-1024 key, registered on QoreChain with `MsgRegisterKEMKey`. Only ciphertext goes on-chain.
7. **Leave a cross-VM receipt.** After every catch, the writer Ada's EVM account calls QoreChain's cross-VM bridge precompile (`0x0901`, `executeCrossVMCall`), which executes the CosmWasm receipts contract `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8`, one of the chain's approved bridge targets (`bridge_allowed_targets`). The receipt names the frozen copy, the original, the on-chain bit-error-rate and the catch transaction, so a CosmWasm app can see every catch without reading EVM logs.
8. **Draft with AI.** A model turns a messy co-writing agreement into a draft split sheet. It never signs and never moves money: see [`AI_USAGE.md`](AI_USAGE.md).

The audio is original music composed for this project ([`audio/compose.py`](audio/compose.py)); the copies are made from it with ffmpeg.

## QoreChain features used

| Feature | Where |
|---|---|
| `pqcVerify` precompile (ML-DSA-87) | every split-sheet signature, sample clearance and payout change: `CreditsSplit._requirePqAuth`; also called directly by a writer's account ([tx](https://testnet.qorescan.com/tx/0xe0848e2a792c50917fed6924426eb08201b64759b1592683f75e8d41c343c638)) |
| `pqcKeyStatus` precompile | the contract reads each writer's registered, possession-proven key; also called directly by a writer's account ([tx](https://testnet.qorescan.com/tx/0x91cf1f802fd832e8c48441f83206c9ba36854380579183af98b4fde365195b9c)) |
| Scoped EVM window (`MsgOpenEVMWindow`, `allowedTargets` + value cap) | every EVM transaction the example writers send is confined to this contract (and, for Ada, the cross-VM bridge): `web/lib.mjs ensureWindow` |
| Hybrid ML-DSA-87 transactions + PQC key registration with proof of possession | `@qorechain/sdk` `EthNativeSigner`, `buildRegisterPqcKeyMsg` |
| ML-KEM-1024 (`MsgRegisterKEMKey`) | sealed deal terms, sealed client-side |
| QoreX wallet (`signArbitrary`, `qorechain-msg-v1` framing) | writers sign from their own wallet: `walletSignBytes` |
| QoreX `signAndBroadcast` + native `MsgCrossVMCall` (native to EVM) | your own wallet registers your song, sends your signature and withdraws your royalties; the contract sees your address as `msg.sender`, with no EVM window and no relayer: `web/server.mjs walletPrepare` |
| Cross-VM bridge precompile `0x0901` (`executeCrossVMCall`, EVM to CosmWasm) | a receipt for every caught copy, written into a CosmWasm contract on `bridge_allowed_targets`: `web/server.mjs crossVmReceipt`, checked by `judge.py` (9) |
| QoreChain AI contract auditor (QCAI) | three reports in [`docs/audit/`](docs/audit/), including one on the QoreChain setting |

## Post-quantum security: try to break it

The promise: **a stolen classical key cannot forge who owns a song or where its money goes.** Each attack runs live from the app's *Try to break it* panel, and from the command line:

```bash
cd web && npm ci
npm run attacks          # the seven live attacks below
npm run fuzz             # 300 forged/malformed signatures vs pqcVerify, differential against @noble/post-quantum (read-only)
```

| Attack | Result on testnet |
|---|---|
| 24 forged ML-DSA-87 signatures (bit flips, wrong message, truncated, empty, another key) | all return false from `pqcVerify` |
| Redirect a writer's payout with a real ECDSA signature from her leaked classical key | contract reverts: `bad PQ sig` |
| Classical-only transaction from the writer's PQ account | chain refuses, code 20 |
| Attach the attacker's own ML-DSA-87 key to the writer's transaction | chain refuses: hybrid PQC signature verification failed |
| Use the writer's EVM window to pay anyone else | refused: not an allowed recipient |
| Move more than the window's cap (while the account can afford it) | refused: window does not admit it |
| Register an all-zero ("see-through") ML-KEM key | chain refuses, code 251 |
| Differential fuzz, 300 cases | 0 accepted, 0 disagreements with the reference library |

## How well the fingerprint works

Measured on **150 Creative Commons tracks** from the Internet Archive's netlabels collection, with the contract's exact rule. Reproduce it with `python3 study/catch_study.py` (about an hour on two cores); every track and its licence are listed in [`results/catch-study.json`](results/catch-study.json).

| Copy | Caught |
|---|---|
| Re-encoded (AAC 96k) · trimmed 15 s · quieter + low-pass · pink noise: on the copy's own fingerprint, on-chain | **600 / 600** |
| Sped up 3% · pitched up a semitone · tempo +5%: after the challenger's correction search (20 settings), bonded and recomputable | **441 / 450** |
| The same pitch/speed/tempo copies on their own fingerprint (why the bonded tier exists) | 13 / 450 |
| An exact file-hash registry, for comparison | 0 / 600 |

| Wrongly matched | |
|---|---|
| Different songs, every pair | **0 / 11,175** (closest: 36.56%) |
| An unrelated song put through the whole correction search | **0 / 150** (closest: 33.50%) |

## The contract

[`src/CreditsSplit.sol`](src/CreditsSplit.sol): registration (ids assigned by the contract), PQ-signed split sheets (raw or QoreX-framed), sample registration with PQ-signed clearances and automatic royalty routing, the licence desk and escrow, Tier-A and bonded Tier-B challenges, ML-DSA-authorised payout changes (72-hour notice, per-writer nonce), sealed-terms mailbox, public `quoteBer` and `previewSplit`. [`src/lib/Fingerprint.sol`](src/lib/Fingerprint.sol): keccak commitment and on-chain bit-error-rate (multiply-free SWAR popcount, 64-frame minimum overlap). Audited with QoreChain's AI contract auditor: [`docs/AUDIT.md`](docs/AUDIT.md).

```bash
forge test               # 46 tests, incl. a 256-run fuzz
```

## Testnet addresses (QoreChain Diana)

| Role | qor1 address | EVM address |
|---|---|---|
| CreditsSplit contract | `qor1gd8cdxw4xlh93cxwej72v786llfvfp0dnj3ef3` | `0x434f8699d537ee58e0ceccbca678faffd2c485ed` |
| Writer Ada | `qor1zmxjrcwqp6578r6pl0hvfkd0ejlg5hnsxkukwj` | `0x16cd21e1C00eA9e38f41fBeec4D9aFccBe8A5E70` |
| Writer Blake | `qor1yl5hp5h4vaqfhpm7flqryz79y5jhu0arvnjzxn` | `0x27E970d2f567409B877e4Fc0320Bc525257E3fA3` |
| Writer Cara (samples Midnight Oil) | `qor1p0cgr88psp3tw43rn3ukhhynfaveeqv02mvrv3` | `0x0Bf0819CE18062b756239C796Bdc934F599c818F` |
| Test thief (registers the copies) | `qor1e75vque59yn4thf7ugeumal4psv5h4mu5xkkw5` | `0xcFA8C07334292755DD3EE233cDf7f50C194bd77C` |

## Run it yourself

Needs Node 20+, Foundry, `ffmpeg` and `fpcalc` (Chromaprint).

```bash
forge build
cd web && npm ci
CREDITS_MNEMONIC="<funded qor1 testnet mnemonic>" npm run setup-demo   # fingerprints the audio, deploys, registers + signs the original, sets up the sampling writer, registers ML-KEM keys
npm start                                                               # http://127.0.0.1:8812
node live-run.mjs                                                       # the end-to-end run above, against your server
```

## Design choices

- **Two tiers, on purpose.** Matching a re-upload is pure arithmetic, so the contract does it alone. Undoing a pitch change needs the audio, so that claim is bonded and anyone can recompute it before it executes; a disputed claim goes to a named arbiter account (Ada's on this deployment), and the loser's bond goes to the winner.
- **First to file.** The earliest dated, post-quantum-signed sheet for a recording stands; a thief who files first is answered with off-chain evidence, and the signatures and fingerprints keep that dispute short.
- **Short windows on this deployment** so a visitor can watch a bonded challenge close; production values are 72 h escrow and 24 h dispute.
- **One page, every role.** The example writers' keys are held by the CREDITS server so a visitor can play every part; your own songs are signed and sent by your own QoreX wallet, and sealed letters are sealed in your browser.
- **Fingerprints off-chain, commitments on-chain.** Full fingerprints are published by the CREDITS server's registry; the page re-checks each one against its on-chain keccak commitment before trusting it.

## Sources

- U.S. Department of Justice: MediaMuv YouTube royalty-fraud indictment.
- Songtrust: how split sheets work; royalties withheld during a split dispute.
- The Mechanical Licensing Collective: unmatched royalties.

## License

[MIT](LICENSE).
