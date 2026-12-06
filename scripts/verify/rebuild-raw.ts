// Rebuild every BlastExit tree from blast.io's raw shard files with @afterlight/core, ignoring the
// stored node positions, then check the root and that every derived position equals blast.io's.
import { join } from "node:path";
import { bytesToHex, buildStandardTree, nodeIndexOf } from "@afterlight/core";
import { blastLeaf } from "@afterlight/blast";
import { ingestContract } from "@afterlight/blast/ingest";

const raw = process.argv[2] ?? "archive/raw/blast-2026-12-05";
let roots = 0, total = 0, leaves = 0, positionMismatch = 0;
for (const c of ["contract-1", "contract-2"]) {
  const t0 = Date.now();
  const { trees } = ingestContract(join(raw, c));
  for (const [i, t] of trees.entries()) {
    total++;
    if (t.records.length !== t.leaves) throw new Error(`${c} tree ${i}: ${t.records.length} records, manifest says ${t.leaves}`);
    const hashes = t.records.map(blastLeaf);
    const tree = buildStandardTree(hashes);
    const ok = bytesToHex(tree.root) === t.root.toLowerCase();
    roots += ok ? 1 : 0;
    t.records.forEach((r, j) => { if (nodeIndexOf(tree, hashes[j]!) !== r.node) positionMismatch++; });
    leaves += t.records.length;
    if (!ok) console.log(`${c} tree ${i}: ROOT MISMATCH`);
  }
  console.log(`${c}: ${trees.length} trees in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
console.log(JSON.stringify({ roots_ok: roots, trees: total, leaves, positionMismatch }));
if (roots !== total || positionMismatch) process.exit(1);
