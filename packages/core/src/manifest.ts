import { type Bytes, bytesToHex } from "./bytes.ts";
import { sha256 } from "./keccak.ts";

export const PACKAGE_FORMAT = "afterlight-package/1";

export interface SegmentEntry {
  path: string;
  tree: number;
  root: `0x${string}`;
  leaves: number;
  bytes: number;
  sha256: `0x${string}`;
}

export interface ClaimSet {
  id: string;
  label: string;
  chainId: number;
  contract: `0x${string}`;
  implementation: `0x${string}`;
  adapter: string;
  leaf: string;
  tree: "openzeppelin-standard";
  partition: { by: "address-prefix-bits"; bits: number };
  assets: { symbol: string; field: "a" | "b"; decimals: number; token?: `0x${string}` }[];
  segments: SegmentEntry[];
  redeemerIndex?: { path: string; bytes: number; sha256: `0x${string}` }[];
}

export interface FileEntry {
  path: string;
  bytes: number;
  sha256: `0x${string}`;
  contentType: string;
}

export interface PackageManifest {
  format: typeof PACKAGE_FORMAT;
  name: string;
  description: string;
  source: { url: string; retrieved: string; rawChecksumsSha256: `0x${string}`; note: string };
  home?: { chainId: number; name: string; container: `0x${string}`; processor: `0x${string}`; circuitId: string };
  claimSets: ClaimSet[];
  files: FileEntry[];
}

// Canonical form: keys sorted at every level, no whitespace, so the same manifest always hashes the same.
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

export function manifestBytes(m: PackageManifest): Bytes {
  return new TextEncoder().encode(canonicalJson(m));
}

export function sha256Hex(b: Bytes): `0x${string}` {
  return bytesToHex(sha256(b));
}
