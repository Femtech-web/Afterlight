# Security and trust model

Afterlight never holds funds, never asks for a seed phrase or private key, and puts no contract between a user and
Blast's `BlastExit`. The risks below are about whether the recovery data and app can be trusted and reached.

## Who controls what (read on chain, 2026-12-05/06)

| Component | Address (X Layer unless noted) | Controlled by | What that party could do | Our mitigation |
|---|---|---|---|---|
| BlastExit (Ethereum) | `0x9D31…7869`, `0x23eA…B513` | nobody: `authority = 0x…dEaD` | nothing (no pause, sweep, upgrade, root change) | — |
| SiteRegistry (file store) | `0xd6EF…9ADB6`, UUPS proxy | EOA `0xE4fc10592FA8ad7c408B81e99CfC54Ef4B14283d` | upgrade the store and rewrite or delete files | manifest SHA-256 pinned in the immutable seal; every tree root checked against Ethereum; a changed file is detected, not prevented |
| DomainBinding (names) | `0x6880…6f9`, UUPS proxy | same EOA | change fees or name logic | names are convenience only; files are read by container address without it |
| Processor factory, circuit beacon | `0x1f09…0761`, `0xf70d…991C` | `0xB3D8…3138` (TapeOut admin) | change circuit/NFT logic, hence who "holds" a container | detected by the pinned manifest; the factory is not sealed (`isSealed() = false`) and its implementation already differs from TAP-10's published list |
| Container (ERC-6551) logic | beacon `0x9b13…8f44` | `0xB3D8…3138` | change account logic, e.g. let someone execute as the container (SiteRegistry accepts writes from the container itself) | detected by the pinned manifest |
| Our circuit NFT | after sealing: `AfterlightSeal` | nobody | — | seal has no write, execute, operator or transfer path ([fork tests](contracts/evm/test/AfterlightSeal.fork.t.sol), 11/11) |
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
| Tampered app files | detected | the manifest lists `index.html`'s SHA-256; the seal pins the manifest; `afterlight verify --pinned` checks both |
| Store or container logic upgraded by TapeOut's admin or the store's EOA | detected, not prevented | the strongest residual trust; a second copy elsewhere would not depend on them |
| X Layer stops producing blocks or serving state | not survived from this copy | stated in the README |
| No Ethereum RPC | claim impossible anyway | any node or wallet works |

## Sealing procedure

1. Publish the final package; verify it **as read back from X Layer**, not as uploaded (`afterlight verify --container <c>`).
2. Confirm no operator is active (operators are also revoked by the NFT transfer itself: fork-tested).
3. Deploy `AfterlightSeal(domainBinding, processor, circuitId, container, name, manifestSha256)` with the verified manifest's SHA-256.
4. `safeTransferFrom(publisher, seal, circuitId)`. The seal accepts only that one token.
5. Check `ownerOf(circuitId) == seal` and `seal.manifestSha256() == sha256(afterlight.json)`; rerun `verify --pinned`.

Step 4 is irreversible. It is run only after independent review and explicit approval.

## Reporting

Please report issues privately to the maintainers through GitHub's private vulnerability reporting on this repository.
