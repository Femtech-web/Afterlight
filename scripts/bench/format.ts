// Measure archive encodings on the full Blast dataset. Every variant must decode back to the same records.
import { join } from "node:path";
import { gzipSync, gunzipSync, brotliCompressSync, constants as Z, zstdCompressSync } from "node:zlib";
import { decompress as fzstd } from "fzstd";
import { Writer, Reader, compare, equal } from "@afterlight/core";
import type { BlastRecord } from "@afterlight/blast";
import { ingestContract } from "@afterlight/blast/ingest";

type Rec = BlastRecord & { node: number };
const raw = process.argv[2] ?? "archive/raw/blast-2026-12-05";
const trees: Rec[][] = [];
for (const c of ["contract-1", "contract-2"]) for (const t of ingestContract(join(raw, c)).trees) trees.push(t.records);

const codecs = {
  gzip9: (b: Uint8Array) => gzipSync(b, { level: 9 }),
  brotli11: (b: Uint8Array) => brotliCompressSync(b, { params: { [Z.BROTLI_PARAM_QUALITY]: 11, [Z.BROTLI_PARAM_LGWIN]: 24, [Z.BROTLI_PARAM_SIZE_HINT]: b.length } }),
  zstd19: (b: Uint8Array) => zstdCompressSync(b, { params: { [Z.ZSTD_c_compressionLevel]: 19 } }),
};

function rowsTreeOrder(rs: Rec[]): Uint8Array {
  const w = new Writer();
  for (const r of [...rs].sort((a, b) => a.node - b.node)) {
    w.bytes(r.user); w.uvarint(r.eth); w.uvarint(r.usd); w.u8(r.redeemers.length);
    r.redeemers.forEach((x) => w.bytes(x));
  }
  return w.finish();
}

function columns(rs: Rec[], opts: { sorted: boolean; prefixDelta: boolean; dict: boolean }): Uint8Array {
  const order = opts.sorted ? [...rs].sort((a, b) => compare(a.user, b.user)) : [...rs].sort((a, b) => a.node - b.node);
  const w = new Writer();
  let prev: Uint8Array | null = null;
  for (const r of order) {
    if (opts.prefixDelta && prev) {
      let k = 0;
      while (k < 20 && r.user[k] === prev[k]) k++;
      w.u8(k); w.bytes(r.user.subarray(k));
    } else w.bytes(r.user);
    prev = r.user;
  }
  for (const r of order) w.uvarint(r.eth);
  for (const r of order) w.uvarint(r.usd);
  for (const r of order) w.uvarint(BigInt(r.redeemers.length));
  if (opts.dict) {
    const dict: Uint8Array[] = [];
    const idx = new Map<string, number>();
    const refs: number[] = [];
    for (const r of order) for (const x of r.redeemers) {
      const k = Buffer.from(x).toString("hex");
      if (!idx.has(k)) { idx.set(k, dict.length); dict.push(x); }
      refs.push(idx.get(k)!);
    }
    w.uvarint(BigInt(dict.length)); dict.forEach((x) => w.bytes(x)); refs.forEach((i) => w.uvarint(BigInt(i)));
  } else for (const r of order) r.redeemers.forEach((x) => w.bytes(x));
  return w.finish();
}

function decodeColumns(b: Uint8Array, L: number, prefixDelta: boolean, dict: boolean): BlastRecord[] {
  const rd = new Reader(b);
  const users: Uint8Array[] = [];
  let prev: Uint8Array | null = null;
  for (let i = 0; i < L; i++) {
    let u: Uint8Array;
    if (prefixDelta && prev) { const k = rd.u8(); u = new Uint8Array(20); u.set(prev.subarray(0, k)); u.set(rd.bytes(20 - k), k); }
    else u = rd.bytes(20).slice();
    users.push(u); prev = u;
  }
  const eth = users.map(() => rd.uvarint());
  const usd = users.map(() => rd.uvarint());
  const cnt = users.map(() => Number(rd.uvarint()));
  let red: Uint8Array[][];
  if (dict) {
    const n = Number(rd.uvarint()); const d = Array.from({ length: n }, () => rd.bytes(20).slice());
    red = cnt.map((c) => Array.from({ length: c }, () => d[Number(rd.uvarint())]!));
  } else red = cnt.map((c) => Array.from({ length: c }, () => rd.bytes(20).slice()));
  if (rd.remaining) throw new Error("trailing bytes");
  return users.map((u, i) => ({ user: u, eth: eth[i]!, usd: usd[i]!, redeemers: red[i]! }));
}

function sameSet(a: BlastRecord[], b: Rec[]): boolean {
  const k = (r: BlastRecord) => Buffer.from(r.user).toString("hex");
  const m = new Map(b.map((r) => [k(r), r]));
  return a.length === b.length && a.every((r) => {
    const o = m.get(k(r));
    return !!o && o.eth === r.eth && o.usd === r.usd && o.redeemers.length === r.redeemers.length && o.redeemers.every((x, i) => equal(x, r.redeemers[i]!));
  });
}

const variants: [string, (rs: Rec[]) => Uint8Array, ((b: Uint8Array, L: number) => BlastRecord[]) | null][] = [
  ["v0 rows, tree order", rowsTreeOrder, null],
  ["columns, tree order", (rs) => columns(rs, { sorted: false, prefixDelta: false, dict: false }), (b, L) => decodeColumns(b, L, false, false)],
  ["columns, address-sorted", (rs) => columns(rs, { sorted: true, prefixDelta: false, dict: false }), (b, L) => decodeColumns(b, L, false, false)],
  ["columns, sorted + prefix delta", (rs) => columns(rs, { sorted: true, prefixDelta: true, dict: false }), (b, L) => decodeColumns(b, L, true, false)],
  ["columns, sorted + prefix delta + redeemer dict", (rs) => columns(rs, { sorted: true, prefixDelta: true, dict: true }), (b, L) => decodeColumns(b, L, true, true)],
];

const out: Record<string, Record<string, number>> = {};
for (const [name, enc, dec] of variants) {
  const row: Record<string, number> = { raw: 0, gzip9: 0, brotli11: 0, zstd19: 0, maxFileZstd: 0 };
  let decodeOk = true;
  const t0 = Date.now();
  for (const rs of trees) {
    const b = enc(rs);
    row.raw! += b.length;
    for (const [cn, f] of Object.entries(codecs)) {
      const c = f(b);
      row[cn]! += c.length;
      if (cn === "zstd19") {
        row.maxFileZstd = Math.max(row.maxFileZstd!, c.length);
        if (dec && trees.indexOf(rs) % 16 === 0) decodeOk &&= sameSet(dec(fzstd(c), rs.length), rs);
      }
      if (cn === "gzip9" && dec && trees.indexOf(rs) % 16 === 0) decodeOk &&= sameSet(dec(gunzipSync(c), rs.length), rs);
    }
  }
  row.encodeSeconds = (Date.now() - t0) / 1000;
  out[name] = row;
  console.log(name, JSON.stringify(row), dec ? `roundtrip ${decodeOk ? "ok" : "FAILED"}` : "");
}
console.log(JSON.stringify(out));
