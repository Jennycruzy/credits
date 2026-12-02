# CREDITS

**Post-quantum song ownership, licensing, and copy-catching — on QoreChain.**

A thief stole $23 million in song royalties, and the real writers spent years proving the songs were theirs. CREDITS makes that proof instant: co-writers sign who owns a song with post-quantum keys, and when a thief registers a copy — even re-encoded or re-pitched — the contract catches it by the song's own sound and sends the stolen money back, in one transaction.

- **Live demo:** https://credits.38-49-216-59.sslip.io
- **Network:** QoreChain Diana testnet (EVM chain 9800)
- **Demo video:** https://credits.38-49-216-59.sslip.io/credits-demo.mp4
- **Contract:** [`0xb891da177a96a03cd91425e5c392212bc6dec996`](https://testnet.qorescan.com/address/0xb891da177a96a03cd91425e5c392212bc6dec996)

### Testnet addresses (QoreChain Diana)

| Role | qor1 address | EVM address |
|---|---|---|
| CreditsSplit contract | `qor1hzga59m6j6srekg5yhju8y3p90rdajvkul5t5y` | `0xb891da177a96a03cd91425e5c392212bc6dec996` |
| Demo writer Ada | `qor1zmxjrcwqp6578r6pl0hvfkd0ejlg5hnsxkukwj` | `0x16cd21e1C00eA9e38f41fBeec4D9aFccBe8A5E70` |
| Demo writer Blake | `qor1yl5hp5h4vaqfhpm7flqryz79y5jhu0arvnjzxn` | `0x27E970d2f567409B877e4Fc0320Bc525257E3fA3` |
| Demo copier (registers the stolen copy) | `qor1e75vque59yn4thf7ugeumal4psv5h4mu5xkkw5` | `0xcFA8C07334292755DD3EE233cDf7f50C194bd77C` |

## Why this is real, not a mock-up

- **It catches real thieves.** On 24 real Creative Commons songs the acoustic fingerprint caught **212 of 216** copies (re-encoded, trimmed, noisier, sped up, re-pitched) with **zero** false matches across 552 unrelated pairs. A plain exact-hash registry — the shape other projects build — catches **0**. (`results/fingerprint.json`)
- **The post-quantum guarantees hold.** Seven of them, verified on the live testnet with real transactions (see *Post-quantum security*).
- **Every demo action is a real transaction.** The live site drives the deployed contract; nothing is faked.

## How it works

1. **Sign.** Co-writers sign the split sheet — title, the song's acoustic fingerprint commitment, each writer's share and payout address — with their ML-DSA-87 key. The contract verifies every signature on-chain with QoreChain's `pqcVerify` (`0x…0A01`) and `pqcKeyStatus` (`0x…0A02`) precompiles. A song is live only when all writers have signed.
2. **License.** Anyone licenses a song; the payment splits to the writers in the same transaction. Income for a brand-new registration waits in escrow during a 72-hour challenge window; established songs pay out instantly.
3. **Catch.** Register a copy and anyone can challenge it:
   - **Tier A (trustless, instant):** a re-encode/trim/noise copy's own fingerprint already matches. The contract compares the two fingerprints on-chain (bit-error-rate under 0.30) and, if the copy is newer, freezes it and redirects its money to the real writers — now.
   - **Tier B (optimistic, bonded):** a pitch/speed copy needs a normalised fingerprint that the chain can't derive from audio. The challenger posts it with a bond; anyone can recompute it from the copy's pinned audio within a 24-hour window to slash a false claim. Unchallenged, the freeze executes.

## Post-quantum security

CREDITS is a signed-ownership registry, so a stolen *classical* key must not be able to forge anything. Verified live on the testnet (harness reproducible from the project's scripts):

| Guarantee | Result |
|---|---|
| Signature-verify precompile — 785 forgery attempts | all rejected |
| Classical-only transaction from a post-quantum account | rejected (code 20) |
| Substitute the attacker's own post-quantum key | rejected (code 21) |
| Scoped EVM window — out-of-scope target / over cap | both rejected |
| Degenerate ML-KEM-1024 sealing key | rejected server-side |

In the contract itself: a payout-address change requires the writer's ML-DSA-87 signature (`requestPayeeChange`), so a leaked classical key alone cannot redirect a writer's money — and the live demo lets you try.

## Contracts

- `src/CreditsSplit.sol` — registration, PQ-signed split sheets, the licence desk + vault, Tier A / Tier B challenges, ML-DSA-authorized payee change, and a public `quoteBer` view.
- `src/lib/Fingerprint.sol` — keccak commitment + on-chain bit-error-rate (multiply-free SWAR popcount).
- `src/interfaces/IQorePQC.sol` — the `pqcVerify` / `pqcKeyStatus` precompile interface.

```bash
forge test        # 18 tests, including exact on-chain BER values
```

## Run the demo server

The live site is `web/server.mjs`, built on the QoreChain TypeScript SDK (`@qorechain/sdk`: hybrid ML-DSA-87 signing, PQC key registration with proof of possession, scoped EVM windows), `viem` and `@cosmjs/proto-signing`.

```bash
cd web
npm ci
CREDITS_MNEMONIC="<funded qor1 testnet mnemonic>" npm run setup-demo   # creates demo writers, registers their PQC keys, registers the original song
npm start                                                               # http://localhost:8812
```

## Judge it yourself (offline, under 90 s)

```bash
python3 judge.py
```

`judge.py` talks to the live contract over plain JSON-RPC and checks, from scratch, that:
- the on-chain fingerprint BER equals an independent off-chain matcher — **to the bit** (12/12 random pairs),
- a re-encode-style copy matches and an unrelated song does not,
- the original song is live on-chain with its two co-writers,
- the measured fingerprint catch rates hold (`results/fingerprint.json`).

*(This cross-check caught a real popcount bug during development — the on-chain BER was wrong while matches still passed directionally. It's fixed, and the exact-value check guards it.)*

## AI

The model drafts a split sheet from a messy agreement; writers review, edit and sign. The model never signs and never moves money — fingerprints and contract rules decide. See `AI_USAGE.md`.

## Honest limits

- **First-to-file:** a thief who registers the real song before the true writers wins until off-chain evidence overturns it — the same as any registry. CREDITS's edge is the dated post-quantum signatures plus the fingerprint, which win the dispute faster.
- **Tier B is optimistic, not trustless:** pitch/speed catches rely on a bonded challenge + public recompute, because audio→fingerprint can't run on-chain. Tier A is fully on-chain.
- Testnet royalties are self-funded test payments; the mechanism, not the volume, is the point.

## Sources

- U.S. DOJ, MediaMuv / Y.T. royalty fraud indictment.
- Songtrust — how split sheets work; royalties withheld during a split dispute.
- Techdirt — Content ID claims on Dan Bull's music.
- Mechanical Licensing Collective — unmatched royalties.

## License

MIT.
