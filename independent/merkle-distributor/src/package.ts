import {
  type PackageManifest,
  CODEC_GZIP,
  LAYOUT_SORTED_COLUMNS,
  PACKAGE_FORMAT,
  SCHEMA_ADDR_U256_U256_ADDRS,
  buildStandardTree,
  bytesToHex,
  concat,
  encodeBody,
  encodeHeader,
  manifestBytes,
  sha256Hex,
} from "@afterlight/core";
import type { Hex } from "@afterlight/sdk";
import { gzipSync } from "node:zlib";
import { ADAPTER_ID, leafHash } from "./adapter.ts";
import type { Claim } from "./claims.ts";

export interface PackageInput {
  id: string;
  claims: Claim[];
  chainId: number;
  contract: Hex;
  token: Hex;
  symbol: string;
  decimals: number;
  rawChecksumsSha256: Hex;
  sourceNote: string;
}

const ZERO_ADDRESS = `0x${"0".repeat(40)}` as Hex;

// Index goes in field a, amount in field b, the list is always empty. One segment, because the contract has one root.
export function buildPackage(p: PackageInput): { files: Map<string, Uint8Array>; manifest: PackageManifest; root: Hex } {
  const body = encodeBody(p.claims.map((c) => ({ account: c.account, a: c.index, b: c.amount, list: [] })));
  const root = bytesToHex(buildStandardTree(p.claims.map((c) => leafHash(c.index, c.account, c.amount))).root);
  const header = encodeHeader({ codec: CODEC_GZIP, layout: LAYOUT_SORTED_COLUMNS, schema: SCHEMA_ADDR_U256_U256_ADDRS, leafCount: p.claims.length, rawLength: body.length, root });
  const segment = concat(header, gzipSync(body, { level: 9 }));
  const path = `data/merkle-distributor/${p.id}/t00.afs`;
  const manifest: PackageManifest = {
    format: PACKAGE_FORMAT,
    name: `MerkleDistributor claims: ${p.id}`,
    description: "Uniswap-style MerkleDistributor claim list (index, account, amount) for Afterlight's merkle-distributor-v1 adapter.",
    source: { url: `synthetic:${p.id}`, retrieved: "2026-12-06T00:00:00Z", rawChecksumsSha256: p.rawChecksumsSha256, note: p.sourceNote },
    claimSets: [
      {
        id: p.id,
        label: `MerkleDistributor ${p.contract.toLowerCase()} on chain ${p.chainId}`,
        chainId: p.chainId,
        contract: p.contract.toLowerCase() as Hex,
        implementation: ZERO_ADDRESS,
        adapter: ADAPTER_ID,
        leaf: "keccak256(abi.encodePacked(uint256 index, address account, uint256 amount)) with index = field a, amount = field b; list is always empty; single keccak, no double hash",
        tree: "openzeppelin-standard",
        partition: { by: "address-prefix-bits", bits: 0 },
        assets: [{ symbol: p.symbol, field: "b", decimals: p.decimals, token: p.token.toLowerCase() as Hex }],
        segments: [{ path, tree: 0, root, leaves: p.claims.length, bytes: segment.length, sha256: sha256Hex(segment) }],
      },
    ],
    files: [],
  };
  return { files: new Map([["afterlight.json", manifestBytes(manifest)], [path, segment]]), manifest, root };
}
