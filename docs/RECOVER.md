# Recovering Blast funds without any website

Everything you need is in this package. Nothing here asks for a seed phrase or private key, and no contract
other than Blast's own BlastExit is involved.

## What you need
- The address that held funds on Blast, or a wallet it approved as a redeemer (for example a Safe's owner).
- Any Ethereum node or wallet, to send one transaction to Blast's contract on Ethereum mainnet.
- This package: open `index.html` through TapeKit (or `recover.html` / `/?lite` on a gateway, the lightweight version with no framework, for
  old or slow devices), or run `node afterlight.mjs` (Node 22, no install). Both pages also work opened from a saved
  file: they then read the package from X Layer and check it against the seal.

## Three ways back, depending on what still works

| What still works | What you need | How |
|---|---|---|
| X Layer and TapeOut (normal) | the package's `.tape` name or TapeKit link | open the app; or `node afterlight.mjs lookup 0x… --container <container>` |
| X Layer, but TapeOut's site store, container logic, names or gateways have changed or gone | the processor address and circuit number (or the seal address), and any X Layer RPC | the **Lifeboat**: `node afterlight.mjs fetch --processor <processor> --out pkg` reads every file from the immutable chunk contracts the seal's pinned index lists (only `eth_getCode`), checks each against the pinned manifest, and writes this package; then use `--dir pkg` |
| Nothing on X Layer | a **recovery capsule** saved earlier (about 2 KB per account; app: "Save recovery capsule", or `lookup … --capsule FILE`) | `node afterlight.mjs capsule FILE` checks it against Blast's roots and Ethereum alone and prints the transaction |

The Lifeboat and the app's own fallback refuse a seal whose code is not AfterlightSeal's, a seal that does not hold
the circuit, an index that does not match the seal's pin, a missing chunk, code that is not a STOP-prefixed data
contract, and any file whose bytes do not match. A capsule holds no secret: its contents are already public in
Blast's data. It cannot be used by anyone else to take your funds, because Blast's contract pays only the account or
its approved redeemers.

## With the included tool
```
node afterlight.mjs lookup 0xYourAddress --dir .
```
It prints your entitlement, whether it is already claimed, a simulation of the claim on Ethereum, and the
exact unsigned transaction (`to`, `value`, `data`). Send that transaction from the account itself or from
one of the redeemers it lists. ETH and DAI are paid to the sender.

## Before you sign
```
node afterlight.mjs check-tx tx.json --from 0xYourSender
```
checks the transaction your wallet is about to send (`{"chainId", "to", "value", "data"}`), offline: Ethereum, value
0, one of Blast's two contracts, the `claim` function with nothing appended, an account, amounts and redeemers whose
proof reaches Blast's root, and a sender Blast's contract accepts. Both pages run the same check on their own
transaction before your wallet sees it.

## If the public nodes are slow or blocked
The pages accept your own nodes and mirrors (`?xrpc=URL1,URL2&erpc=URL&mirror=URL`, or "Use your own nodes or a mirror" on the Recover page).
A mirror is any copy of this package folder on any web server; its files are used only if they match the manifest.

## By hand, with any contract tool (Etherscan "Write contract", Foundry `cast`, a Safe transaction builder)
Contract: `0x9D31771458B421C7EA8A06CB8D12663E91617869` (balances) or `0x23eA8c6ACEb5673BBd712137cE2Aa33db36CB513`
(unfinished withdrawals). Function:
```
claim(address user, uint256 ethAmount, uint256 usdAmount, address[] _redeemers, bytes32[] proof, bytes32 root)
```
`afterlight lookup` gives every argument. The contract checks, in order: not paused, sender is `user` or one of
`_redeemers`, `root` is one of its accepted roots, `user` has not claimed, and the Merkle proof. A wrong value
fails with `InvalidRedeemer`, `InvalidRoot`, `AlreadyClaimed` or `InvalidProof`, and nothing is paid.

## Checking that this package is genuine
```
node afterlight.mjs verify --dir .
```
rebuilds all 65 Merkle trees from the package and asks Ethereum whether Blast's contract accepts each root.
