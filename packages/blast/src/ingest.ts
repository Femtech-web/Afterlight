import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { hexToBytes } from "@afterlight/core";
import type { BlastRecord } from "./leaf.ts";

export interface IngestedTree {
  root: string;
  leaves: number;
  records: (BlastRecord & { node: number })[];
}

export interface Manifest {
  version: number;
  shardPrefixLength: number;
  chunkDepth: number;
  trees: { root: string; leaves: number }[];
  redeemerPrefixLength?: number;
}

// Reads blast.io's shard files: { "0xaddr": [ethWei, usdWei, tree, node, redeemers?, pending?] }
export function ingestContract(dir: string): { manifest: Manifest; trees: IngestedTree[] } {
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as Manifest;
  const trees: IngestedTree[] = manifest.trees.map((t) => ({ root: t.root, leaves: t.leaves, records: [] }));
  const sdir = join(dir, "shards");
  if (!existsSync(sdir)) throw new Error(`no shards in ${dir}`);
  for (const f of readdirSync(sdir).sort()) {
    if (!f.endsWith(".json")) continue;
    const shard = JSON.parse(readFileSync(join(sdir, f), "utf8")) as Record<string, unknown[]>;
    for (const [addr, e] of Object.entries(shard)) {
      const t = Number(e[2]);
      const tree = trees[t];
      if (!tree) throw new Error(`${addr}: tree ${t} not in manifest`);
      const red = Array.isArray(e[4]) ? (e[4] as string[]) : [];
      tree.records.push({
        user: hexToBytes(addr),
        eth: BigInt(e[0] as string),
        usd: BigInt(e[1] as string),
        redeemers: red.map(hexToBytes),
        node: Number(e[3]),
      });
    }
  }
  return { manifest, trees };
}
