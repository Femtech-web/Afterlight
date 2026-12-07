# Afterlight mainnet references (release 1.0.1, sealed)

The recovery card is the root of trust; everything below can be checked against X Layer and Ethereum.

| | |
|---|---|
| App | https://1-2-494.tapekit.org/ (`tape://1.2.494.tape`) · lightweight page `/?lite` |
| Demo video | https://youtu.be/A1fL_-MC0to |
| Processor | `0xeb8fd696dB3659713FDfcd582D676ecFac688fc1` (Afterlight, #494, supply cap 1) · circuit `1` |
| Container | `0xC3A96cdAc3DD79F8B7AC679A79FE5bA64e5D5a42` |
| Manifest SHA-256 | `0x32d018f3bbc7d00e9092b13b6e79e04ba8ae6e78b649855c50ad0ea9b49131b9` (114 files) |
| Lifeboat | head `0x183196be172dc4dd36e62d337d5a947654a0fcc5`, index SHA-256 `0xb8b1f09db070bd597e1276ac6706490fa25182a1994b25a52f792d26a9d0af75` |
| Seal | `0x335663164dadcf6fe79b1df78936d09bcbe3b48e`; deploy tx `0x1893a3a47990c4b4d01edf5507e6c13e48b75e45436fdd0798e4965a04d7d450`, circuit transfer tx `0xd6168f57abdd8509b2ceb69eaf0d6b6a3ce1522265a627798722aaecacbf38a6` (X Layer block 77,903,596) |
| Reader | data contract `0x1a873716755d6a6f56ea30d92989a6f46b3398bd` (`lifeboat.mjs`, 11,347 bytes, SHA-256 `0x8865b0cb1d6d1b0245802545e50dc3c6280b22ca4c3f0f67683f538a7570e550`) |
| Recovery card | [`xlayer-card.md`](xlayer-card.md) · [`xlayer-card.json`](xlayer-card.json) |
| Card anchor | Ethereum tx `0xdebcf82da490056f71c17dcab395b4f983aaac3684030bd761f10935aaa5dd85` (block 26,580,654; [record](card-anchor.json); [check](../docs/results/card-anchor.json)) |
| Publisher | `0x9702796836EE10DB9906eEcee673D90C1E76A877`: created the processor, minted the circuit, deployed the seal, anchored the card; now holds nothing ([returns](funds-returned.json)) |
| npm | [`afterlight-sdk@1.0.0`](https://www.npmjs.com/package/afterlight-sdk) |
| GitHub Release | [v1.0.1](https://github.com/Femtech-web/Afterlight/releases/tag/v1.0.1), including the portable archive `afterlight-package.tar` (SHA-256 `0x76b90f96da6687e6651c743a734d060c0f753b4b32e3924843fa5255a92719ce`) |
| Source | tag `v1.0.1-source` (reproduces the package; see the README's *Reproduce*). Tag `v1.0.1` is kept as published |
| Arweave | not deployed (supported for later; no copy or mirror exists) |

Other files here: `xlayer.json` (every mainnet transaction of the deployment), `xlayer-home.json` (the name), and
`*fork*` files from rehearsals on local forks (not mainnet).
