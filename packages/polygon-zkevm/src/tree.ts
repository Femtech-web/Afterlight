// Agglayer local exit tree (depth 32, keccak, append-only). Leaves before `base` are known only through the
// bridge's frontier (`_branch`), which is all that proofs for later leaves need.
import { bytesToHex, concat, hexToBytes, keccak256 } from "@afterlight/core";
import type { Hex } from "viem";

export const DEPTH = 32;
const Z: Uint8Array[] = [new Uint8Array(32)];
for (let i = 0; i < DEPTH; i++) Z.push(keccak256(concat(Z[i]!, Z[i]!)));
export const zeroHash = (h: number): Uint8Array => Z[h]!;
const pair = (a: Uint8Array, b: Uint8Array) => keccak256(concat(a, b));

// getRoot() of the bridge contract, from its frontier and deposit count.
export function frontierRoot(branch: Uint8Array[], count: number): Uint8Array {
  let node: Uint8Array = Z[0]!;
  for (let h = 0; h < DEPTH; h++) node = (Math.floor(count / 2 ** h) & 1) ? pair(branch[h]!, node) : pair(node, Z[h]!);
  return node;
}

// The contract's _addLeaf: returns the frontier after appending `leaves`.
export function appendToFrontier(branch: Uint8Array[], count: number, leaves: Uint8Array[]): { branch: Uint8Array[]; count: number } {
  const b = branch.slice();
  let n = count;
  for (const leaf of leaves) {
    let node = leaf;
    let size = ++n;
    for (let h = 0; h < DEPTH; h++) {
      if (size & 1) { b[h] = node; break; }
      node = pair(b[h]!, node);
      size = Math.floor(size / 2);
    }
  }
  return { branch: b, count: n };
}

export class ExitTree {
  readonly base: number;
  readonly size: number;
  private readonly branch: Uint8Array[];
  private readonly levels: { start: number; end: number; nodes: Uint8Array }[] = [];

  constructor(branch: Uint8Array[], base: number, leaves: Uint8Array[]) {
    if (branch.length !== DEPTH) throw new Error("frontier must have 32 entries");
    this.branch = branch;
    this.base = base;
    this.size = base + leaves.length;
    const l0 = new Uint8Array(leaves.length * 32);
    leaves.forEach((l, i) => l0.set(l, i * 32));
    this.levels.push({ start: base, end: this.size, nodes: l0 });
    for (let h = 0; h < DEPTH; h++) {
      const start = Math.floor(base / 2 ** (h + 1));
      const end = Math.ceil(this.size / 2 ** (h + 1));
      const nodes = new Uint8Array(Math.max(end - start, 0) * 32);
      for (let j = start; j < end; j++) nodes.set(pair(this.child(h, 2 * j), this.child(h, 2 * j + 1)), (j - start) * 32);
      this.levels.push({ start, end, nodes });
    }
  }

  private child(h: number, j: number): Uint8Array {
    const lv = this.levels[h]!;
    if (j < lv.start) {
      if (j !== lv.start - 1 || !(Math.floor(this.base / 2 ** h) & 1)) throw new Error(`node ${h}/${j} lies inside the frontier prefix`);
      return this.branch[h]!;
    }
    if (j >= lv.end) return Z[h]!;
    return lv.nodes.subarray((j - lv.start) * 32, (j - lv.start + 1) * 32);
  }

  // Any node the tree can determine: appended region, frontier subtrees and empty subtrees.
  node(h: number, j: number): Uint8Array | undefined {
    try { return this.child(h, j); } catch { return undefined; }
  }

  root(): Uint8Array { return this.child(DEPTH, 0); }

  proof(index: number): Hex[] {
    if (index < this.base || index >= this.size) throw new Error(`leaf ${index} is not in the appended range`);
    const out: Hex[] = [];
    for (let h = 0; h < DEPTH; h++) out.push(bytesToHex(this.child(h, Math.floor(index / 2 ** h) ^ 1)));
    return out;
  }
}

// Every node a single proof reveals: the path it lets anyone recompute and the siblings it carries. Proofs inside
// past L1 claims are checkpoints that pin pieces of the tree without the leaf list.
export function proofNodes(leaf: Uint8Array, proof: Hex[], index: number): Map<string, Hex> {
  const out = new Map<string, Hex>();
  let node = leaf;
  for (let h = 0; h < DEPTH; h++) {
    const j = Math.floor(index / 2 ** h);
    out.set(`${h}/${j}`, bytesToHex(node));
    const sib = hexToBytes(proof[h]!);
    out.set(`${h}/${j ^ 1}`, bytesToHex(sib));
    node = j & 1 ? pair(sib, node) : pair(node, sib);
  }
  out.set(`${DEPTH}/0`, bytesToHex(node));
  return out;
}

// Compares every checkpoint the tree can determine; returns the mismatches (empty = consistent).
export function checkAgainst(tree: ExitTree, checkpoints: Map<string, Hex>): { checked: number; mismatches: string[] } {
  let checked = 0;
  const mismatches: string[] = [];
  for (const [k, v] of checkpoints) {
    const [h, j] = k.split("/").map(Number) as [number, number];
    const n = tree.node(h, j);
    if (!n) continue;
    checked++;
    if (bytesToHex(n) !== v.toLowerCase()) mismatches.push(k);
  }
  return { checked, mismatches };
}
