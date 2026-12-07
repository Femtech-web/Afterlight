# Polygon zkEVM: a second, different recovery architecture

Polygon's sunset page says the zkEVM Claims interface "will remain available through December 31, 2027", after
which "recovery by other means may not be practicable"
([polygon.technology/polygon-zkevm](https://polygon.technology/polygon-zkevm); the Claims terms say the same).
We checked what an independent recovery would need.

## How a zkEVM claim works (verified on Ethereum)

- Payout: the Agglayer bridge `0x2a3DD3EB832aF982ec71669E178424b10Dca2EDe` (`claimAsset` / `claimMessage`).
  Anyone may send a claim; funds go to the destination address committed in the leaf.
- Proof: the exit leaf's 32-level proof to zkEVM's **local exit root**
  (`0xf11d9b59…f804`, recorded on Ethereum by the RollupManager after Polygon's exit certificate settled), plus a
  32-level proof of that root inside the **rollup exit tree**, plus a mainnet/rollup exit-root pair Ethereum knows.
- No Polygon signature is needed at claim time.

## What Afterlight does

| Step | Contacts | Result |
|---|---|---|
| `afterlight zkevm-preserve <address>` | Polygon's claimer API (once) and Ethereum | saves the address's exits; refuses any whose leaf does not reach Ethereum's local exit root |
| `afterlight zkevm-claim <file>` | **Ethereum only** | rebuilds the rollup exit tree from every rollup's root on Ethereum, checks it equals Ethereum's, checks the exit-root pair is known, checks `isClaimed`, builds the unsigned `claimAsset` and simulates it |

Demonstrated on a real, unclaimed exit (`0x0F4a…CE50`, deposit 117,905, 0.0032 ETH) with Polygon's site and API,
the zkEVM RPCs and Sequence refused: simulation succeeded; the only host contacted was an Ethereum RPC
([results/zkevm/](results/zkevm/)).

## Limits

- **Coverage:** only exits preserved while Polygon's API exists. The full list (~940k exits) is in Polygon's
  private storage, not public. With it, Afterlight could publish a complete package exactly as it does for Blast;
  we have not crawled Polygon's API in bulk.
- **Trust:** unlike Blast, the bridge, GER manager and RollupManager are upgradeable by Polygon's timelock (3 days,
  0 in emergency) and claims can be paused. Recovery holds while Polygon governance leaves them as they are.
- Assets that sat in smart contracts at sunset are outside the Claims interface and outside this path.

## Can the dependency on Polygon's API be removed?

Not today, without Polygon publishing one dataset. What each route gives:

| Route | What it yields | Verdict |
|---|---|---|
| Ethereum events and calldata | The local exit root `0xf11d…f804`, every rollup's root, the exit-root pairs, and claims already made (each `claimAsset` carries a full proof). The exit certificate's settlement calldata is 1,252 bytes. | Enough to **verify** any exit list, not to **produce** one: the ~940k exits are not on Ethereum. |
| Proofs inside past claims | Every node on the path of each claimed leaf. | Under 1% of exits have been claimed, so most unclaimed leaves have no neighbour in their low subtrees, and a user would still need their leaf index. Not practical. |
| Replaying zkEVM from Ethereum (cdk-erigon / zkevm-node L1 sync), then re-running Polygon's open-source `exit_certificate` tool | The full L2 state at sunset, then the exit list; a correct result must reproduce `0xf11d…f804` exactly, so it would be self-checking. | Possible in principle. Impractical here: replaying 33.4M L2 blocks takes days and hundreds of GB, the tool needs `debug_accountRange` on an archive node, and its output also depends on configuration flags and Agglayer balance caps that are not all public. |
| zkEVM RPCs (`zkevm-rpc.com` still answers, with history) | Any address's balance at the final block. | Gives the amount of a native-ETH exit but not its position in the tree or its siblings; enumerating every address would mean crawling, which we have not done. |
| Public datasets (block explorers, analytics warehouses) | Historical L2 transactions and logs. | Not the sunset state or the certificate; same gap as above. |
| **Polygon publishes `exit-certificate-signed.json`** (or opens the archive bucket) | The ordered exit list. | **The clean route.** Afterlight would then publish a complete zkEVM package exactly as it does for Blast, verified against `0xf11d…f804`. A request is drafted, not sent. |

Until then, the practical protection is per user: `afterlight zkevm-preserve <address>` saves a personal recovery
capsule now, while the API exists, and `zkevm-claim` uses it later with Ethereum alone.

## What an eligible user can do today (and what they cannot)

1. **Preserve, while Polygon's API still answers** (until 2027-12-31):
   `node afterlight.mjs zkevm-preserve 0xYourAddress --out my-zkevm-exits.json`. This asks Polygon's claimer once,
   then refuses any exit whose leaf does not reach the local exit root recorded on Ethereum. The file is a personal
   recovery capsule: it holds no secret, only public exit data.
2. **Later, with Polygon's site, API and RPCs gone:** `node afterlight.mjs zkevm-claim my-zkevm-exits.json`. Using
   Ethereum only, it rebuilds the rollup exit tree from every rollup's root, checks the exit-root pair is known, checks
   the exit is unclaimed, and prints and simulates the unsigned `claimAsset`. Demonstrated on a real unclaimed exit
   (deposit 117,905) with Polygon's hosts blocked ([results/zkevm](results/zkevm/)). Anyone may send it; the funds go to
   the destination in the leaf.
3. **The difference that matters:** an exit preserved this way stays recoverable as long as Ethereum and the bridge
   do. An exit that was **never** preserved cannot be rebuilt by Afterlight or anyone else without Polygon's ordered
   exit list. To make that possible, Polygon would need to publish `exit-certificate-signed.json` (the ordered
   `bridge_exits`, with token metadata) or open the archive bucket; with it, Afterlight would publish a complete
   package checked against `0xf11d…f804`, exactly as for Blast.

## Other chains we checked

- **zkSync Lite:** already independently recoverable (Matter Labs published the snapshot on IPFS and the proof
  generator on GitHub). Afterlight would only add a mirror.
- **Abstract (shutdown 2026-12-15):** no post-deadline claim mechanism exists, so there is nothing to preserve.
