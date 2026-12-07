# Independent preservation outside X Layer

TapeOut on X Layer is the primary home. A copy elsewhere is defence in depth against X Layer itself becoming
unreachable, the one failure the Lifeboat cannot cover.

## What the copy is

The whole package as one deterministic archive (`scripts/lifeboat/portable-export.sh`): every file, sorted names,
zeroed times and owners, so the same package always gives the same bytes. For the rehearsal package: 60,487,680
bytes; packing it twice gave the same SHA-256.

## How anyone checks a copy, wherever it came from

1. The archive's SHA-256 matches the one on the recovery card (optional; detects a different archive early).
2. `afterlight.json` inside matches the card's manifest SHA-256; every file matches the manifest.
3. `node afterlight.mjs verify --dir <copy> --pinned <manifest hash>` rebuilds all 65 trees and asks Ethereum whether
   Blast's contract accepts each root. Tested with X Layer, TapeKit, GitHub and blast.io unreachable: 65/65, and a real
   claim simulated ([portable-export.json](results/lifeboat/portable-export.json)).

Authenticity therefore never depends on the host: a copy is genuine exactly when it matches the card and Ethereum.

## Where a copy could live

| Option | Cost for 60.5 MB | Permanence model | Independent of us? | Notes |
|---|---|---|---|---|
| **Arweave** | ≈ 0.72 AR ≈ $1.39, once (quoted 2026-12-06) | paid-once endowment for ~200 years of storage; replicated by miners | yes, once uploaded | strongest single option; needs an Arweave wallet and the user's approval to spend and publish |
| Internet Archive | free | non-profit library, decades of track record | yes | needs an account; no economic guarantee |
| IPFS (+ Filecoin deal or pinning service) | small, recurring | only while someone pins it or a deal is active | depends on the pinner | public gateways come and go (Cloudflare and Infura shut theirs) |
| GitHub release | free | while the repository exists | no (our account) | convenient, but not independent of us |
| BitTorrent / copies held by users and communities | free | while someone seeds or keeps it | yes | grows with interest; no guarantee |

**Recommendation:** after mainnet publication and sealing, upload the archive to Arweave (about $1.40, with your
approval) and put its transaction id and the archive SHA-256 on the recovery card. Optionally add an Internet
Archive copy. Do not integrate any of them into the app: a copy needs no special code, only the card.

## Creating a copy versus proving it stays available

- **Creating:** we can prove what was uploaded (the archive's hash, the manifest inside, the Ethereum checks).
- **Availability:** nobody can prove that a host will still serve it in five years. Arweave's design makes it
  economically likely; others depend on goodwill. Evidence can only accumulate: a periodic check that fetches the copy
  and verifies its hash (the "still claimable" check suggested by the product research could do this at no extra cost).
- What a copy never adds: it does not make Blast's contract pay. Recovery still needs Ethereum and Blast's
  `BlastExit`, both of which are outside anyone's archive.

## A copy is also a mirror

Any copy served over HTTP(S) (an Arweave or IPFS gateway, the Internet Archive, a CDN, a laptop) can be given to the
pages as a mirror (`?mirror=<base URL>`): each file is used only if its SHA-256 matches the pinned manifest, so a
mirror adds capacity in front of X Layer without being trusted. In the mass-recovery harness, one mirror that also
corrupted 5% of its responses cut the median recovery time under combined failures from about 26 s to under 4 s at
100 users ([BENCHMARKS](BENCHMARKS.md)).

## Anchoring the recovery card on Ethereum (after sealing, with approval)

The card is the root of trust, so it should exist somewhere that outlives every host, including X Layer. Plan:

1. After the seal, `card` writes `deployments/xlayer-card.json`. Its canonical JSON (about 1 KB) is the anchor.
2. One Ethereum transaction from the publisher to itself, value 0, with the card's bytes as calldata: about 21,000 +
   16 × 1,000 ≈ 37,000 gas, ≈ 0.0000044 ETH at today's 0.12 gwei base fee (the publisher holds 0.000283 ETH on
   Ethereum). Anyone can later read the card from that transaction with any Ethereum node and compare it with copies
   elsewhere.
3. The transaction hash goes into the README and the submission; the Arweave copy (above) carries the same card.

Nothing is sent before the seal and your approval; the transaction is prepared and simulated first.
