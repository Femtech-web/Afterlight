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

For ordinary withdrawals made before the certificate, yes: a bounded pass over public bridge logs rebuilds them and
Ethereum checks the result (12-07 section). For certificate exits, not without the set of addresses holding value at
sunset, which only a chain replay or Polygon's published certificate provides. What each route gives:

| Route | What it yields | Verdict |
|---|---|---|
| Ethereum events and calldata | The local exit root `0xf11d…f804`, every rollup's root, the exit-root pairs, and claims already made (each `claimAsset` carries a full proof). The exit certificate's settlement calldata is 1,252 bytes. | Enough to **verify** any exit list, not to **produce** one: the ~940k exits are not on Ethereum. |
| Proofs inside past claims | Every node on the path of each claimed leaf. | Pins 98% of 1,024-leaf subtree roots (modeled, 2,084 claims), but a user still needs the addresses around their own leaf. See the 12-07 section. |
| Replaying zkEVM from Ethereum (cdk-erigon / zkevm-node L1 sync), then re-running Polygon's open-source `exit_certificate` tool | The full L2 state at sunset, then the exit list; a correct result must reproduce `0xf11d…f804` exactly, so it would be self-checking. | Possible in principle. Impractical here: replaying 33.4M L2 blocks takes days and hundreds of GB, the tool needs `debug_accountRange` on an archive node, and its output also depends on configuration flags and Agglayer balance caps that are not all public. |
| zkEVM RPCs (`zkevm-rpc.com` still answers, with history) | Any address's balance at the final block. | Gives the amount of a native-ETH exit but not its position in the tree or its siblings; enumerating every address would mean crawling, which we have not done. |
| Public datasets (block explorers, analytics warehouses) | Historical L2 transactions and logs. | Not the sunset state or the certificate; same gap as above. |
| **Polygon publishes `exit-certificate-signed.json`** (or opens the archive bucket) | The ordered exit list. | **The clean route.** Afterlight would then publish a complete zkEVM package exactly as it does for Blast, verified against `0xf11d…f804`. A request is drafted, not sent. |

Until then, the practical protection is per user: `afterlight zkevm-preserve <address>` saves a personal recovery
capsule now, while the API exists, and `zkevm-claim` uses it later with Ethereum alone.

## 2026-12-07: what a full rebuild needs, measured

The exit tree has two parts, and they need different things. Raw results: [results/polygon/](results/polygon/).

| Part | What rebuilds it | Evidence | Result |
|---|---|---|---|
| **Exits made before the certificate** (ordinary withdrawals) | The L2 bridge's `BridgeEvent` logs plus the tree's frontier at a starting block; no replay | **Benchmarked** on 300,000 L2 blocks (676 exits, 30 log requests, 94 s of reads, under 0.1 s to decode and build) | Rebuilt root equals Ethereum's pre-certificate root exactly; 144 of the slice's 664 exits to Ethereum are unclaimed; a claim from one of them simulates successfully on Ethereum |
| **Same, whole chain** | Same method over all 33,391,890 L2 blocks, from an empty tree | **Observed, 2026-12-07**: 3,340 log requests paced one per second (68 min), no retries needed; [history-full.json](results/polygon/history-full.json) | **All 62,258 pre-certificate exits rebuilt; the root equals Ethereum's pre-certificate root `0x1fe9…2345` exactly**, the final frontier matches, and the root is anchored to an exit-root pair Ethereum still knows, so each exit is claimable today. 62,057 go to Ethereum: 48,786 claimed, **13,271 unclaimed** (12,507 asset exits, of which 11,584 are native ETH totalling 29.62 ETH; the rest USDC, POL/MATIC, USDT, DAI and others; plus 764 message exits). A claim from one of them simulates successfully |
| **The exit certificate** (balances at sunset, ~937–954k leaves) | Each EOA's final balances at L2 block 33,391,890, the token metadata, and aggkit's order rule (EOAs by address; ETH, then tokens by wrapped address; then WETH-vault holders) | **Benchmarked** for one address: its leaves match Polygon's claimer listing and reach Ethereum's local exit root `0xf11d…f804`; 59 overlapping proof nodes consistent; 22 calls, 6.6 s | The content and order rule are reproducible from public data |
| Same, every leaf | The ordered **set of all addresses** with a final balance | Sequencer datastream (the only complete public copy of L2 blocks after 2025-12-03): **benchmarked** 50,000 entries in 67 s, so all 19.3 GB ≈ 70 h on one connection, **plus** executing the blocks (unmeasured). Archive `debug_accountRange`: not public. Enumerating addresses and reading balances: 117 ms per address (benchmarked, 100 addresses), ~30 h for ~940k, i.e. bulk crawling | **This is the boundary.** Full coverage needs that address set; it is obtainable only by replaying the chain from the datastream or by bulk enumeration, neither run here. Any result checks itself: it must reproduce `0xf11d…f804` |
| A single user, without the address set | Proofs inside claims already made on Ethereum pin subtree roots | **Modeled** over 2,084 observed claims: 98% of 1,024-leaf blocks have a known root | Narrows the need from all leaves to the ~1,024 around the user's position, but finding which addresses those are still needs enumeration of that address range |

**Minimum information for a valid claim.** For one exit: the leaf (type, origin network and token, destination,
amount, metadata), its 32 siblings to zkEVM's local exit root, that root's 32 siblings in the rollup exit tree, and an
exit-root pair Ethereum already knows. Afterlight derives the second and third from Ethereum alone
(`zkevm-claim`). For every exit: the complete ordered leaf list of both parts above.

So: ordinary pre-certificate withdrawals **are** fully reconstructed without Polygon, by one bounded log pass whose result
Ethereum checks (done 2026-12-07). Building and simulating the claim for any of them is demonstrated; looking them up
in the app is not built yet. Certificate exits need either the address set (chain replay, ~70 h of download plus execution) or
Polygon publishing the certificate. Until one of those happens, `zkevm-preserve` while Polygon's API answers remains the
protection for certificate exits. No interface can extend a contract-enforced deadline or change who is eligible.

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
