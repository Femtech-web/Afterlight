# Guarantees, how each is checked, and what is still assumed

This is an engineering self-assessment, not a professional security audit. Every negative test below must fail
**for its expected reason**, and each family has an honest control that must succeed.

| Guarantee | Our check | Independent check | Negative tests (must fail, for the stated reason) | Remaining assumptions |
|---|---|---|---|---|
| The archive is Blast's complete data | Rebuild 65 roots; compare with compiled-in roots; `roots()` on Ethereum | Clean-room Python verifier from FORMAT.md; OpenZeppelin library; blast.io's own nodes | 15 mutants (dropped record, +1 wei, reordered redeemers, wrong tree, …): ours 15/15, independent 12/15 (3 strictness gaps, none changing a claim) | Blast's contract is the authority on what is claimable |
| Files are the published ones | SHA-256 of every file against the manifest | Same rule in the Python verifier and the reader | Stale hash, corrupted chunk, another file's chunk | SHA-256 |
| **Manifest authenticity** | Sealed: the seal pins its hash; unsealed copies: the recovery card's hash; canonical JSON required | Reader `lifeboat.mjs` accepts only the card's hash | Altered index part; non-canonical manifest (ours refuses; independent warns) | The card was obtained from an honest source (README, submission, TapeOut name, print) |
| **Seal identity** | Runtime code equals AfterlightSeal's (immutables masked) **and** the processor reports it as holder of circuit 1; each X Layer node is asked on its own and every candidate must then pass the Lifeboat and manifest checks (page, emergency page, CLI, reader) | Reader: holder from `ownerOf`; manifest from the card makes the seal's own pins non-critical | Impostor code (one byte changed); decoy seal with genuine code and other pins | The processor's logic is behind a renounced beacon (verified on chain) |
| Nobody changes files after sealing | Seal has no write/execute/operator/transfer path | 13 fork tests against live X Layer state | Former holder, stranger, pre-appointed operator, batch/delegate execution, NFT transfer | TapeOut admin upgrades are possible: **detected** (pins) and **recoverable** (Lifeboat), not prevented |
| Original bytes recoverable without SiteRegistry, names, gateways | Lifeboat reader | Fresh-user bootstrap from the card alone; read-only test on unrelated live sites | Missing chunk, non-STOP code, corrupted chunk, another file's chunk, altered index, impostor and decoy seals; store upgraded; store deleted; container rewrite | Chunk contracts persist as long as X Layer state does |
| **Adapter trust** | `assess` accepts only an adapter's declared contracts; refuses no-code and EIP-7702 destinations | Independent MerkleDistributor adapter (27/27) | Entitlement naming another contract; contract with no code; delegation code | Adapter authors declare their contracts honestly; `assess` is the enforcement point |
| **Malicious transaction construction** | Destination compiled in; value 0; single `claim` call; `chainId: 0x1`; calldata built from the proven leaf | Walkaway harness decodes the page's calldata outside the browser and simulates it on an RPC the page did not use | Forged amount, flipped proof bit, other root, unaccepted root, unapproved sender (Blast's own errors) | The user's wallet shows what it signs |
| **Smart-wallet authorization** | Sender must be the account or a redeemer from the proven leaf; re-simulated from the connected wallet | Simulation from a real Safe owner | Unapproved sender → `InvalidRedeemer` | Blast's redeemer lists are what Blast's contract enforces |
| Status shown is current and true | `claimed`, `roots`: two providers; simulation and receipt: two groups; re-checked before sending | — | Provider disagreement shown instead of an answer; silence is not disagreement (control) | At least one honest Ethereum provider |
| **Recovery when several things fail at once** | Combined-failure test, 8/8: SiteRegistry gone, a lying node first, a dead node, the only honest node slowed and rate-limited, the page opened from a saved file with blast.io, TapeOut's gateway, GitHub and the public X Layer endpoints blocked: reader, CLI, page and emergency page all recover | [results](results/lifeboat/) (fork-based fault injection on a local chain holding the mainnet Lifeboat; Ethereum reads real) | No honest node (refused); a chunk deleted (refused, naming it; other trees still work); Ethereum unreachable (no claim offered) | At least one honest X Layer node with the data, and an Ethereum RPC |
| **A claim cannot be altered unnoticed before signing** | `checkClaimTx`: chain 1, value 0, a BlastExit contract, canonical `claim` encoding, proof reaching Blast's root for the account's tree, allowed sender; both pages run it on their own transaction before the wallet; `afterlight check-tx` for anyone | Ethereum's simulation; Blast's contract | Destination, value, chain, amount, redeemer list, root, appended bytes, other function, stranger sender: each refused for its own reason | The user's wallet signs what it shows; the user can run `check-tx` on it |
| **Every recovery route validates before signing** | The page and the emergency page run `checkClaimTx` on their own transaction before the wallet; the CLI prints `checkBeforeSigning` beside every unsigned transaction; the SDK exports `checkClaimTx` | Mock-wallet test records exactly what each page hands over and checks it independently ([wallet-handoff.json](results/wallet-handoff.json)) | Wrong chain (pages switch the wallet first); see the claim-check row above | The wallet shows what it signs |
| **Mirrors add capacity, not trust** | A mirror's bytes are used only if their SHA-256 matches the pinned manifest or Lifeboat index; otherwise the next source | Mass-recovery harness: a mirror corrupting 5% of responses never produced a wrong recovery | Forged and missing files from a mirror | SHA-256 |
| Capsules cannot be abused | Offline checks: known contract, Blast's root for the tree, proof | Ethereum simulation | Changed amount, redeemers, proof, root, account, contract, chain | A capsule holds no secret; Blast pays only the account or its redeemers |

## Gaps that remain open

- Format 1.2 items from the independent adapter: one tree layout, one record per account, platform-dependent gzip
  header bytes (identity is decoded content plus the pinned manifest).
- The clean-room verifier predates FORMAT 1.1's strictness rules; it warns where ours refuses.
- No professional audit; no formal verification of the seal (its logic is small and fully covered by fork tests).
- Phishing copies of the app on other domains are outside our control.
- Capacity: measured against local simulated providers only; how many simultaneous users public X Layer and
  Ethereum providers can serve is **untested** (deliberately). Ethereum settlement capacity is **modeled**
  ([settlement-model.json](results/settlement-model.json)): by count it can bottleneck under congestion; by value it
  is unlikely to.
- Polygon zkEVM: certificate exits need the set of addresses holding value at sunset (chain replay or Polygon's
  published certificate); see [POLYGON-ZKEVM](POLYGON-ZKEVM.md).
- The emergency page has no forged-claim demonstration or archive-wide check (the main page and the CLI do).
