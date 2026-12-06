// Compare every node blast.io precomputed (trees/<t>/<k>.bin) with our rebuilt trees, byte for byte.
// Chunk k holds the top of the tree (levels 0..d), then the subtree under node 2^d-1+k, level by level.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { buildStandardTree, equal } from "@afterlight/core";
import { blastLeaf } from "@afterlight/blast";
import { ingestContract } from "@afterlight/blast/ingest";

const raw = process.argv[2] ?? "archive/raw/blast-2026-12-05";
let files = 0, nodesChecked = 0, mismatched = 0, missing = 0;
for (const c of ["contract-1", "contract-2"]) {
  const { manifest, trees } = ingestContract(join(raw, c));
  const d = manifest.chunkDepth;
  trees.forEach((t, ti) => {
    const tree = buildStandardTree(t.records.map(blastLeaf));
    const total = tree.nodes.length;
    for (let k = 0; k < 2 ** d; k++) {
      const p = join(raw, c, "trees", String(ti), `${k}.bin`);
      if (!existsSync(p)) { missing++; continue; }
      const buf = readFileSync(p);
      const expected: number[] = [];
      for (let n = 0; n < Math.min(2 ** (d + 1) - 1, total); n++) expected.push(n);
      const top = 2 ** d - 1 + k;
      for (let l = 1; ; l++) {
        const first = (top + 1) * 2 ** l - 1;
        if (first >= total) break;
        for (let n = first; n < Math.min(total, first + 2 ** l); n++) expected.push(n);
      }
      files++;
      if (buf.length !== expected.length * 32) { mismatched++; console.log(`${c} ${ti}/${k}: length ${buf.length} != ${expected.length * 32}`); continue; }
      expected.forEach((n, s) => {
        nodesChecked++;
        if (!equal(buf.subarray(s * 32, s * 32 + 32), tree.nodes[n]!)) mismatched++;
      });
    }
  });
}
console.log(JSON.stringify({ chunkFiles: files, missing, nodesChecked, mismatched }));
if (mismatched || missing) process.exit(1);
