# Afterlight on TapeOut versus the alternatives

Same dataset throughout: Blast's recovery data plus a recovery app, about 60 MB. Measured values are marked (m);
quoted ones (q); judgements are ours.

| | Afterlight on TapeOut / X Layer | Arweave (ar.io) | IPFS (+ pinning, ENS) | Conventional hosting (blast.io-style) | FundsCheckers / blast-exit-checker |
|---|---|---|---|---|---|
| Publishing cost for ~60 MB | ≈ 0.27 OKB gas (m: 224–225 gas/byte at 0.020 gwei) + 0.08 OKB container ≈ **$24** | ≈ $31/GB (q, Nov 20) ≈ **$2** | free to add; pinning is a recurring fee | cheapest | no data of their own |
| Why the bytes stay | contract state every X Layer full node keeps | storage endowment | only while someone pays to pin | only while the operator pays | n/a: both read blast.io |
| Reading | `eth_call` on any X Layer RPC, incl. a wallet's; 466–684 KB/s with 12 parallel reads (m) | ar.io gateways | gateways, DHT, Helia | one origin | blast.io |
| One lookup | ~0.9 MB, ~1–2 s, proof rebuilt locally (m) | similar bytes | similar bytes | per-address file (q) | per-address file from blast.io |
| Integrity | on-chain SHA-256 per file; manifest pinned in an immutable seal; roots checked on Ethereum | data roots; gateway trust unless verified | CID self-verifying | none | blast-exit-checker checks roots (m); FundsCheckers does not say |
| App integrity | TapeKit shells run no off-chain script (CSP) and flag off-chain references | a page may load any remote script | same | same | same |
| Mutability | holder can change files until sealed; store and container logic upgradeable by TapeOut-side keys (detected via the pin) | immutable | immutable CID, mutable name | fully mutable | — |
| After the operator disappears | works (sealed; name renewable by anyone) | works | works while pinned | gone | gone with blast.io |
| Chain dependency | X Layer | Arweave | IPFS + pinner | the host | blast.io |

## What we conclude

- **For raw storage, Arweave is cheaper (about 10×) and immutable by design.** We say so in the pitch.
- **TapeOut's advantage is the executable, verifiable package**, not the cheapest bytes: the money-moving page is
  served under a rule that forbids off-chain scripts; it is retrievable with plain EVM JSON-RPC that every wallet and
  RPC provider already speaks; name, data, app and seal live in one place nobody controls, checked with the same
  tools used to claim.
- **The recovery data authenticates itself against Ethereum**, so any extra copy (Arweave, IPFS, a USB stick) adds
  resilience without adding trust. A mirror is a sensible next step, not a hackathon feature.
- Existing independent tools (FundsCheckers, blast-exit-checker) are good but read blast.io; Afterlight is the
  missing piece they could point at.
