# Security audit

CREDITS is audited with QoreChain's **Contract Auditor (QCAI)**: audit the draft, cover every finding with a test, then audit the final contract (on the default setting and on the QoreChain setting) and keep every report.

| Stage | Contract | Report | Score |
|---|---|---|---|
| Draft | `src/CreditsSplit.sol` at commit `2d00b93` | [`audit/01-draft.pdf`](audit/01-draft.pdf) | 72 / 100, 6 findings |
| Final | `src/CreditsSplit.sol` as deployed (with sample royalties) | [`audit/02-final.pdf`](audit/02-final.pdf) | 72 / 100, 5 findings |
| Final, QoreChain setting | the same deployed contract, audited with the auditor's **QoreChain (CosmWasm + PQC)** setting | [`audit/03-final-qorechain.pdf`](audit/03-final-qorechain.pdf) | 72 / 100, 5 findings, **Quantum readiness: HYBRID** |

The final contract is deployed at `0x434f8699d537ee58e0ceccbca678faffd2c485ed`.

Run the tests: `forge test` (46 tests, including a 256-run fuzz).

## Post-quantum design: where the contract calls the PQC precompiles

Every post-quantum check goes through one function, `_requirePqAuth` ([`src/CreditsSplit.sol`](../src/CreditsSplit.sol) line 224), which calls both precompiles:

1. `pqcKeyStatus(who)` (0x…0a02) must report a key that is **registered**, **possession-proven**, and of algorithm **ML-DSA-87**. Otherwise: `no PQ key`.
2. `pqcVerify(thatKey, signature, signBytes)` (0x…0a01) must return true. Otherwise: `bad PQ sig`. The key always comes from the chain, never from the caller, so nobody can supply their own key.

| Call site | What it protects | Sign bytes | Tests |
|---|---|---|---|
| `sign` (line 233) | who owns a song and each writer's share: a song goes live only when every writer has signed | `splitSignBytes`: domain `credits-split-v1`, chain id, contract, song id, audio hash, fingerprint commitment, payees and shares | `test_sign_requires_pq_key`, `test_sign_rejects_bad_signature`, `test_sign_checks_the_writers_own_key`, `test_sign_via_wallet_verifies_wallet_framing` |
| `clearSample` (line 268) | a sample cannot go live, or be paid, until every writer of the original clears it | `clearSignBytes`: binds the sample's terms | `test_sample_clearance_checks_the_original_writers_key`, `test_sample_sign_bytes_bind_the_sample_terms` |
| `requestPayeeChange` (line 496) | where a writer's money goes: a leaked classical key cannot redirect it | `payeeSignBytes`: song, writer, new payee | `test_payee_change_rejects_bad_sig`, `test_payee_signature_cannot_be_replayed` |
| all three | a key of another algorithm is refused | | `test_audit_qc_rejects_any_other_key_algorithm` |

With `viaWallet = true` the signature is checked over the QoreX wallet framing (`walletSignBytes`), so writers can sign in their own QoreX wallet.

On-chain evidence: every live song's signatures went through this path (`judge.py` sections 4, 5 and 10), and the writer Blake also called both precompiles directly from his post-quantum account ([`pqcKeyStatus` tx](https://testnet.qorescan.com/tx/0x91cf1f802fd832e8c48441f83206c9ba36854380579183af98b4fde365195b9c), [`pqcVerify` tx](https://testnet.qorescan.com/tx/0xe0848e2a792c50917fed6924426eb08201b64759b1592683f75e8d41c343c638); `judge.py` section 11).

## Draft findings and what we did

| # | Finding (QCAI) | Severity | What we found | Change | Test |
|---|---|---|---|---|---|
| 1 | Potential reentrancy in `withdraw()` | High | The draft already zeroed the balance before sending (checks-effects-interactions), so a re-entrant call found nothing to take. | Added a `nonReentrant` guard as well. | `test_audit_withdraw_reentrancy_cannot_double_spend`: a payee contract re-enters from `receive()`; it is paid exactly once and the other writer's money is untouched. |
| 2 | Missing access control on `finalizeDisputed` | Medium | Already restricted: `require(msg.sender == arbiter)`. | None needed. | `test_audit_finalize_only_arbiter` |
| 3 | Potential overflow in `_split` | Medium | Solidity 0.8 reverts on overflow; shares are capped at 10000 bps in total. | None needed. | `testFuzz_audit_split_conserves_value`: 256 random amounts and splits; every wei is paid out, none lost or created. |
| 4 | Unchecked return value from the low-level call | Low | Already checked: `require(ok, "send failed")`. | None needed. | `test_audit_failed_send_keeps_balance`: a payee that refuses the transfer keeps its full balance. |
| 5 | Front-running in the challenge functions | Medium | A challenge pays the challenger nothing: a caught copy's money goes only to the original song's writers, and a Tier-B bond is only returned. Front-running a challenge just does the same job sooner. | None needed. | `test_audit_frontrun_challenge_pays_only_real_writers` |
| 6 | Unbounded loop in `_split` | Low | Writers per song are capped at 16. | None needed. | `test_audit_writer_count_capped` |

