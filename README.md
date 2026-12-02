# CREDITS

**Post-quantum song ownership, licensing and copy-catching — on QoreChain.**

A scheme took an estimated $20.8–23 million in YouTube royalties by claiming about 50,000 songs it didn't own, and the real writers had to prove, song by song, that the music was theirs. CREDITS makes that proof instant. Co-writers sign who owns a song with post-quantum keys. When a thief uploads a copy — re-encoded, trimmed, even re-pitched — the contract catches it **by the song's own sound** and sends the money it earned back to the real writers. Anyone can drop a song on the page to find out who owns it, and a song that samples another pays the original's writers their cut on every play.

- **Live demo:** https://credits.38-49-216-59.sslip.io/app
- **Demo video:** https://credits.38-49-216-59.sslip.io/credits-demo.mp4
- **Network:** QoreChain Diana testnet (EVM chain 9800)
- **Contract:** [`0x434f8699d537ee58e0ceccbca678faffd2c485ed`](https://testnet.qorescan.com/address/0x434f8699d537ee58e0ceccbca678faffd2c485ed)

## Check it yourself in under a minute

```bash
python3 judge.py        # plain Python 3, no keys, no packages
```

It talks to the live contract and checks, from scratch:

| | Check | Result |
|---|---|---|
| 1 | On-chain fingerprint maths == an independent matcher, to the bit; a tiny overlap can never fake a match | 12/12 exact |
| 2 | The original's on-chain `audioHash` and `fpCommit` are the real audio and fingerprint in this repo | keccak equal |
| 3 | On that audio the contract catches the re-upload, misses the pitched copy on its own fingerprint, catches the pitch-corrected one, and does not match an unrelated song | 3.69% · 42.22% · 3.00% · 39.63% |
| 4 | The original is live, signed by 2 of 2 writers with ML-DSA-87 | live |
| 5 | QoreChain's `pqcVerify` precompile accepts a genuine ML-DSA-87 signature and rejects 8 forgeries (vectors from an independent library) | 0 accepted |
| 6 | The demo writer's EVM window lists **only** this contract | scoped |
| 7 | With `fpcalc` installed: the published audio re-fingerprints to the committed fingerprints | identical |

Then open the [live demo](https://credits.38-49-216-59.sslip.io/app) — every button is a real transaction.

## What happens

0. **Find the owner of any song.** Drop an audio file on the page. Your browser fingerprints it with Chromaprint compiled to WebAssembly — the same engine as `fpcalc`, and bit-identical on the demo audio — so the audio never leaves your device. It is compared with every registered song by the contract's own rule; the page shows the owner, the writers' shares, the contract's own verdict (`quoteBer`) and checks in your browser that the registered fingerprint is the one committed on-chain. One click licenses it to its writers. If nobody owns it, you can **register it as yours** and sign with your QoreX wallet.
1. **Sign.** Co-writers sign the split sheet — the song's audio hash, its acoustic-fingerprint commitment, each writer's share and payout address — with their ML-DSA-87 keys. The contract fetches each writer's registered key with `pqcKeyStatus` (`0x…0A02`) and checks the signature with `pqcVerify` (`0x…0A01`). The song is live only when every writer has signed. Anyone may relay a signature, so a writer can sign straight from the **QoreX** wallet and pay no gas.
2. **License.** Anyone pays to license a song and the money splits to the writers in the same transaction. A brand-new registration's income waits in escrow for 72 hours.
3. **Catch.**
   - **The re-upload — trustless, one transaction.** The copy's own fingerprint still matches. The contract compares the two fingerprints itself (bit-error-rate below 30% over at least 64 aligned frames, ~8 s of audio), freezes the copy and sends its escrow to the real writers.
   - **The pitched copy — bonded, checkable by anyone.** Pitch and speed changes move the fingerprint, and a chain cannot listen to audio. A challenger posts the pitch-corrected fingerprint with a bond; the contract checks that it matches the original. Anyone can rebuild that fingerprint from the copy's published audio (the app has a **Check** button that does exactly this). If no writer of the copy disputes within the window (24 h in production; 3 minutes of block time on the demo deployment), the copy freezes and its money goes to the real writers. A dispute needs a matching bond, and the loser's bond goes to the winner.
4. **Sample royalties.** A song that samples another (`registerSample`) names the original and the share its writers get — up to 50%. It cannot go live until its own writers have signed **and every writer of the original has cleared the sample** with their ML-DSA-87 key (`clearSample`). From then on every payment routes the share to the original's writers automatically (`previewSplit` shows the split). A cleared sample can never be frozen as a copy of the song it samples, and if the sampled "original" is later caught as a stolen copy, the share follows the money on to the real original.
5. **Seal the side letter.** Deal terms are sealed **in the browser** to a writer's ML-KEM-1024 key, registered on QoreChain with `MsgRegisterKEMKey`. Only ciphertext goes on-chain (the `SealedTerms` event).
6. **Draft with AI.** A model turns a messy co-writing agreement into a draft split sheet. It never signs and never moves money — see [`AI_USAGE.md`](AI_USAGE.md).

The demo audio is original music composed for this project ([`audio/compose.py`](audio/compose.py)); the copies are made from it with ffmpeg.

## QoreChain features used

| Feature | Where |
|---|---|
| `pqcVerify` precompile (ML-DSA-87) | every split-sheet signature and payout change — `CreditsSplit._requirePqAuth` |
| `pqcKeyStatus` precompile | the contract reads each writer's registered, possession-proven key |
| Scoped EVM window (`MsgOpenEVMWindow`, `allowedTargets` + value cap) | every EVM transaction the demo writers send is confined to this contract — `web/lib.mjs ensureWindow` |
| Hybrid ML-DSA-87 transactions + PQC key registration with proof of possession | `@qorechain/sdk` `EthNativeSigner`, `buildRegisterPqcKeyMsg` |
| ML-KEM-1024 (`MsgRegisterKEMKey`) | sealed deal terms, sealed client-side |
| QoreX wallet (`signArbitrary`, `qorechain-msg-v1` framing) | writers sign from their own wallet — `walletSignBytes` |

## Post-quantum security — try to break it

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
| Move more than the window's cap | refused: window does not admit it |
| Register an all-zero ("see-through") ML-KEM key | chain refuses, code 251 |
| Differential fuzz, 300 cases | 0 accepted, 0 disagreements with the reference library |

## How well the fingerprint works

Measured on **150 Creative Commons tracks** from the Internet Archive's netlabels collection, with the contract's exact rule (bit-error-rate under 30% over at least 64 aligned frames). Reproduce it with `python3 study/catch_study.py` (about an hour on two cores); full results with every track and its licence in [`results/catch-study.json`](results/catch-study.json).

| Copy | Caught |
|---|---|
| Re-encoded (AAC 96k) · trimmed 15 s · quieter + low-pass · pink noise — on the copy's own fingerprint, on-chain | **600 / 600** |
| Sped up 3% · pitched up a semitone · tempo +5% — on the copy's own fingerprint | 13 / 450 |
| The same pitch/speed/tempo copies after the challenger's correction search (20 settings) — bonded, recomputable | **441 / 450** |
| An exact file-hash registry, for comparison | 0 / 600 |

| Wrongly matched | |
|---|---|
| Different songs, every pair | **0 / 11,175** (closest: 36.56%) |
| An unrelated song put through the whole correction search | **0 / 150** (closest: 33.50%) |

The correction search brings an unrelated song closest to the line, which is why that tier is bonded and open to dispute rather than automatic.

## The contract

[`src/CreditsSplit.sol`](src/CreditsSplit.sol) — registration (ids assigned by the contract), PQ-signed split sheets (raw or QoreX-framed), sample registration with PQ-signed clearances and automatic royalty routing, the licence desk and escrow, Tier-A and bonded Tier-B challenges, ML-DSA-authorised payout changes (72-hour notice, per-writer nonce), sealed-terms mailbox, public `quoteBer` and `previewSplit`. [`src/lib/Fingerprint.sol`](src/lib/Fingerprint.sol) — keccak commitment and on-chain bit-error-rate (multiply-free SWAR popcount, 64-frame minimum overlap).

```bash
forge test               # 43 tests, incl. a 256-run fuzz
```

## Testnet addresses (QoreChain Diana)

| Role | qor1 address | EVM address |
|---|---|---|
| CreditsSplit contract | `qor1gd8cdxw4xlh93cxwej72v786llfvfp0dnj3ef3` | `0x434f8699d537ee58e0ceccbca678faffd2c485ed` |
| Demo writer Ada | `qor1zmxjrcwqp6578r6pl0hvfkd0ejlg5hnsxkukwj` | `0x16cd21e1C00eA9e38f41fBeec4D9aFccBe8A5E70` |
| Demo writer Blake | `qor1yl5hp5h4vaqfhpm7flqryz79y5jhu0arvnjzxn` | `0x27E970d2f567409B877e4Fc0320Bc525257E3fA3` |
| Demo writer Cara (samples Midnight Oil) | `qor1p0cgr88psp3tw43rn3ukhhynfaveeqv02mvrv3` | `0x0Bf0819CE18062b756239C796Bdc934F599c818F` |
| Demo thief (registers the copies) | `qor1e75vque59yn4thf7ugeumal4psv5h4mu5xkkw5` | `0xcFA8C07334292755DD3EE233cDf7f50C194bd77C` |

## Run the demo yourself

Needs Node 20+, Foundry, `ffmpeg` and `fpcalc` (Chromaprint).

```bash
forge build
cd web && npm ci
CREDITS_MNEMONIC="<funded qor1 testnet mnemonic>" npm run setup-demo   # fingerprints the audio, deploys, registers + signs the original, sets up the sampling writer, registers ML-KEM keys
npm start                                                               # http://127.0.0.1:8812
```

## Design choices

- **First to file.** If a thief registers the real song before its writers do, the thief's sheet is the earlier one until off-chain evidence settles it — true of any registry. CREDITS's dated post-quantum signatures and fingerprints make that dispute short.
- **Two tiers, on purpose.** Matching a re-upload is pure arithmetic, so the contract does it alone. Undoing a pitch change needs the audio, so that claim is bonded and anyone can recompute it before it executes.
- **Short windows on the demo deployment** so a visitor can watch a bonded challenge close; production values are 72 h escrow and 24 h dispute.
- **Disputed bonded challenges go to an arbiter.** If a writer of the challenged copy disputes, the claim can no longer execute by itself; a named arbiter account decides, and the loser's bond goes to the winner. On the demo deployment that account is Ada's.
- **The demo writers' keys are held by the demo server**, so a visitor can play every role in one page. Your own songs are signed with your own QoreX wallet, and sealed letters are sealed in your browser.
- **Full fingerprints are published off-chain** (the demo server's registry); only their keccak commitment is on-chain. The page re-checks every listed fingerprint against its on-chain commitment before trusting it.

## Sources

- U.S. Department of Justice — MediaMuv YouTube royalty-fraud indictment.
- Songtrust — how split sheets work; royalties withheld during a split dispute.
- The Mechanical Licensing Collective — unmatched royalties.

## License

[MIT](LICENSE).
