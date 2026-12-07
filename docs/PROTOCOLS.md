# Protocol onboarding: preserve your users' recovery path

For L2 teams, bridges and protocols winding down, or planning so that a shutdown never strands users. The result is a
recovery package: your claim data, the logic that rebuilds proofs, and an app, stored on X Layer through TapeOut and
checked by your own contract on Ethereum.

## Is your protocol a fit?

- Claims are paid by a contract on a chain that keeps running, with no backend in the loop.
- You have the claim list (or the data to rebuild it) and the contract checks a proof against something it stores.
- Ideally nobody can pause or sweep that contract; if someone can, say so to your users.

Afterlight cannot create a claim path, extend a deadline or recover state that was never published.

## The six steps

1. **Prepare the data.** Mirror the claim list and check it against the roots your contract accepts. Blast: 2,212,140
   records, 65 trees, every root accepted on Ethereum; checked five ways ([how](HOW-IT-WORKS.md)).
2. **Choose or write an adapter.** Implement `RecoveryAdapter` ([adapters](ADAPTERS.md)): `contracts`, `find`,
   `status`, `transaction`, `toCapsule`, `fromCapsule`, optionally `verify`. The SDK's `assess` adds the checks
   every protocol needs, so your adapter cannot send a claim anywhere it did not declare.
3. **Build the package.** Records in sorted, compact segments with a canonical manifest that lists every file's
   SHA-256 ([format](FORMAT.md)). Blast's 2.2M records take 57 MB.
4. **Validate against your contracts.** Rebuild every root and ask the contract whether it accepts it; simulate a real
   claim; try forged ones; run the tamper and mutation tests.
5. **Publish through TapeOut.** Your own processor, circuit and container on X Layer; every file stored on chain;
   read back byte for byte through two independent operators ([runbook](RUNBOOK.md), with measured costs: about 0.27
   OKB of storage for 60 MB, plus 0.11 BEM and 0.08 OKB for the processor and container).
6. **Preserve independent access.** Pin a Lifeboat index, seal the package, print the recovery card, anchor the card
   on Ethereum, keep copies elsewhere (mirrors, Arweave) ([preservation](PRESERVATION.md)).

## Evidence that this works without changing Afterlight's core

An independent implementer, given only the specification and the SDK interface, built an adapter for a Uniswap-style
MerkleDistributor (a contract, 20,000 claims, a package): 27/27 end-to-end checks pass on a local chain, including a
real claim sent by a third party, double-claim refusal, capsules and doctored data. Run it:

```
node --import tsx independent/merkle-distributor/src/e2e.ts
```

Their report and our responses are in `independent/merkle-distributor/`. It is a demonstration, not a published
package.

## A harder case: Polygon zkEVM

Polygon's exits are paid by its bridge on Ethereum. All 62,258 ordinary withdrawals made before the shutdown
certificate were rebuilt from public bridge logs in one paced pass, and the result reproduces the root Ethereum
recorded; certificate payouts need the list of addresses that
held value at shutdown, which only a chain replay or Polygon can provide. See [Polygon zkEVM](POLYGON-ZKEVM.md).
