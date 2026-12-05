import { type Bytes, compare, concat, equal } from "./bytes.ts";
import { keccak256 } from "./keccak.ts";

// OpenZeppelin StandardMerkleTree layout: leaves sorted ascending by hash, placed so that
// node[2L-2-i] = sorted[i]; internal nodes hash their sorted pair.
export function hashPair(a: Bytes, b: Bytes): Bytes {
  return keccak256(compare(a, b) <= 0 ? concat(a, b) : concat(b, a));
}

export interface StandardTree {
  nodes: Bytes[];
  leafCount: number;
  root: Bytes;
}

export function buildStandardTree(leafHashes: Bytes[]): StandardTree {
  const L = leafHashes.length;
  if (L === 0) throw new Error("empty tree");
  const sorted = [...leafHashes].sort(compare);
  for (let i = 1; i < L; i++) if (equal(sorted[i]!, sorted[i - 1]!)) throw new Error("duplicate leaf");
  const nodes = new Array<Bytes>(2 * L - 1);
  for (let i = 0; i < L; i++) nodes[2 * L - 2 - i] = sorted[i]!;
  for (let i = L - 2; i >= 0; i--) nodes[i] = hashPair(nodes[2 * i + 1]!, nodes[2 * i + 2]!);
  return { nodes, leafCount: L, root: nodes[0]! };
}

export function nodeIndexOf(tree: StandardTree, leafHash: Bytes): number {
  const L = tree.leafCount;
  let lo = 0;
  let hi = L - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = compare(tree.nodes[2 * L - 2 - mid]!, leafHash);
    if (c === 0) return 2 * L - 2 - mid;
    if (c < 0) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

export function proofFor(tree: StandardTree, nodeIndex: number): Bytes[] {
  if (nodeIndex < tree.leafCount - 1 || nodeIndex > 2 * tree.leafCount - 2) throw new Error("not a leaf index");
  const proof: Bytes[] = [];
  for (let i = nodeIndex; i > 0; i = (i - 1) >> 1) proof.push(tree.nodes[i % 2 ? i + 1 : i - 1]!);
  return proof;
}

export function rootFromProof(leafHash: Bytes, proof: Bytes[]): Bytes {
  return proof.reduce((h, s) => hashPair(h, s), leafHash);
}
