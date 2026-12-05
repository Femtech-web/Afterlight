// Independent check: rebuild every tree with OpenZeppelin's StandardMerkleTree and viem's ABI encoding,
// reading blast.io's raw JSON directly (no @afterlight code).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { encodePacked, keccak256 } from "viem";

const raw = process.argv[2] ?? "archive/raw/blast-2026-12-05";
let ok = 0, n = 0;
for (const c of ["contract-1", "contract-2"]) {
  const dir = join(raw, c);
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  const values: [string, string, string, string][][] = manifest.trees.map(() => []);
  for (const f of readdirSync(join(dir, "shards"))) {
    const shard = JSON.parse(readFileSync(join(dir, "shards", f), "utf8"));
    for (const [addr, e] of Object.entries<any[]>(shard)) {
      const red: `0x${string}`[] = Array.isArray(e[4]) ? e[4] : [];
      values[Number(e[2])]!.push([addr, String(e[0]), String(e[1]), keccak256(encodePacked(["address[]"], [red]))]);
    }
  }
  manifest.trees.forEach((t: { root: string }, i: number) => {
    const tree = StandardMerkleTree.of(values[i]!, ["address", "uint256", "uint256", "bytes32"]);
    n++;
    if (tree.root.toLowerCase() === t.root.toLowerCase()) ok++;
    else console.log(`${c} tree ${i}: MISMATCH ${tree.root}`);
  });
}
console.log(JSON.stringify({ implementation: "@openzeppelin/merkle-tree 1.0.8 + viem 2.58.3", roots_ok: ok, trees: n }));
if (ok !== n) process.exit(1);
