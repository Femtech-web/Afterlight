# SDK installation and integration

The Afterlight SDK lets a wallet or app find what its users can still recover, prove it on the user's device, prepare
the exact claim transaction, save a recovery capsule and check the transaction before signing. It talks to no
Afterlight server; you choose where package files and Ethereum answers come from, and the SDK checks everything.

## Install

| Source | How |
|---|---|
| The package on X Layer (no npm, no GitHub) | `sdk/afterlight-sdk.mjs` in the published package: one ES module for browsers and Node 22. Get the package with the standalone reader (`node lifeboat.mjs --head … --index-sha … --out pkg`, values from the recovery card) or `node afterlight.mjs fetch --container 0xC3A96cdAc3DD79F8B7AC679A79FE5bA64e5D5a42 --out pkg` |
| npm | `npm install afterlight-sdk` (1.0.0; one bundled module, no dependencies; example in `node_modules/afterlight-sdk/examples/`) |
| Source | `packages/sdk` in the repository (TypeScript) |

## A complete integration in five calls

```js
import { openPackage, discover, assess, blastAdapter, checkClaimTx } from "./afterlight-sdk.mjs";

const pkg = await openPackage(readFile, gunzip);                       // any copy; every file SHA-256-checked
const [r] = await discover(blastAdapter, pkg, [address], eth);         // snapshot entitlement + live status
const e = r.found[0].entitlement;
const a = await assess(blastAdapter, e, eth, sender);                  // checks, then a simulation from sender
const capsule = blastAdapter.toCapsule(e);                             // 2 KB, works with Ethereum alone
const check = checkClaimTx(a.transaction, sender);                     // before the wallet signs
```

`readFile(path)` returns the bytes of a package file from wherever you keep it (X Layer, a mirror, a folder).
`gunzip(bytes, maxBytes)` inflates one gzip member. `eth` is `{ chainId(), call(to, data, from?), getCode(address) }`
over any Ethereum node. The runnable version is `examples/wallet-integration.mjs` (Node 22, no install):

```
node examples/wallet-integration.mjs pkg 0x007fee34d1095c8b6be44a9030bf6305ea366848
```

It prints the entitlement, live status, the simulation, the unsigned transaction, the result of `checkClaimTx` and the
capsule size, for a real Blast account. Nothing is signed or sent.

## What the SDK guarantees, and what stays with you

- `openPackage` refuses a non-canonical manifest, unsafe paths, two paths differing only in case, and any file whose
  SHA-256 differs from the manifest.
- An adapter's `find` proves every entitlement against a root the adapter trusts (for Blast, roots compiled in).
- `assess` accepts only payout contracts the adapter declares, the right chain, a contract with code (not an EIP-7702
  delegation), value 0, an allowed sender and a fresh claimable status, then simulates from the actual sender.
- `checkClaimTx` refuses any change to destination, value, chain, function, amounts, redeemers, proof or sender.
- Your wallet still has to show the user what they sign.

## Privacy

Discovery is local: `discover` without an Ethereum reader sends nothing about the address anywhere (fetching a tree
reveals only which of 64 trees, not the address). Live status asks an Ethereum node about the address; call it when the
user asks.

## API

| Function | Purpose |
|---|---|
| `openPackage(readFile, gunzip)` | Open a package copy with every check above |
| `discover(adapter, pkg, addresses, eth?)` | Entitlements of many addresses (as account or approved sender); status only with `eth` |
| `assess(adapter, entitlement, eth, sender?)` | The protocol-independent checks, the unsigned transaction and a simulation |
| `recover(adapter, pkg, address, eth, sender?)` | `find` + `assess` for each entitlement; refusals reported per entitlement |
| `adapter.toCapsule(e)` / `adapter.fromCapsule(c)` | Save and reload one entitlement; `fromCapsule` re-checks offline |
| `checkClaimTx(tx, sender?)` | Offline check of a Blast claim transaction |
| `blastAdapter`, `zkevmAdapter` | Built-in adapters |
| `RecoveryAdapter` | The interface a new protocol implements ([adapters](ADAPTERS.md)) |
