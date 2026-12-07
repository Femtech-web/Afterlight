# Security and trust model

Afterlight never holds funds, never asks for a seed phrase or private key, and puts no contract between a user and
Blast's `BlastExit`. The risks below are about whether the recovery data and app can be trusted and reached.

## Who controls what (read on chain, 2026-12-05/06)

| Component | Address (X Layer unless noted) | Controlled by | What that party could do | Our mitigation |
|---|---|---|---|---|
| BlastExit (Ethereum) | `0x9D31…7869`, `0x23eA…B513` | nobody: `authority = 0x…dEaD` | nothing (no pause, sweep, upgrade, root change) | — |
| SiteRegistry (file store) | `0xd6EF…9ADB6`, UUPS proxy | EOA `0xE4fc10592FA8ad7c408B81e99CfC54Ef4B14283d` | upgrade the store and repoint or drop files | TapeKit, our CLI and the app's direct mode refuse any implementation other than `0xa85c…a45f` (fail closed); the app then falls back to the **Lifeboat**, which reads the original chunk contracts without SiteRegistry |
| File chunks | one contract per 24,000 B | nobody (STOP-prefixed data, never executes) | — | the Lifeboat index of them is pinned by the seal |
| DomainBinding (names) | `0x6880…6f9`, UUPS proxy | same EOA | change fees or name logic | names are a convenience; the CLI reads by container address |
| Processor factory | `0x1f09…0761`, UUPS, `isSealed() = false` | `0xB3D8…3138` (TapeOut admin) | upgrade the factory so a `.tape` name or gateway URL resolves to a different container, i.e. a different app | publish and check by container address too (README, JUDGES); the CLI never uses the factory; the factory's implementation already differs from TAP-10's published list |
| Circuit beacon | `0xf70d…991C` | **nobody** (owner renounced, verified 2026-12-06) | — | processor and NFT logic are fixed |
| Afterlight's processor and transistors | own processor (beacon proxy), transistor contract beacon `0x41Cb…Ce65` | **nobody** (both beacons renounced); supply cap 1 already used | — | nobody can tape out another circuit under "Afterlight" |
| Container (ERC-6551) logic | beacon `0x9b13…8f44` | `0xB3D8…3138` (TapeOut admin) | change account logic so someone can execute as the container; SiteRegistry accepts writes from the container itself, so files could be rewritten and TapeKit would serve the new ones (it checks bytes against the registry's updated hashes) | **detected out of band** (the seal pins the original manifest; `afterlight verify` flags it) and **recoverable**: rewriting creates new chunks, and the originals stay where the seal's Lifeboat index lists them (fork-tested) |
| Our circuit NFT | after sealing: `AfterlightSeal` | nobody | — | seal has no write, execute, operator or transfer path ([fork tests](contracts/evm/test/AfterlightSeal.fork.t.sol), 13/13 on Afterlight's own processor, exact `NotOwner()` reverts) |
| Publisher key | `.secrets/publisher.json` (never committed or printed) | us, until sealing | change files before sealing | sealing ends it; app shows "not sealed yet" until then |

## Failures and outcomes

| Failure | Outcome | Notes |
|---|---|---|
| blast.io closes | survived | data, app and manifest are on X Layer |
| Blast disappears | survived | BlastExit is released and unpaused |
| Afterlight's team disappears | survived once sealed | anyone can renew the name through the seal |
| `tapekit.org` gateway disappears | survived | TapeKit extension or desktop shell, TapeTape's DeWEB browser, our CLI, or plain `eth_call` |
| One X Layer RPC operator fails | survived | data authenticates itself against the manifest and Ethereum, so any single node, even untrusted, is enough for integrity; at worst it refuses to answer |
| A node or gateway serves wrong bytes | detected | per-file SHA-256 (manifest and SiteRegistry) and root checks |
| Corrupted or missing chunk | detected | file SHA-256 fails; the publisher re-checks stored bytes before resuming a file |
| Wrong proof, amount, root or sender | rejected by Ethereum | `InvalidProof`, `InvalidRoot`, `InvalidRedeemer`; shown live by "Try a forged claim" |
| Already-claimed account | shown | `claimed(account)` read before simulating; "Already claimed" with nothing left |
| Tampered manifest pointing claims elsewhere | refused | app and CLI only build claims for Blast's two known BlastExit addresses |
| Tampered app files | detected out of band | the manifest lists `index.html`'s SHA-256; the seal pins the manifest; `afterlight verify` checks both automatically when the manifest names its home |
| Store upgrade by the store's EOA | refused | TapeKit, the CLI and the app's direct mode pin the accepted implementation |
| Container-logic or factory upgrade by TapeOut's admin | detected out of band, not prevented; original bytes recoverable through the Lifeboat | the strongest residual trust |
| A lying RPC serves a decoy "seal" with genuine code but other pins | refused | the Lifeboat accepts a seal only if the processor says it holds circuit #1 |
| An impostor "seal" | refused | the app and CLI accept a holder as the seal only if its runtime code equals AfterlightSeal's (immutables masked) and it points at this container, processor and circuit |
| Ethereum RPC lies about claim status, a simulation or a receipt | reduced | status, simulations and receipts are asked of two independent providers; a disagreement is shown instead of an answer. The claim itself is enforced by Blast's contract |
| X Layer stops producing blocks or serving state | not survived from this copy | a personal recovery capsule (Ethereum only) survives it for that account |
| No Ethereum RPC | claim impossible anyway | any node or wallet works |

## Sealing procedure

1. Publish the final package (`scripts/deploy/xlayer.ts publish`); the publisher fails loudly if anything is incomplete.
2. `scripts/deploy/xlayer.ts verify`: every file read back **from X Layer through two independent operators** (OKX and dRPC) at one block and compared byte for byte; on-chain path count equal to the package (no extra files); container, holder and store implementation checked. The result records the manifest hash.
3. `scripts/deploy/xlayer.ts lifeboat`: indexes every file's chunk contracts at one block, proves each reassembles the local file, deploys the index as data contracts and reads the whole package back through it.
4. `scripts/deploy/xlayer.ts seal --i-approve-sealing` refuses unless steps 2 and 3 passed for this exact manifest, re-reads the on-chain manifest, deploys `AfterlightSeal(domainBinding, processor, circuitId, container, name, manifestSha256, lifeboat, lifeboatSha256)` and transfers the NFT. Resumable. Operators are revoked by the transfer itself (fork-tested).
5. `afterlight verify --container <c>` then reports the seal (code, container, pins) automatically; `afterlight verify --seal <seal>` checks the Lifeboat path.

Step 4 is irreversible. It is run only after independent review and explicit approval.

## Reporting

Please report issues privately to the maintainers through GitHub's private vulnerability reporting on this repository.
