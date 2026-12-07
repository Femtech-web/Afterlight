# Pre-publication engineering review (2026-12-06)

An engineering self-review, not a professional audit. Each finding: what it is, why it matters, whether it is
practically exploitable, the established pattern that addresses it, our recommendation, whether it blocks mainnet
publication, and how anyone can test it.

| # | Finding (simply put) | Why it matters | Exploitable / consequential? | Established pattern | Recommendation | Before publication? | Independent test |
|---|---|---|---|---|---|---|---|
| 1 | **The recovery card is the root of trust.** If someone hands a new user a fake card, the reader cannot tell. | A cold-start user starts from the card. | Only by social engineering. A fake package still cannot make Blast pay anyone else (claims go only to Blast's contracts, roots must be accepted on Ethereum), but its own code could mislead the user. | Release keys and hashes published through several independent channels; transparency logs (Sigstore/Rekor); ENS or EAS records. | Publish the card in at least three places: README, hackathon submission, the app's trust panel (it already shows the manifest hash), and optionally an EAS attestation. | Card exists only after sealing; publish it right after. | Compare the card across channels; the reader refuses a manifest that differs from the card ([fresh-bootstrap](results/lifeboat/)). |
| 2 | **Browser users trust the gateway's copy of the app.** A compromised gateway could serve altered app code. | Most users open the TapeKit link. | Requires compromising the gateway; consequence is phishing-like, not loss of the claim path. | Subresource integrity; independent clients; reproducible builds. | Keep it documented; the app shows its manifest hash to compare with the card; the CLI and reader are independent of the gateway. | No. | Fetch the page through the reader, compare bytes with the manifest. |
| 3 | **TapeOut's admin keys can upgrade the store, container logic and factory.** | Could change what the normal path serves. | Requires TapeOut's keys; detected by the pinned manifest and recoverable through the Lifeboat (fork-tested). | Pinning plus independent retrieval (what we built). | Document; nothing more on our side. | No. | `scripts/lifeboat/fork-demo.ts`. |
| 4 | **X Layer is a single network.** | If it stops, this copy is unreachable. | Not an attack; a dependency. | Replication across independent networks; personal backups. | Personal capsules (built); the deterministic archive (built); upload it to Arweave after sealing (about $1.39, needs approval). | No. | `scripts/lifeboat/portable-export.sh` with X Layer unreachable. |
| 5 | **Ethereum RPCs could lie about status or simulations.** | Users see "would pay" before sending. | Cannot redirect funds; can waste gas or mislead. Mitigated by two providers. | Light clients (Helios). | Deferred; documented. | No. | Point the app at a lying provider: disagreement is shown. |
| 6 | **The app's "Sealed" badge read the seal's code from one X Layer node.** | A lying node could make an unsealed copy look sealed. | Only misleads a trust badge; claims unaffected. | Multi-provider agreement. | **Fixed:** two operators must agree. | Fixed before publication. | Serve two different codes: no "Sealed" badge. |
| 7 | **The deploy script defaulted to an X Layer RPC that hung today.** | Mainnet publication could stall. | Availability only; the publisher resumes. | Failover; health checks. | **Fixed:** OKX's endpoint first; verify uses OKX and dRPC (two operators). | Fixed. | `scripts/deploy/xlayer.ts verify` records both operators. |
| 8 | **The standalone reader fetched files one at a time.** | Cold start could take several minutes on public RPCs. | Performance only. | Bounded concurrency. | **Fixed:** four files at a time, same checks. | Fixed. | Fresh-bootstrap timing. |
| 9 | **`verify` failed outright when X Layer was unreachable.** | A portable copy must verify with Ethereum alone. | Availability of verification. | Graceful degradation with an explicit trust anchor. | **Fixed:** the seal is reported unreachable; `--pinned` (the card's hash) is used. | Fixed. | `portable-export.sh`. |
| 10 | **Format limits found by the independent adapter** (one tree layout, one record per account, platform-dependent gzip header bytes). | Other protocols, byte-for-byte rebuilds. | Not for Blast. | Registered identifiers; pinned compression headers. | Format 1.2 after the hackathon. | No. | Independent adapter report. |
| 11 | **The clean-room verifier is lenient on three strictness rules.** | Encoding malleability only. | No claim changes. | — | Documented; our CLI enforces them. | No. | Mutation suite. |
| 12 | **The publisher key lives on this machine and holds about $30 until it is spent.** | Funds at the machine's risk; before sealing it can change files. | Requires compromising this machine. | Minimal balances; sealing ends its authority. | Keep balances minimal; return leftovers; seal after verification. | Seal is a separate decision. | `docs/results/publisher-control.json`; after sealing, the seal fork tests. |
| 13 | **Some claims are proven only on a fork so far** (store deletion, container rewrite, cold start: all passed on the fork, the cold start including five fraud cases and a browser run). | Judges should know what was real. | — | — | On mainnet, repeat everything non-destructive (cold start from the real card, gateway walkaway); destructive cases stay fork-only by nature. | Part of publication. | The mainnet runbook's evidence list. |
| 14 | **Fork history pruning broke pinned-block reads locally.** | Tooling only. Mainnet RPCs keep over 20,000 blocks of state (checked on three providers). | No. | — | Forks read at `latest`; mainnet keeps one pinned block. | Fixed. | Rerun on a fork. |

## Documented guarantees versus implementation (checked)

- Corrected: the verification speed claim (now 72.7 s → 9.4 s like for like); a stale seal test count (12 → 13);
  the Lifeboat deployment cost ("a few million" → 12.6M gas).
- Matches: destination allowlist (app, CLI, SDK); value 0; `chainId` on send; exact-amount approvals; strict gzip and
  redeemer-index completeness in the CLI; per-entitlement refusals in `recover`; two-provider checks.
- Known gap stated in docs: the browser app tolerates a second gzip member (content-identical, hash-pinned).

## Remaining dependencies

Ethereum and Blast's `BlastExit` (the payout itself); X Layer state (the primary copy); an honest source for the
recovery card; the user's own wallet and computer.
