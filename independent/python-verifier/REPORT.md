# Independent clean-room verification of the Afterlight Blast package

Date: 2026-12-06. Written by an independent agent from `docs/FORMAT.md` alone (it did not read `packages/`, `web/`,
`scripts/`, `contracts/`, `third_party/` or private notes; `index.html` and `afterlight.mjs` were only hashed).
Tools: Python 3 standard library, pycryptodome (Keccak-256), Foundry `cast` for read-only `eth_call`. Nothing was
sent or signed. Saved here by the maintainers because the agent's sandbox could not write files.

## Result

| Check | Result |
|---|---|
| Manifest SHA-256 (19,936 bytes; canonical JSON) | `0x7d6189787d4620554943c87265e037c9aad862236ac4c31a31025ce8233c5db7` |
| `files[]` size + SHA-256 | 4/4 |
| Segments size + SHA-256, strict decode | 65/65, 2,212,140 records |
| Partition rule (`A[0] >> (8 − B)` = tree) | 0 violations |
| **Roots rebuilt (own leaf and tree code) = header root = manifest root, `leafCount = leaves`** | **65/65** |
| Redeemer index vs segment lists, every pair | 96,814 = 96,814, nothing extra either side |
| **`roots(root)` on Ethereum (block 26,567,629)** | **65/65**; a random root returns false |
| Implementation slots = manifest; `paused()`; `authority()` | match; false; `0x…dEaD` (both contracts) |
| On-chain `leafFor` = own leaf | 12/12 |
| Simulated `claim` from the account | **12/12 succeed** (both claim sets; first and last tree; b > 0; a 3-redeemer account) |
| Simulated `claim` from a redeemer | EOA redeemer succeeds; a contract redeemer with no `receive` reverts `ETHTransferFailed()` (reachable only after the proof passes, so the data is correct) |
| Negative controls | 8/8 revert as expected (`InvalidProof`, `InvalidRedeemer`, `InvalidRoot`) |
| Mutation self-test | 16 kinds of corruption rejected; own encoder reproduces segment bodies byte for byte |

Verdict: **the package passes; no data errors found.** Runtime: offline 4.6 s; with root calls 23.5 s; simulations 56.5 s.

## Specification issues raised (all addressed in FORMAT.md 1.1)

1. Hex said lowercase, manifest addresses were EIP-55 mixed case.
2. `claimsets.json` was in the package folder but not listed in `files`.
3. `<set>`, `<id>` and the width of `NN` in data paths undefined.
4. Range of B, completeness and uniqueness of trees, partition check not required in §6.
5. L = 0 undefined.
6. Duplicate leaves not addressed.
7. "Leaf at index x" ambiguous (node index vs sorted index).
8. Where the gzip stream ends; single member or not.
9. Whether `k` must be the longest shared prefix.
10. Redeemer list order, duplicates, self-entries.
11. uvarint limits and minimal encoding.
12. `.afi` bounds, exact consumption, sortedness, completeness relative to segment lists.
13. "Immutable" depends on released authority; §6 should check `authority`, `paused`, implementation.
14. §7 errors incomplete (`Paused`, `ETHTransferFailed`, DAI transfer) and check order missing.
15. "seal", `rawChecksumsSha256`, `bytes`/`sha256` encodings undefined.
16. Key order "by code point" vs ECMAScript code units; whether readers reject non-canonical manifests.

## Reproduce

```
cd independent/python-verifier
python3 -I verify.py ../../build/package --json out/verify.json
python3 -I claims.py ../../build/package --json out/claims.json
python3 -I selftest.py ../../build/package
```
Raw outputs: `out/`.
