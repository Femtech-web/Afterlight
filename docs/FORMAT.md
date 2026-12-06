# Afterlight recovery package format, version 1

A recovery package is a set of files that lets anyone rebuild Merkle proofs for an immutable claim contract and
check them against that contract, without the original operator. This document is normative for
`afterlight-package/1`; the TypeScript implementation in `packages/` is one implementation of it.

All integers are unsigned. "u32 BE" is a 4-byte big-endian integer. "uvarint" is unsigned LEB128 (7 bits per byte,
least significant group first, high bit set on every byte except the last). Hashes: SHA-256 (FIPS 180-4) and
Keccak-256 (Ethereum's, not SHA3-256). Hex strings are lowercase with a `0x` prefix.

## 1. Files

| Path | Content |
|---|---|
| `afterlight.json` | The manifest (section 2). Its SHA-256 identifies the package and is what a seal pins. |
| `data/<set>/<id>/tNN.afs` | One segment per Merkle tree (section 3). |
| `data/<set>/<id>/redeemers-<h>.afi` | Optional redeemer index, split by the redeemer's first hex digit `h` (section 4). |
| other files | Listed in `manifest.files` (app, tools, instructions, licence). |

## 2. Manifest (`afterlight.json`)

UTF-8 JSON, written in canonical form: object keys sorted by code point at every level, no insignificant whitespace,
strings and numbers as produced by ECMAScript `JSON.stringify`. Fields:

- `format`: `"afterlight-package/1"`.
- `name`, `description`: text.
- `source`: `{ url, retrieved, rawChecksumsSha256, note }`, where the raw archive the package was built from came from, and the SHA-256 of its checksum list.
- `home` (optional): `{ chainId, name, container, processor, circuitId }`, the TapeOut container the package is published in.
- `files`: `[{ path, bytes, sha256, contentType }]` for every file except the manifest and the data files.
- `claimSets`: one entry per claim contract:
  - `id`, `label`, `chainId`, `contract`, `implementation`, `adapter` (here `blast-exit-v1`), `leaf` (human-readable leaf formula), `tree` (`openzeppelin-standard`).
  - `partition`: `{ by: "address-prefix-bits", bits: B }`. The tree that holds account `A` is `A[0] >> (8 − B)` (the top `B` bits of the first address byte); `B = 0` means a single tree, index 0.
  - `assets`: what the two amount fields mean (`a` = ETH in wei, `b` = DAI in wei for Blast).
  - `segments`: `[{ path, tree, root, leaves, bytes, sha256 }]`.
  - `redeemerIndex` (optional): `[{ path, bytes, sha256 }]`.

A reader must reject any file whose SHA-256 differs from the manifest.

## 3. Segment (`.afs`)

```
offset  size  field
0       4     magic "AFS1" (0x41 0x46 0x53 0x31)
4       1     codec      1 = gzip (RFC 1952)
5       1     layout     1 = sorted columns, prefix-delta accounts
6       1     schema     1 = (address account, uint256 a, uint256 b, address[] list)
7       1     reserved, 0
8       4     leafCount  u32 BE
12      4     rawLength  u32 BE, length of the decompressed body
16      32    root       the tree's Merkle root
48      ...   body, compressed with the codec
```

Decompressed body, for `leafCount = L` records sorted strictly ascending by account (byte-wise):

1. Accounts. The first is 20 raw bytes. Each later one is `k` (1 byte, 0 ≤ k ≤ 19, the number of leading bytes it shares
   with the previous account) followed by its remaining `20 − k` bytes.
2. `L` uvarints: field `a` of each record, in the same order.
3. `L` uvarints: field `b`.
4. `L` uvarints: the length `n` of each record's list.
5. The lists, concatenated in record order: `n` × 20-byte addresses each.

The body must be consumed exactly; trailing bytes are an error.

## 4. Redeemer index (`.afi`)

`"AFI1"`, then `count` as u32 BE, then a gzip body: `count` entries sorted ascending by redeemer, each a
prefix-delta address (as in section 3), a uvarint `n`, then `n` 20-byte accounts the redeemer may claim for.

## 5. Leaves and trees (adapter `blast-exit-v1`, tree `openzeppelin-standard`)

Leaf of record `(account, a, b, list)`:
```
listHash = keccak256(concat(pad32(list[0]), pad32(list[1]), …))     # abi.encodePacked(address[]): each element left-padded to 32 bytes
leaf     = keccak256(keccak256(pad32(account) ‖ uint256(a) ‖ uint256(b) ‖ listHash))
```
`pad32(x)` left-pads to 32 bytes with zeros; `uint256(v)` is 32-byte big-endian. This equals `BlastExit.leafFor`.

Tree (OpenZeppelin `StandardMerkleTree`): sort the `L` leaf hashes ascending (byte-wise); create an array of
`2L − 1` nodes; put sorted leaf `i` at index `2L − 2 − i`; for `j` from `L − 2` down to `0`,
`node[j] = keccak256(min(node[2j+1], node[2j+2]) ‖ max(…))` (byte-wise order). The root is `node[0]`.

A proof for the leaf at index `x` is the list of siblings walking up: `node[x+1]` if `x` is odd else `node[x−1]`, then
`x = (x − 1) / 2` (integer division), until `x = 0`.

## 6. Verifying a package

1. SHA-256 every file against the manifest; if a seal pins a manifest hash, compare it with the manifest's SHA-256.
2. For each segment: decode, rebuild the tree, require the rebuilt root to equal both the header root and the manifest root,
   and `leafCount` to equal `leaves`.
3. On the target chain, require `roots(root) == true` on the claim contract for every root.

## 7. Claiming (Blast)

`claim(account, a, b, list, proof, root)` on the claim set's contract, sent by `account` or by any address in `list`.
Funds go to the sender. The contract refuses a wrong sender (`InvalidRedeemer`), an unknown root (`InvalidRoot`),
an account already claimed (`AlreadyClaimed`) and any proof that does not reach the root (`InvalidProof`).
