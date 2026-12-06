# Recovering Blast funds without any website

Everything you need is in this package. Nothing here asks for a seed phrase or private key, and no contract
other than Blast's own BlastExit is involved.

## What you need
- The address that held funds on Blast, or a wallet it approved as a redeemer (for example a Safe's owner).
- Any Ethereum node or wallet, to send one transaction to Blast's contract on Ethereum mainnet.
- This package: open `index.html` through TapeKit, or run `node afterlight.mjs` (Node 22, no install).

## With the included tool
```
node afterlight.mjs lookup 0xYourAddress --dir .
```
It prints your entitlement, whether it is already claimed, a simulation of the claim on Ethereum, and the
exact unsigned transaction (`to`, `value`, `data`). Send that transaction from the account itself or from
one of the redeemers it lists. ETH and DAI are paid to the sender.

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
