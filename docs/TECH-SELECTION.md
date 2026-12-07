# Technology choices: what we used, what we rejected, and why

The question for every technique: does it make it more likely that a person can still claim their funds later?
Proving that data is correct is not the same as keeping it available, and neither helps if the claim path is gone.

| Technique | What it would add | Measured or estimated cost | Decision |
|---|---|---|---|
| **Succinct (ZK) proof that the whole archive is valid** | Replace the full check (rebuild 65 trees, ask Ethereum) with one proof verification | The statement covers ~2.2M leaves (two Keccak each), ~2.2M internal Keccak nodes, 60 MB of SHA-256 and 57 MB of gzip inflation inside a zkVM: on the order of 10¹⁰ cycles (our estimate), i.e. GPU-hours and a prover service. The full check it would replace now takes **9.4 s** on a laptop ([BENCHMARKS](BENCHMARKS.md)) | **Rejected.** It saves seconds once, for auditors. It does not help any claim (Ethereum checks each proof itself), does not make a byte more available, and adds trust in a zkVM and its verifier key |
| ZK proof per claim | Hide which account is claiming | — | **Not applicable.** Blast's contract takes a plain Merkle proof; nothing here is private |
| **Ethereum light client** (e.g. Helios) for status reads and simulation | Verify `claimed`, `roots` and simulations against consensus instead of trusting RPCs | Several MB of WASM, a trusted checkpoint, more moving parts | **Deferred.** The claim itself is enforced by Blast's contract; a lying RPC can only mislead or deny, not redirect funds. We ask two providers and show a disagreement instead of an answer (status, simulation, receipt) |
| X Layer light client | Verify what X Layer RPCs return | — | **Not needed for safety.** Every byte is checked against SHA-256s and, ultimately, against Blast's 65 roots compiled into the app and CLI; a lying X Layer node can deny service but cannot make a wrong claim valid |
| **Erasure coding** across chunks | Survive losing some chunks | — | **Rejected.** X Layer does not lose individual contracts; it is available or it is not. Redundancy only helps across independent systems |
| Second copy on another network (Arweave, IPFS, Filecoin) | Survive X Layer itself | Arweave is cheaper per byte ([COMPARISON](COMPARISON.md)) | **Recommended as an addition, not built.** The same manifest and roots verify it. The hackathon scope is TapeOut on X Layer |
| Ethereum calldata or blobs as the store | Same chain as the payout | ~0.9B gas for 57 MB of calldata; blobs are pruned after ~18 days, and calldata history is no longer guaranteed once nodes expire history (EIP-4444) | **Rejected.** Expensive and not durable either |
| **Lifeboat** (index of immutable chunk contracts, pinned by the seal) | Original bytes recoverable if SiteRegistry, container logic, names or gateways change or vanish | ~57 KB of index data contracts, about 12.6M gas (≈ 0.00025 OKB) | **Built.** It turns "detected" into "recoverable" ([UPGRADEABILITY](UPGRADEABILITY.md)) |
| **Personal recovery capsule** | Survive X Layer being unreachable, for one account | ~2 KB, no publication needed | **Built.** Ethereum-only check and claim |
| Circuits beyond a one-gate carrier | — | — | **Rejected.** No computation in recovery is improved by a TapeOut circuit; the processor (supply cap 1) and circuit give the package its own identity and owner, which the seal then holds |
| Brotli or zstd instead of gzip | −0.9% size (brotli, measured) | A decoder in every reader; browsers do not ship one in `DecompressionStream` | **Rejected** |
| Precomputed Merkle nodes (as blast.io served) | A lookup fetches ~20 nodes instead of a ~0.9 MB tree file | 4.9M nodes × 32 B ≈ 158 MB more to store (≈ 2.6× the package) | **Rejected.** A lookup already takes 1–2 s; storage is the dominant cost |
| Parallel verification (worker threads) | — | — | **Built.** 72.7 s → 9.4 s for the full archive check (same machine and network) |
| FHE, obfuscation, TEEs | Confidential computation | — | **Not applicable.** Everything in the archive is already public |
