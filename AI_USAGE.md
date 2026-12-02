# AI usage

CREDITS uses an AI model for one bounded job: turning a messy co-writing
agreement into a draft split sheet that writers then review and sign. The model
never holds a key, never signs, and never moves money — every ownership and
payment decision is made by post-quantum signatures and contract rules.

## Where the model is used

**Draft a split sheet from a messy agreement.**
Input: a co-writing agreement in whatever form it exists — a chat export, a
voice-note transcript, a PDF, or plain notes ("Ada wrote the topline, Blake did
the beat, 60/40, pay Ada at …, Blake at …").
Output: a structured draft — title, each writer, each share in basis points,
each payout address — presented to the writers to edit.

The model's output is **a draft, not an authorization**:
- Writers edit the draft, then each signs the final sheet with their own
  ML-DSA-87 key in their wallet. The contract verifies every signature with
  QoreChain's `pqcVerify` / `pqcKeyStatus` precompiles. A song is live only when
  every writer has signed — the model cannot make a song live.
- Shares must sum to 100% or the contract rejects the registration.
- The model never sees or handles a private key, and no model output can move
  funds or change a payout address (that needs a writer's post-quantum
  signature on-chain).

## Model

`anthropic/claude-sonnet-5.5` through OpenRouter (`web/ai.mjs`; set `OPENROUTER_API_KEY`, optionally `CREDITS_AI_MODEL`). Temperature 0, JSON-only output, shares re-checked to sum to exactly 10000 bps.

## What the model is NOT used for

- Not for deciding ownership, catching copies, or computing fingerprints — those
  are deterministic (acoustic fingerprint + on-chain bit-error-rate).
- Not for signing, broadcasting, or authorizing any transaction.
- Not in the trust path: if the model drafts a wrong split, the writers catch it
  before signing, and an unsigned sheet never goes live.

## How each draft is checked

1. Shares are re-summed to exactly 10000 bps before the sheet can be registered.
2. Every writer reviews the draft and signs only what they agree to.
3. The on-chain record is the signed sheet, not the model's text.

This keeps the model useful (it removes the paperwork) while leaving every
security- and money-bearing decision to post-quantum cryptography and the
contract.
