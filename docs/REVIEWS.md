# Independent reviews and how they were resolved

## 1. Clean-room verifier (2026-12-06)

An independent agent implemented a verifier in Python from [FORMAT.md](FORMAT.md) alone, without reading our code
([report](../independent/python-verifier/REPORT.md)).
- **Result:**
  - 65/65 roots;
  - all 96,814 redeemer pairs matched;
  - 65/65 roots accepted on Ethereum;
  - 12/12 real claims simulated successfully;
  - 8/8 negative controls reverted;
  - 16 kinds of corruption rejected.
- **It raised 16 specification gaps.** All are resolved in FORMAT.md 1.1, and our decoders now enforce the same rules:
  - minimal uvarints;
  - longest prefix;
  - `rawLength`;
  - partition;
  - canonical manifest;
  - ordered redeemer index.
- **Re-run on the final package:** PASS, 0 warnings.

## 2. Security review (2026-12-06)

An independent agent did a read-only review of the code, contracts, deployment scripts and docs, with extra fork tests.
- **No Critical findings.** No path redirects funds: every claim goes to one of Blast's two BlastExit contracts with no value, and BlastExit pays only the account or its listed redeemers.

| Finding | Resolution |
|---|---|
| H1: redeemer view read `claimed(redeemer)` | Status is now read for the account (`claimed(account)`) |
| H2: sealing had no on-chain read-back | New `verify` deploy step: every file read back through two independent operators at one block, byte-compared; path count, container, holder and store checked. `seal` refuses unless that passed for the exact manifest; it is resumable; the publisher fails loudly if incomplete |
| M1: the manifest alone decided what exists | Blast's 65 roots, sizes and partition bits are embedded constants; app and CLI reject any package that differs |
| M2: wallet flow | Claim button enabled only after the root and simulation pass; the connected wallet must be the account or a listed redeemer and is simulated again before sending; chain re-checked after switching; "Claimed in block N" only after a receipt |
| M3: trust table | Corrected from on-chain reads: circuit beacon renounced; factory and container-logic upgrades by TapeOut's admin described precisely; "sealed" now means the publisher can no longer change files |
| L1: path traversal in `fetch` | Paths validated |
| L2: unbounded decompression | 64 MiB caps (app streams with a running total; CLI uses `maxOutputLength`) |
| L3: corrupted partial file halted publishing | Rewritten from its first chunk; extra paths caught by `verify` |
| L4: one RPC decided claim status | Two independent providers must agree |
| L5: any `manifestSha256()` holder accepted as the seal | Runtime code must equal AfterlightSeal's (immutables masked) and point at this container, processor and circuit; tested against a genuine seal (accepted) and a real non-seal holder (refused) |
| L6: uncapped deploy fees | Caps on every fee |
| L7: seal-test gaps | `executeBatch` and all non-call operations through the container added; exact `NotOwner()` selectors; 12/12 pass |
| L8: redeemer copy and 10-account cap | On-chain approvals mentioned; all accounts shown |
