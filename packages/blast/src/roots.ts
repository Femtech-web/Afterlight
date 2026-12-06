// Blast's claim trees, fixed forever: BlastExit's authority is released, so no root can be added or removed.
// Readers check a package against these instead of trusting its manifest about what exists.
// Source: blast.io manifests (2026-12-05); every root returns roots(r) = true on Ethereum (docs/results/blast-l1-state.json).
export const BLAST_TREES: Record<string, { contract: string; partitionBits: number; trees: readonly (readonly [string, number])[] }> = {
  "blast-balances": {
    contract: "0x9d31771458b421c7ea8a06cb8d12663e91617869",
    partitionBits: 6,
    trees: [
    ["0xfd54b8b1fb031b073538015b2f34432395cd2ec4051d1e6daf3862aab57caa7c", 35853],
    ["0xc17154b5dd9aeb91cbb569d83659cd936b8ae45199f94ea98b1fbd8bbe614ecc", 34506],
    ["0x9bb07ef93844cba3c4a844dcd41680f944d26599208a47b0d62e55d234b805b4", 34224],
    ["0xbdcb56448875f5b82e50f5a2031403bb39d391652b80218264d138f7e779af02", 34464],
    ["0x13d5682dce6b5815a569e575462fe12dd037726e2846fd190c33d20251260781", 34335],
    ["0x2dc1cf04ad5b2ca34bc9719a05c6549c33c4d1709f7d5d85a08286368df49085", 34397],
    ["0x37c4d026a059489986391e8828b136b81f2e8e7a3c7883daf07a9b7aa6dc2c3f", 34532],
    ["0xf6639169411ec1647afa682c3aee41f0028dd44fc1ba2c226aaae5aa57c011a9", 34007],
    ["0xc1893a049328f4239a23506fbf55bee62f44f592dd2639f3c5a5366b299fa329", 34366],
    ["0x7cd008e02ad39e7a4276d2d0c796bd237b3b7b87197a586f37fda9bb52992c2b", 34138],
    ["0xb81b3bcf0a5279e371498f26ac12c12ab37d3a4c6d25c8c22e2a2277c8b4b951", 34108],
    ["0xf3a129a9a17d9c71fbfdfed09ee4d3a43502824c041322fb1e2e26da0f25dc4f", 34352],
    ["0xc0a39098b96e5c6b4e7d64788b517cf8b938f9914c3ca7740ed74fda67f94fce", 34492],
    ["0x7e2e27750096d29e69d86cf25879ee89838fb1bdd41cbee3079b1de2d80e0f07", 34143],
    ["0xc8d2a93acad6ae2d492c927bcbbeef4ee1c6ff3a98d4b69358358d895a051924", 34209],
    ["0x85224818e18a7006c54d979831db019566c6632c2c08338206309599305ce6a6", 33977],
    ["0x8aea1c62a2db1179d28fe8c4410ed5b51745b07de4113550ad4977c139199895", 34303],
    ["0x4115f1e83194191c2bf7a5371047595270070c8bef2d58207c92ce5638992646", 34438],
    ["0x6f365802c60e67cf617635df57d2d80fdd1935abef1ea5a7ac9fce124bb4b265", 34091],
    ["0x064ffc9121e0314177ac2fd70da171adcffec223a3fa6942c09efa8077405fc4", 34322],
    ["0x674b39dc29fb41802d4fb9ba6ba72851769215de677d519be4bd1f03987fcaf3", 34550],
    ["0xdebc3b6a21083165532c5e82f776a069d80aceec389aaa0160fd18c53a8ae62a", 34024],
    ["0xb4ebe506ddbe022848fd3eef4fc82557f1f62123980d96130f3be0b37dee578e", 34548],
    ["0xb960bd06cf2bcce217932e527049948efc7da9a8caaab34c576cb8ffbaa2b272", 34132],
    ["0x557251c76b6b41eaed3d3e9080aea6af393b9fb132560380df9f7da890321413", 34255],
    ["0xc21f18de43d62fff7bd720374cd3bc1e96b17387012f7b72fd4a54ea2f1a7da9", 34457],
    ["0x9b73b70ceb4ce24905acd9c0f2f1935436bb54cdfe3cf2fd864cd94e05d64e35", 33960],
    ["0x5a233859bbb8617a27389325cc857ac68f43d7e1a26ef8c0146c6eef47799a68", 34330],
    ["0x2e062f81498bc0be39381b506ebfcc86e3071ea512e6e8cc9382540649252b93", 34005],
    ["0x1f316450969ad0aedd56b14121357db541a17afd7fc876b2be5cfe1724c700f3", 34357],
    ["0xe6462e979e0a87506f65e0ff47aca6350d0f6012a9e7abc538ab2bc56980ef9a", 34369],
    ["0x21689adba4796584ccd26ee7a11390f54ce7b74b5e32c22810ae13c6934454c8", 34318],
    ["0x15c316787bc806997bb3acfedf387f43e3a4abf9af7bb1cc0b1e1eceffd1d7c1", 34320],
    ["0x8e5a51d25a66739f30721015d622a9425147d0053c353051ee922bb3e88c1888", 34241],
    ["0x4edfc6ab5e0dc602d1cb257ca36a91ec64e788a66ba3aa81e74d1d665d1be665", 34394],
    ["0x5fa6b876c410697d24b91a78b7b158c763f524ce319fe705493333ac3549ee27", 34146],
    ["0x0cf4d815018e1b9ea5c15fb25fb93097255741e66287bc7fbf916b3338444d7e", 34263],
    ["0x26c3032c38e6ff0dffcb08c8aac3e72af7681c139bbd5f9bddf3f385623a0c35", 34550],
    ["0x82773b92f1d46005ce8caf479b0768aa88719a8fd3a508454a2621ebe06950ba", 34680],
    ["0xbde1cffc1a36c3ecf9ed9e8f851c11341a2e34cc091f39e223fca3d7fd9fdc1e", 34640],
    ["0xa396be910497549fe0f8870c68e86822b4adf6e9046b04dfb84046906ff8de0d", 34236],
    ["0x56208a016626d965be0c873aeced7ead32739246cd2a13d39710533221d84635", 34389],
    ["0x0680a4a1844c1c861cf2620b29210f7ee4eeb1174e2f43af95a23458354157c2", 34513],
    ["0x07f994ac5735d7e55469d4507dd9e3bc12d87268d7c56a4f8b51112f6113faf4", 34498],
    ["0x4ebb615759ef67dc4ff5bead0c068062dd873574ca0e068cc2bd8763ca177701", 34224],
    ["0xe074734e0b858d04516d1869f1ac4fc28d4caf023ebacc54afc2c6e9674ee8a4", 34557],
    ["0xa74e06238a94b7dccff042114e22724f733837b2bd0dac7acf4fa7ccac83630e", 34452],
    ["0x5d270c5a0e352a39d0310a90f216a1c8271f6cff54b219c9d4cbecbeeeb7f74b", 34252],
    ["0x13a82d539c27a9aa55e542d541d10ffc74ed1932232e0330cdfe73790c28f17f", 34211],
    ["0x897500b23a44518a9de346a5a39e085bc45cb3b6e9ad938438c8ddf137e60a97", 34357],
    ["0x56455945ebd53f3bd636fdc71b5928484bf424068a55e36385f3331914fbd453", 34557],
    ["0x27ffa390bb5d61e12ab9e52ff7df7d5149ed44deee6714bbf83bdb771222d73b", 34016],
    ["0xb24a4e886288cf972a63fb3147505eab51cedb9c69f707a33a29e69b9e38c7a6", 34292],
    ["0x0368c4f0022b4b808e0ba981d199af098c77b38edfa5f5e0ad1511c945c21c27", 34099],
    ["0xc68e32ba56ad36e9e115d0f2849aa0f221abd2b837748312e2f318d834ffaf8a", 34007],
    ["0x1f4317a94371623161ed9758a57c64efd35378fa5058863dfd9ea9294fd2195c", 34260],
    ["0x7d17a44b63802423c5b112c3da98334bf55d97c1a38fbf8fc027fd046d314feb", 33933],
    ["0xbac47eaae8859a040acbcd1fe07f060086da1e773930fdcc32cda6d30a8c78ac", 34290],
    ["0x2b37b39f39dd104a2ad1d6199b3e00b3d5584adfba8e2f1c64d4cf0b718163d3", 34129],
    ["0x3d8c031594f1dfce32a6818e50d66ec406d882074d00b8f5e6260bc7bd0bb3bd", 34113],
    ["0x837c277113b5dfde25a02107d5b9b8c44281f2bba2ce0d45f426b0530ddb43e2", 34098],
    ["0x7dd6367791b4b04c3fd866275adb8b5facb9f6d1a4fca2d1c41339656240471d", 33971],
    ["0x27abc3e149ecda69793db57d081002b4d4315c714befcbd953195cd906617d0c", 34409],
    ["0x7887380646ba268183648f2b0c2dd6a948f5f55c9cbcf7f415986d43f73705e3", 34477]
    ],
  },
  "blast-withdrawals": {
    contract: "0x23ea8c6aceb5673bbd712137ce2aa33db36cb513",
    partitionBits: 0,
    trees: [
    ["0x5c456d40654bb7070977deeb6083f32f28473391a1ae0acf928015332df177c9", 16004]
    ],
  },
};

interface ManifestClaimSet {
  id: string;
  contract: string;
  partition: { bits: number };
  segments: { tree: number; root: string; leaves: number }[];
}

// A package for Blast must contain exactly both claim sets and all 65 trees with these roots and sizes.
export function assertCompleteBlastPackage(sets: ManifestClaimSet[]): void {
  const ids = Object.keys(BLAST_TREES);
  if (sets.length !== ids.length || !ids.every((id) => sets.some((s) => s.id === id))) throw new Error("package does not contain exactly Blast's two claim sets");
  for (const s of sets) {
    const known = BLAST_TREES[s.id]!;
    if (s.contract.toLowerCase() !== known.contract || s.partition.bits !== known.partitionBits) throw new Error(`${s.id}: contract or partition differs from Blast's`);
    if (s.segments.length !== known.trees.length) throw new Error(`${s.id}: ${s.segments.length} trees, Blast has ${known.trees.length}`);
    for (const g of s.segments) {
      const k = known.trees[g.tree];
      if (!k || g.root.toLowerCase() !== k[0] || g.leaves !== k[1]) throw new Error(`${s.id} tree ${g.tree}: root or size differs from Blast's`);
    }
  }
}