## Found in our own review

Reading the draft line by line turned up four issues the auditor did not report. Each one is fixed in the final contract and has a test that fails on the draft:

| Issue | Fix | Test |
|---|---|---|
| A challenger could pick an alignment where only one or two fingerprint frames overlap and get a "match" by chance, freezing an honest song. | A match needs at least 64 aligned frames (~8 s of audio). | `test_tiny_overlap_cannot_fake_a_match` |
| A song already frozen as a copy could still be used as the "original" to challenge later songs. | The earlier song must not be frozen. | `test_frozen_song_cannot_be_used_to_challenge` |
| The caller chose the song id, so a registration could be front-run onto that id. | The contract assigns ids. | `test_register_assigns_ids_cannot_be_frontrun` |
| Once payee changes can be relayed, a used payee-change signature could be replayed after a later switch back. | A per-writer nonce is bound into every payee-change signature. | `test_payee_signature_cannot_be_replayed` |

## Added after the draft audit

**Sample royalties** (`registerSample`, `clearSample`, `previewSplit`) were built after the draft audit, so the final audit covers them. Tests: a sample goes live only after every writer of the original clears it with their own key; the share routes on every payment and on escrow release; share bounds; clearance rules; the signed bytes bind the sample terms; a cleared sample cannot be frozen as a copy of its original; and if the sampled song is later caught as a copy, the share follows the money to the real original.

## Final audit and what we found

The final audit ran on the deployed contract, including the sample-royalty functions added after the draft. It reported five findings. We checked each against the code; each is already handled, and each has a test:

| # | Finding (QCAI) | Severity | What the code does | Test |
|---|---|---|---|---|
| 1 | Potential reentrancy in `withdraw()` | High | The balance is zeroed before the send, and the `nonReentrant` lock is set before the body runs. A re-entrant call hits `require(_locked == 1)` and reverts. | `test_audit_withdraw_reentrancy_cannot_double_spend` |
| 2 | Potential overflow in `_split()` | Medium | Solidity 0.8 reverts on overflow; shares total exactly 10000 bps and a sample share is capped at 5000 bps. | `testFuzz_audit_split_conserves_value` |
| 3 | Missing access control on `finalizeDisputed()` | Medium | The first line is `require(msg.sender == arbiter, "not arbiter")`. | `test_audit_finalize_only_arbiter` |
| 4 | Unbounded loop in `_maybeLive()` | Low | `_maybeLive()` has no loop: it compares the signed and cleared counters with the writer counts. Writers per song are capped at 16. | `test_audit_writer_count_capped` |
| 5 | Front-running in the challenge functions | Info | A challenge pays the challenger nothing: a caught copy's money goes only to the original's writers, and a Tier-B bond is only returned. | `test_audit_frontrun_challenge_pays_only_real_writers` |

## Final audit with the QoreChain setting

The draft and final audits ran with the auditor's chain left on auto-detect, which treats Solidity as Ethereum and does not score quantum readiness. We ran the same final contract again with the **QoreChain** setting. It rated the contract **HYBRID**: post-quantum authentication (ML-DSA-87 through QoreChain's precompiles) and post-quantum sealing (ML-KEM-1024), on a chain whose ordinary transactions also carry classical keys. Its five findings, checked against the code:

| # | Finding (QCAI) | Severity | What the code does | Test |
|---|---|---|---|---|
| 1 | ML-DSA-87 key algorithm check | High | `_requirePqAuth` accepts only algorithm id 1 (ML-DSA-87) and refuses every other id, even for a registered, possession-proven key. That strictness is intended. | `test_audit_qc_rejects_any_other_key_algorithm` (new) |
| 2 | Reentrancy / failed send in `withdraw()` | Medium | A failed send hits `require(ok)`, which reverts the whole transaction, so the zeroed balance is restored. | `test_audit_failed_send_keeps_balance` |
| 3 | ML-KEM-1024 ciphertext not validated | Medium | The contract enforces the exact ML-KEM-1024 ciphertext size (1568 bytes) and bounds the sealed box. Deeper checks need the writer's secret key, so they happen where the writer opens it, in the browser; ML-KEM's implicit rejection means a malformed ciphertext just fails to open. | `test_sealed_terms_checks_shape` |
| 4 | Input validation in the challenge functions | Low | Fingerprints over 2048 frames are refused, both fingerprints must match their on-chain commitments, and any offset with under 64 overlapping frames is never a match. | `test_audit_qc_fingerprint_bounds` (new), `test_tiny_overlap_cannot_fake_a_match` |
| 5 | Missing events on `applyPayeeChange` and `clearSample` | Info | Both emit events: `PayeeChanged` and `SampleCleared`. | `test_audit_qc_payee_change_and_clearance_emit_events` (new) |

All three reports are kept unedited in [`audit/`](audit/).

