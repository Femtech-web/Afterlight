// OpenZeppelin StandardMerkleTree over Blast leaves, in one call: leaf = keccak(keccak(abi.encode(...))) for each
// 128-byte encoded record, leaves sorted, node[2L-2-i] = sorted[i], parents hash their sorted pair. Writes the root
// and, if a target is given, its proof. Plain exports (no bindings) so any WebAssembly host can call it.
#![no_std]
extern crate alloc;
use alloc::vec::Vec;
use tiny_keccak::{Hasher, Keccak};

#[global_allocator]
static ALLOC: dlmalloc::GlobalDlmalloc = dlmalloc::GlobalDlmalloc;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { core::arch::wasm32::unreachable() }

fn keccak(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Keccak::v256();
    for p in parts { h.update(p); }
    let mut out = [0u8; 32];
    h.finalize(&mut out);
    out
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let p = v.as_mut_ptr();
    core::mem::forget(v);
    p
}

#[no_mangle]
pub unsafe extern "C" fn dealloc(p: *mut u8, len: usize) { drop(Vec::from_raw_parts(p, 0, len)); }

/// enc: n × 128 bytes. target: record index, or usize::MAX for root only. out: 32 + 32 × 64 bytes.
/// Returns the proof length, or u32::MAX if two leaves are equal.
#[no_mangle]
pub unsafe extern "C" fn blast_tree(enc: *const u8, n: usize, target: usize, out: *mut u8) -> u32 {
    let enc = core::slice::from_raw_parts(enc, n * 128);
    let mut leaves: Vec<[u8; 32]> = (0..n).map(|i| keccak(&[&keccak(&[&enc[i * 128..(i + 1) * 128]])])).collect();
    let tleaf = if target < n { Some(leaves[target]) } else { None };
    leaves.sort_unstable();
    if leaves.windows(2).any(|w| w[0] == w[1]) { return u32::MAX; }
    let l = n;
    let mut nodes: Vec<[u8; 32]> = alloc::vec![[0u8; 32]; 2 * l - 1];
    for i in 0..l { nodes[2 * l - 2 - i] = leaves[i]; }
    for i in (0..l.saturating_sub(1)).rev() {
        let (a, b) = (nodes[2 * i + 1], nodes[2 * i + 2]);
        nodes[i] = if a <= b { keccak(&[&a, &b]) } else { keccak(&[&b, &a]) };
    }
    let out = core::slice::from_raw_parts_mut(out, 32 + 32 * 64);
    out[..32].copy_from_slice(&nodes[0]);
    let mut d = 0usize;
    if let Some(t) = tleaf {
        let mut idx = 2 * l - 2 - leaves.binary_search(&t).unwrap();
        while idx > 0 {
            let sib = if idx % 2 == 1 { idx + 1 } else { idx - 1 };
            out[32 + 32 * d..64 + 32 * d].copy_from_slice(&nodes[sib]);
            d += 1;
            idx = (idx - 1) / 2;
        }
    }
    d as u32
}
