# What Afterlight is

When a blockchain or app shuts down, its users' money is often still claimable from a contract on Ethereum, but
only with data and a website that the operator stops running. Afterlight is **recovery infrastructure that outlives
the app**: it preserves the claim data, the logic that rebuilds proofs and the recovery app itself on X Layer through
TapeOut, so anyone can still check and claim, with no server and nobody's permission.

**Blast is the first complete case.** Blast's L2 shut down on 4 November 2026. Its BlastExit contracts on Ethereum
gave up all admin control and pay any valid claim forever, but every claim needs a Merkle proof from records that only
blast.io served. Afterlight preserved all 2,212,140 records, checked every one of the 65 trees against the roots
Blast's contract accepts, and published them with the app, a CLI, an SDK and these docs on X Layer mainnet.

## Supported recovery packages

| Package | Status | What works |
|---|---|---|
| Blast L2 | **Complete** | Every record; lookup, proof, status, simulation, capsules and claiming from your own wallet; app, emergency page, CLI, SDK |
| Polygon zkEVM | **Partial** | All 62,258 ordinary withdrawals made before the shutdown certificate rebuilt from public bridge logs and matched to the root Ethereum recorded (13,271 unclaimed; not yet searchable in the app); personal capsules while Polygon's claim API answers; certificate payouts need Polygon's list or a chain replay ([details](POLYGON-ZKEVM.md)) |
| MerkleDistributor (Uniswap-style) | **Adapter demonstrated** | Built independently from the specification, 27/27 end-to-end checks on a local chain; no live package |
| Anything else | **Build with the SDK** | A protocol whose claims are paid by a contract on a surviving chain, against a published claim list ([onboarding](PROTOCOLS.md)) |

## Quick starts

**Recover your funds (no technical knowledge).** Open the app (`https://1-2-494.tapekit.org/`, or the `.tape` name in
a TapeKit browser), choose *Recover*, paste the address that held funds on Blast. You see your entitlement, whether it
is still unclaimed, a simulation of the claim on Ethereum and the exact transaction, in plain words. Save the 2 KB
recovery capsule, then claim from your own wallet. Old phone or slow link: `/?lite` opens the 123 KB emergency page.
Afterlight never asks for a seed phrase or private key, never holds funds and charges nothing.

**Integrate recovery into a wallet.** `npm install afterlight-sdk`, or take `sdk/afterlight-sdk.mjs` from the package, with a working example:
```
node examples/wallet-integration.mjs <package folder> 0x007fee34d1095c8b6be44a9030bf6305ea366848
```
See [SDK installation and integration](SDK.md). The app's *Developers* page runs the same SDK in your browser.

**Preserve your protocol's recovery path.** Follow [protocol onboarding](PROTOCOLS.md): data, adapter, package,
validation against your contract, TapeOut publication, Lifeboat and seal.

**Give a TapeOut site a Lifeboat.** See the [Lifeboat guide](LIFEBOAT.md); the app's *Lifeboat* page inspects any
TapeOut site live and rebuilds its files from their chunk contracts.

**Check our claims.** The app's *Check our claims* page runs the Walkaway Test in your browser, live on mainnet where
possible and clearly labelled where an attack is simulated. Everything else: [guarantees and evidence](GUARANTEES.md).

## Where things live

Everything a user, developer or reviewer needs is in the published package on X Layer: `index.html` (the app),
`recover.html` (emergency page), `afterlight.mjs` (CLI and verifier), `lifeboat.mjs` (the 11 KB standalone reader),
`sdk/afterlight-sdk.mjs`, `examples/`, `docs/`, the manifest `afterlight.json` and all of Blast's records. The source
is on GitHub (MIT). No Afterlight server exists or is needed.
