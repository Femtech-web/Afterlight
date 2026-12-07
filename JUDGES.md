# For judges: X Layer TapeOut Accelerate

Open **https://1-2-494.tapekit.org/** and press *Try it with a real Blast account*, then *Check our claims* → *Run all
live checks*. Every result is labelled live on mainnet, simulated in your browser, or recorded.

| Criterion | What Afterlight brings | See it |
|---|---|---|
| **User value and commercial potential** | Blast's recovery contracts still hold about 9,250 ETH and 8.8M DAI, payable only with proofs from 2.2M records blast.io served; Afterlight keeps them recoverable without blast.io. Users pay nothing. Proposed model: protocols and ecosystems pay to have their recovery path preserved (or fund it through grants); wallets integrate the free SDK. No commercial traction or recovered funds are claimed: we demonstrate entitlements and Ethereum's simulation of real claims | Home, Recover; [OUTREACH](docs/OUTREACH.md) on who is unclaimed and why |
| **Innovation** | Recovery that outlives the app: data, proof logic and the app itself in one TapeOut package; the **Lifeboat** rebuilds a TapeOut site from its immutable chunk contracts without the registry or gateway; a seal that removes the publisher's write access | Lifeboat page (live on mainnet, incl. COIN-OP); Check our claims |
| **Ecosystem integration** | Afterlight's own processor (#494, supply cap 1), DeWEB container, SiteRegistry chunk storage, TapeKit delivery, DomainBinding name, AfterlightSeal; Lifeboat is a reusable TapeOut developer tool | README "Why TapeOut is central"; Lifeboat page |
| **Product readiness and UX** | Live on X Layer mainnet; recovery in four plain steps with no wallet needed to check; a 123 KB emergency page (`/?lite`); SDK on npm (`afterlight-sdk`); CLI and 11 KB reader in the package and the GitHub Release; docs inside the app | Recover, Developers, Docs |
| **Demo video** | Human-narrated: a real Blast claim checked and simulated by Ethereum, the Walkaway Test, forged claims rejected by Ethereum, the seal and the Lifeboat, a cold start from the recovery card, the SDK | [youtu.be/A1fL_-MC0to](https://youtu.be/A1fL_-MC0to) |

**Independently verifiable** (raw results in [`docs/results/`](docs/results)):
- all 65 Blast trees rebuilt five ways and accepted by Blast's contract on Ethereum;
- the release on X Layer read back byte for byte through two operators; from an empty folder, the recovery card's
  printed commands fetched the 11 KB reader from X Layer, rebuilt all 114 files in 64 s, and Ethereum accepted all 65
  roots (observed, mainnet);
- sealed: the seal holds the circuit and pins the manifest and Lifeboat; the publisher's overwrite and delete of
  `index.html` succeed in simulation one block before the seal and revert now, through two operators (observed, mainnet);
- a fresh browser with blast.io and every Afterlight host blocked recovered a real claim through TapeOut (observed);
- several failures at once (registry gone, lying and dead nodes, throttled honest node): reader, CLI and both pages
  recover; impossible cases refuse (fork-based fault injection);
- 1,000 simulated users under combined failures: 0% (original) → 97.1% → 100% with a verified mirror (simulated
  providers; no public mirror is deployed);
- the portable archive on the GitHub Release, downloaded by a stranger and authenticated against the card read from
  Ethereum, recovers a real claim with X Layer unreachable (observed); a corrupted copy is refused (local experiment);
- an independent MerkleDistributor adapter built from the spec alone: 27/27; all 62,258 Polygon zkEVM pre-certificate
  withdrawals rebuilt from public logs, root identical to Ethereum's (observed).

**On X Layer:** processor `0xeb8fd696dB3659713FDfcd582D676ecFac688fc1` (Afterlight, #494) · circuit `#1` ·
container `0xC3A96cdAc3DD79F8B7AC679A79FE5bA64e5D5a42` · name `1.2.494.tape` · release 1.0.1, manifest
`0x32d018f3bbc7d00e9092b13b6e79e04ba8ae6e78b649855c50ad0ea9b49131b9` · seal `0x335663164dadcf6fe79b1df78936d09bcbe3b48e`
(tx `0xd6168f57abdd8509b2ceb69eaf0d6b6a3ce1522265a627798722aaecacbf38a6`) · recovery card
[`deployments/xlayer-card.md`](deployments/xlayer-card.md), anchored on Ethereum in tx
`0xdebcf82da490056f71c17dcab395b4f983aaac3684030bd761f10935aaa5dd85` by the same publisher address that created the
processor and the seal ([check](docs/results/card-anchor.json)) · SDK `afterlight-sdk@1.0.0` on npm.

**Reading the docs:** documents inside the sealed package were written before sealing and are fixed by the seal, so some say
"not sealed" or name release 1.0.0; the seal pins 1.0.1. The npm package's bundled README predates its own
publication. The live page's trust line and the card are authoritative.

**Honest limits:** Polygon zkEVM is partial (pre-certificate withdrawals rebuilt but not yet searchable in the app;
certificate payouts need Polygon's list). Capacity was measured against simulated providers. TapeOut's admin upgrades
are detected and recoverable through the Lifeboat, not prevented. The package lives on X Layer; capsules and copies
cover X Layer being unavailable: the tested off-X-Layer copy is the portable archive on the GitHub Release. No Arweave
copy or public mirror is deployed; both are supported for later. The publisher holds no funds (all returned).
