# Afterlight recovery package format, version 1 (document revision 1.1)

A recovery package is a set of files that lets anyone rebuild Merkle proofs for a claim contract and check them
against that contract, without the original operator. This document is normative for `afterlight-package/1`.
Revision 1.1 tightens wording after an independent clean-room implementation (`independent/python-verifier/`);
it does not change any byte of a conforming package.

Conventions:
- Integers are unsigned. "u32 BE" is 4 bytes big-endian.
- "uvarint" is unsigned LEB128: 7 bits per byte, least significant group first, high bit set on every byte except
  the last. A reader must reject a uvarint longer than 37 bytes or with a value ≥ 2^256, and must reject
  non-minimal encodings (a final byte of 0x00 after the first). Writers always produce the minimal encoding.
- Hashes are SHA-256 (FIPS 180-4) and Keccak-256 (Ethereum's, not SHA3-256).
- In the manifest, every hash and address is `0x` followed by lowercase hex: 64 digits for hashes, 40 for
  addresses. Readers compare addresses case-insensitively.

## 1. Files

| Path | Content |
|---|---|
| `afterlight.json` | The manifest (section 2). Its SHA-256 identifies the package. |
| paths listed in `claimSets[].segments[].path` | One segment per Merkle tree (section 3). Convention: `data/<adapter family>/<contract id>/tNN.afs`, `NN` the zero-padded decimal tree index (at least two digits). Readers rely on the manifest path, not the convention. |
| paths listed in `claimSets[].redeemerIndex[].path` | Optional redeemer index files (section 4). |
| paths listed in `files` | Everything else: app, tools, instructions, licence. |

Every listed path is relative and made of `/`-separated segments of `[A-Za-z0-9._-]`, none of them `.` or `..`.
No two paths may differ only in letter case, and `afterlight.json` itself is never listed. Readers must refuse a
manifest that breaks these rules before reading any file.

A conforming package contains exactly the manifest plus the listed files. Readers must ignore unlisted files and
must never use their content.

## 2. Manifest (`afterlight.json`)

UTF-8 JSON in canonical form:
- object keys sorted at every level by UTF-16 code unit (as ECMAScript's default sort; all keys are ASCII);
- no insignificant whitespace;
- strings and numbers as produced by ECMAScript `JSON.stringify`.

A reader should reject a manifest that is not in canonical form, because its SHA-256 would not be reproducible.

Fields:
- `format`: `"afterlight-package/1"`.
- `name`, `description`: text.
- `source`: `{ url, retrieved, rawChecksumsSha256, note }`.
  - `rawChecksumsSha256` is the SHA-256 of the checksum list (`sha256sum` format, one line per file) of the raw files the package was built from; the list itself is published with the project's evidence.
- `home` (optional): `{ chainId, name, container, processor, circuitId }`, the TapeOut container the package is published in.
- `files`: `[{ path, bytes, sha256, contentType }]`. `bytes` is the exact file length; `sha256` the file's SHA-256.
- `claimSets`: one entry per claim contract.
  - `id`, `label`.
  - `chainId`.
  - `contract`: the claim contract.
  - `implementation`: the implementation address behind it when it is a proxy (ERC-1967 slot).
  - `adapter`: here `blast-exit-v1`.
  - `leaf`: human-readable formula.
  - `tree`: `openzeppelin-standard`.
  - `partition`: `{ by: "address-prefix-bits", bits: B }` with `0 ≤ B ≤ 8`. Account `A` belongs to tree `A[0] >> (8 − B)`, the top `B` bits of its first byte; `B = 0` means tree 0 only. Every tree index from 0 to 2^B − 1 has exactly one segment, and `tree` values are unique.
  - `assets`: what amount fields `a` and `b` mean (Blast: `a` = ETH in wei, `b` = DAI in wei, paid from the token listed).
  - `segments`: `[{ path, tree, root, leaves, bytes, sha256 }]`.
  - `redeemerIndex` (optional): `[{ path, bytes, sha256 }]`.

A reader must reject any file whose length or SHA-256 differs from the manifest.

**Seal.** A package may be published in a TapeOut container whose circuit NFT is held by a seal contract exposing
`manifestSha256() returns (bytes32)`. When `home` is present, a reader should read `ownerOf(home.circuitId)` on
`home.processor`, call `manifestSha256()` on that holder, and report whether it equals the manifest's SHA-256.

## 3. Segment (`.afs`)

```
offset  size  field
0       4     magic "AFS1" (0x41 0x46 0x53 0x31)
4       1     codec      1 = gzip (RFC 1952)
5       1     layout     1 = sorted columns, prefix-delta accounts
6       1     schema     1 = (address account, uint256 a, uint256 b, address[] list)
7       1     reserved, 0
8       4     leafCount  u32 BE, at least 1
12      4     rawLength  u32 BE, length of the decompressed body
16      32    root       the tree's Merkle root
48      ...   body: exactly one gzip member, ending at the end of the file
```

Readers must reject other codec, layout or schema values, a second gzip member or trailing bytes, and a
decompressed length different from `rawLength`.

Decompressed body, for `leafCount = L` records sorted strictly ascending by account (byte-wise):

1. Accounts. The first is 20 raw bytes. Each later account is `k` (1 byte) followed by its last `20 − k` bytes,
   where `k` is the **longest** prefix it shares with the previous account (so `0 ≤ k ≤ 19`).
2. `L` uvarints: field `a` of each record, in record order.
3. `L` uvarints: field `b`.
4. `L` uvarints: the length `n` of each record's list.
5. The lists, concatenated in record order: `n` × 20-byte addresses each.

The body must be consumed exactly. Each list is stored in the exact order it is hashed into the leaf and must be
passed to the claim contract in that order. For `blast-exit-v1` each list is sorted ascending, has no duplicates
and never contains its own account.

## 4. Redeemer index (`.afi`)

```
"AFI1" | count u32 BE | body: exactly one gzip member to end of file
```

Decompressed body: `count` entries sorted strictly ascending by redeemer. Each entry is a prefix-delta address
(rules as in section 3, restarting in each file), then a uvarint `n ≥ 1`, then `n` 20-byte accounts sorted
strictly ascending. The body must be consumed exactly; readers should cap decompression at 64 MiB.

Files are split by the redeemer's first hex digit (lowercase, after `0x`). Taken together, the index is the complete
inverse of the segment lists: a pair (redeemer, account) is in the index if and only if the redeemer appears in that
account's list. It does not include approvals made later on chain with `setRedeemers`.

## 5. Leaves and trees (adapter `blast-exit-v1`, tree `openzeppelin-standard`)

Leaf of record `(account, a, b, list)`:
```
listHash = keccak256(concat(pad32(list[0]), pad32(list[1]), …))     # abi.encodePacked(address[])
leaf     = keccak256(keccak256(pad32(account) ‖ uint256(a) ‖ uint256(b) ‖ listHash))
```
`pad32(x)` left-pads to 32 bytes with zeros; `uint256(v)` is 32-byte big-endian. This equals `BlastExit.leafFor`.

Tree (OpenZeppelin `StandardMerkleTree`):
1. Sort the `L` leaf hashes ascending (byte-wise). Duplicates are an error.
2. Create an array of `2L − 1` nodes, and put sorted leaf `i` at **node index** `2L − 2 − i`.
3. For `j` from `L − 2` down to `0`, `node[j] = keccak256(min(node[2j+1], node[2j+2]) ‖ max(…))` (byte-wise order).
4. The root is `node[0]`.

A proof for the leaf at node index `x` (not its sorted index `i`) is built by walking up until `x = 0`: take the
sibling `node[x+1]` if `x` is odd, else `node[x−1]`, then set `x = (x − 1) / 2` (integer division).

## 6. Verifying a package

1. Check every listed file's length and SHA-256 against the manifest. If a seal is present, compare its pinned hash.
2. For each segment:
   - decode it strictly;
   - check every account against the partition rule;
   - rebuild the tree, and require the rebuilt root to equal both the header root and the manifest root;
   - require `leafCount = leaves`.
3. If a redeemer index is present, check it against the segment lists (section 4).
4. On the target chain, for every root require `roots(root) == true` on the claim contract. For Blast also check:
   - `authority()` is `0x…dEaD` (released: no upgrade, pause or new roots are possible any more);
   - `paused()` is false;
   - the ERC-1967 implementation slot equals `implementation`.

## 7. Claiming (Blast)

`claim(account, a, b, list, proof, root)` on the claim set's contract, sent by `account` or by any address in
`list` (or approved on chain through `setRedeemers`). ETH and DAI go to the sender.

The contract checks in this order, and any failure means nothing is paid:

| Order | Check | Error |
|---|---|---|
| 1 | not paused | `Paused` |
| 2 | sender is the account or an approved redeemer | `InvalidRedeemer` |
| 3 | root accepted | `InvalidRoot` |
| 4 | account not yet claimed | `AlreadyClaimed` |
| 5 | proof reaches the root | `InvalidProof` |
| 6 | ETH sent to the sender with an empty call | `ETHTransferFailed` |
| 7 | DAI transferred | reverts if DAI's transfer fails |

Check 6 runs even when `a = 0`: a sender that is a contract with no way to accept a plain call cannot claim. That
account must be claimed by another listed sender, or by the account itself.
