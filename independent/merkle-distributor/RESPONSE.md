# Maintainers' response to the independent adapter report

| # | Gap | Response |
|---|---|---|
| 1 | Destination check was circular (`e.contract` came from the entitlement) | **Fixed.** `RecoveryAdapter.contracts` lists the only payout contracts an adapter may claim from, set by its author or operator, never read from an archive or capsule; `assess` refuses anything else. Blast lists its two compiled-in BlastExit contracts; zkEVM its bridge. The Blast app and CLI already refused other contracts; the SDK now enforces it for every adapter |
| 7 | `EthReader` could not see code; a call to an empty address "simulated ok" | **Fixed** for code: `EthReader.getCode`; `assess` refuses a destination with no code. Storage reads and block tags: deferred |
| 9 | Manifest paths had no syntax rule in `openPackage` | **Fixed**: same rule as the CLI and the Lifeboat (relative, `[A-Za-z0-9._-]` segments, no `.`/`..`) |
| 10 | Entitlements are plain data | **Documented** in ADAPTERS.md: every method treats an entitlement as untrusted input; `assess` now re-checks the contract itself |
| 4 | `find` results can be unconfirmed until `status` | **Documented**: an entitlement whose commitment is checked on chain only in `status` must not be shown before `status` runs. Blast pins its 65 roots at compile time, so its `find` results are confirmed |
| 8 | Strict gzip cannot be enforced through a caller-supplied `inflate` | **Partly fixed**: our CLI now enforces one gzip member (found independently by our mutation tests the same day). A strict browser-safe default in core is deferred; the manifest's SHA-256 still pins exact bytes, so this affects canonical form, not safety |
| 2 | Single-root contracts cannot be sharded | **Accepted.** Documented: single-root protocols use `bits: 0`. A node-array file for sub-tree reads is a possible format 1.2 addition; we measured that storing nodes costs ~2.6× the package for Blast |
| 3 | One tree layout; the leaf is free text | **Accepted** as the main format limit for real distributors. Planned for format 1.2: a registered set of `tree` and `leafHash` ids, readers reject unknown ids |
| 5 | FORMAT.md is normative only for Blast | **Accepted.** ADAPTERS.md now carries the obligations; a per-adapter template is planned with 1.2 |
| 6 | Schema 1 allows one record per account | **Accepted.** Blast has one record per account; index-keyed protocols need a new layout (1.2) |
| 11 | No `decimals`; symbol not committed | **Documented**: `status` confirms the token on chain where the leaf does not commit to it |
| 12 | `implementation` has no "not a proxy" value | **Documented**: zero means not a proxy |
| 13 | `verify` undefined | **Documented** minimum: archive integrity, every commitment checked on chain, payout contract identity |
| 14 | SDK entry point loads Blast and zkEVM | Deferred (a subpath export is mechanical) |
| 15 | Package bytes not reproducible across platforms (gzip OS byte) | **Accepted.** Identity is the decoded content plus the pinned manifest; byte-for-byte rebuilds are reproducible on the same platform only. A pinned gzip header is planned for 1.2 (changing it now would change the already-rehearsed package) |
