// The Rust/WebAssembly Merkle core (crates/merkle-wasm): OpenZeppelin StandardMerkleTree over leaves whose encoding is
// four 32-byte words, double-Keccak'd. About 13× faster than the JavaScript tree on Blast's trees. Callers never trust
// it alone: roots are compared with known roots and proofs are re-checked in JavaScript (see @afterlight/blast tree).
import { bytesToHex } from "./bytes.ts";
import { MERKLE_WASM_BASE64 } from "./merkle-wasm-bytes.ts";

interface Exports { memory: WebAssembly.Memory; alloc(n: number): number; dealloc(p: number, n: number): void; blast_tree(enc: number, n: number, target: number, out: number): number }
let loaded: Promise<Exports | null> | null = null;

function load(): Promise<Exports | null> {
  return (loaded ??= (async () => {
    try {
      if (typeof WebAssembly === "undefined") return null;
      const bin = atob(MERKLE_WASM_BASE64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return (await WebAssembly.instantiate(bytes)).instance.exports as unknown as Exports;
    } catch {
      return null;
    }
  })());
}

/** Root and, for `target`, its proof; null if WebAssembly is unavailable (callers then use JavaScript). */
export async function standardTree4Words(encoded: Uint8Array, n: number, target = -1): Promise<{ root: `0x${string}`; proof: `0x${string}`[] } | null> {
  const w = await load();
  if (!w || encoded.length !== n * 128 || n < 1) return null;
  const out = w.alloc(32 + 32 * 64), p = w.alloc(encoded.length);
  try {
    new Uint8Array(w.memory.buffer, p, encoded.length).set(encoded);
    // WebAssembly returns a signed i32: the module's u32::MAX ("duplicate leaf") arrives as -1.
    const d = w.blast_tree(p, n, target < 0 ? 0xffffffff : target, out) >>> 0;
    if (d === 0xffffffff || d > 64) throw new Error("duplicate leaf");
    const o = new Uint8Array(w.memory.buffer, out, 32 + 32 * d).slice();
    return { root: bytesToHex(o.subarray(0, 32)), proof: Array.from({ length: d }, (_, k) => bytesToHex(o.subarray(32 + 32 * k, 64 + 32 * k))) };
  } finally {
    w.dealloc(p, encoded.length);
    w.dealloc(out, 32 + 32 * 64);
  }
}
