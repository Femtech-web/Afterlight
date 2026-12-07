export const XLAYER = {
  chainId: 196,
  siteRegistry: "0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6",
  domainBinding: "0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9",
  opener: "0x536adD8F30f03b69f6fbF29d425A816A0dC50106",
  factory: "0x1f09DAeFA827f02CBb40967cc91b259763760761",
  rpcs: ["https://xlayerrpc.okx.com", "https://rpc.xlayer.tech", "https://xlayer.drpc.org"],
} as const;

export const CHUNK_BYTES = 24_000;
export const MAX_CHUNKS = 350;
export const RANGE_BYTES = 96 * 1024;

export const SITE_REGISTRY_ABI = [
  { type: "function", name: "fileInfo", stateMutability: "view", inputs: [{ type: "address" }, { type: "string" }],
    outputs: [{ name: "size", type: "uint32" }, { name: "contentType", type: "string" }, { name: "sha256Hash", type: "bytes32" }, { name: "updatedAt", type: "uint40" }, { name: "chunkCount", type: "uint256" }] },
  { type: "function", name: "readRange", stateMutability: "view", inputs: [{ type: "address" }, { type: "string" }, { type: "uint256" }, { type: "uint256" }], outputs: [{ type: "bytes" }] },
  { type: "function", name: "chunksOf", stateMutability: "view", inputs: [{ type: "address" }, { type: "string" }], outputs: [{ type: "address[]" }] },
  { type: "function", name: "pathCount", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "pathsRange", stateMutability: "view", inputs: [{ type: "address" }, { type: "uint256" }, { type: "uint256" }], outputs: [{ type: "string[]" }] },
  { type: "function", name: "putFile", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "string" }, { type: "string" }, { type: "bytes32" }, { type: "bytes" }], outputs: [] },
  { type: "function", name: "appendChunk", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "string" }, { type: "uint256" }, { type: "bytes" }], outputs: [] },
  { type: "function", name: "removeFile", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "string" }], outputs: [] },
  { type: "function", name: "setFallback", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "string" }], outputs: [] },
] as const;
