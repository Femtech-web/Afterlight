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

## Other chains we checked

- **zkSync Lite:** already independently recoverable (Matter Labs published the snapshot on IPFS and the proof
  generator on GitHub). Afterlight would only add a mirror.
- **Abstract (shutdown 2026-12-15):** no post-deadline claim mechanism exists, so there is nothing to preserve.
