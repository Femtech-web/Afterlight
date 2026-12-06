export const BLAST_EXIT = {
  balances: {
    id: "contract-1",
    address: "0x9D31771458B421C7EA8A06CB8D12663E91617869",
    implementation: "0xc0ed1264c60540591d3d9fe224c7b957d24f69df",
    prefixBits: 6,
  },
  withdrawals: {
    id: "contract-2",
    address: "0x23eA8c6ACEb5673BBd712137cE2Aa33db36CB513",
    implementation: "0xbd905d3d62f5d72ab18c4c2d3edcfe549cbea46d",
    prefixBits: 0,
  },
} as const;

export const DAI = "0x6B175474E89094C44Da98b954EedeAC495271d0F";

export const BLAST_EXIT_ABI = [
  {
    type: "function",
    name: "claim",
    stateMutability: "nonpayable",
    inputs: [
      { name: "user", type: "address" },
      { name: "ethAmount", type: "uint256" },
      { name: "usdAmount", type: "uint256" },
      { name: "_redeemers", type: "address[]" },
      { name: "proof", type: "bytes32[]" },
      { name: "root", type: "bytes32" },
    ],
    outputs: [],
  },
  { type: "function", name: "claimed", stateMutability: "view", inputs: [{ name: "", type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "roots", stateMutability: "view", inputs: [{ name: "", type: "bytes32" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "paused", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] },
  { type: "function", name: "authority", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  {
    type: "function",
    name: "isApprovedRedeemer",
    stateMutability: "view",
    inputs: [
      { name: "user", type: "address" },
      { name: "_redeemers", type: "address[]" },
      { name: "redeemer", type: "address" },
    ],
    outputs: [{ type: "bool" }],
  },
  { type: "error", name: "InvalidProof", inputs: [] },
  { type: "error", name: "InvalidRoot", inputs: [] },
  { type: "error", name: "InvalidRedeemer", inputs: [] },
  { type: "error", name: "AlreadyClaimed", inputs: [] },
  { type: "error", name: "Paused", inputs: [] },
  { type: "error", name: "ETHTransferFailed", inputs: [] },
] as const;

export function treeIndexOf(user: Uint8Array, prefixBits: number): number {
  if (prefixBits === 0) return 0;
  return user[0]! >> (8 - prefixBits);
}

const KNOWN = new Set(Object.values(BLAST_EXIT).map((c) => c.address.toLowerCase()));

// Claims are only ever built for Blast's own BlastExit contracts, whatever a manifest says.
export function assertKnownBlastExit(address: string): void {
  if (!KNOWN.has(address.toLowerCase())) throw new Error(`refusing claim set for unknown contract ${address}`);
}
