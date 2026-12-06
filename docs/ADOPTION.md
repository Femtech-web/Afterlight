# Who Afterlight is for, and who pays

## The people it helps

People who held funds on a chain or app that has shut down, and who still have a claim on an immutable L1 contract
but depend on a website to exercise it. For Blast today, the 14,653 accounts worth $100 or more that had not claimed
at Ethereum block 26,567,189 (7,200.96 ETH and 8,253,594 DAI), plus about 97,000 smart-wallet accounts whose owners
must claim for them. **They never pay**: the package, the app and the tools are free to use, and claims go straight
to the original contract.

## The teams who should publish a package before they shut down

| Who | Why | Evidence they already spend on recovery |
|---|---|---|
| Rollup operators and chain foundations winding down | Turns "claimable in principle" into "claimable after we're gone"; reduces support load and reputational and legal risk from stranded users | Blast built and funded recovery contracts and a site; Polygon ran a claims interface, migration grants and proof-of-ownership tooling; Matter Labs published zkSync Lite's snapshot |
| Ecosystems hosting many chains (OP Superchain, Arbitrum Orbit, ZK Stack, Polygon Agglayer) | Every member chain's shutdown reflects on them; a standard package is something they can require or fund | They fund public goods and set chain standards; no sunset standard exists today |
| Rollup-as-a-service providers | Wind-down is part of the lifecycle they sell | 2026 shows the need (Syndicate Labs closed in May) |
| Bridges and DeFi protocols retiring infrastructure | Same problem: claims against contracts that outlive their front ends | — |
| Wallets and explorers | "You have unclaimed funds on a retired chain" is a retention feature they can read from X Layer | Binance Wallet ended Blast support on 30 Nov 2026 and points users to blast.io |

## Model (hypothesis, not yet validated)

- **Recovery readiness, sold before shutdown:** a one-time fee from the team shutting down for a verified,
  sealed recovery package (data, app, verifier, seal, ten years of name activation), plus a public verification report.
- **Public-interest cases** (like Blast, built retroactively): funded by ecosystem grants.
- **Wallet and explorer integrations:** read the packages directly from X Layer; no fee needed for users.
- **Never:** charging users, taking a cut of claims, or holding funds.

## Making it a standard

The package format is open ([FORMAT.md](FORMAT.md)), independently implementable (a clean-room verifier exists in
`independent/`), and could be proposed to the TapeOut community as a TAP. The recommended practice for any team
retiring a chain: publish the claim data and a verifier where anyone can check them against the L1 contract, before
the website goes away. Matter Labs did this by hand for zkSync Lite; Afterlight makes it a repeatable package.
