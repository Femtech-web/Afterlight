// Mutation testing: emulate defects in Afterlight's own implementation and check that verifiers catch them.
// Each mutant rebuilds the package the way a buggy implementation would, keeping every downstream hash consistent
// (the manifest lists the buggy files' real SHA-256), which is the hardest case to detect. Each package is then
// checked by the clean-room Python verifier (independent/python-verifier, written from FORMAT.md only) and by our CLI.
// Usage: node --import tsx scripts/verify/mutants.ts [--only name,...] [--online]
import { execFileSync } from "node:child_process";
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  CODEC_GZIP, HEADER_BYTES, LAYOUT_SORTED_COLUMNS, SCHEMA_ADDR_U256_U256_ADDRS, type Bytes, type LeafRecord, type PackageManifest,
  bytesToHex, canonicalJson, compare, concat, decodeBody, decodeHeader, encodeBody, encodeHeader, keccak256, manifestBytes, sha256Hex,
} from "@afterlight/core";
import { INDEX_MAGIC, blastLeafOf, decodeRedeemerBody, encodeRedeemerBody, redeemersHash } from "@afterlight/blast";

const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1]!.split(",") : null;
const online = args.includes("--online");
const SRC = "build/package";
const OUT = "build/mutants";
const base = JSON.parse(readFileSync(join(SRC, "afterlight.json"), "utf8")) as PackageManifest;

type Pair = (a: Bytes, b: Bytes) => Bytes;
const sortedPair: Pair = (a, b) => keccak256(compare(a, b) <= 0 ? concat(a, b) : concat(b, a));
function rootOf(leaves: Bytes[], pair: Pair = sortedPair): `0x${string}` {
  const L = leaves.length;
  const sorted = [...leaves].sort(compare);
  const nodes = new Array<Bytes>(2 * L - 1);
  for (let i = 0; i < L; i++) nodes[2 * L - 2 - i] = sorted[i]!;
  for (let i = L - 2; i >= 0; i--) nodes[i] = pair(nodes[2 * i + 1]!, nodes[2 * i + 2]!);
  return bytesToHex(nodes[0]!);
}

const enc = (v: bigint) => { const o = new Uint8Array(32); for (let i = 31; i >= 0 && v > 0n; i--, v >>= 8n) o[i] = Number(v & 0xffn); return o; };
const singleHashLeaf = (r: LeafRecord) => keccak256(concat(new Uint8Array(12), r.account, enc(r.a), enc(r.b), redeemersHash(r.list)));

function readSegment(path: string): LeafRecord[] {
  const f = readFileSync(join(SRC, path));
  const h = decodeHeader(f);
  return decodeBody(new Uint8Array(gunzipSync(f.subarray(HEADER_BYTES))), h.leafCount, h.rawLength);
}

interface Build { leaf?: (r: LeafRecord) => Bytes; pair?: Pair; body?: Bytes; leafCount?: number; tail?: Bytes }
function segment(records: LeafRecord[], o: Build = {}): { file: Bytes; root: `0x${string}`; leaves: number } {
  const root = rootOf(records.map(o.leaf ?? blastLeafOf), o.pair);
  const body = o.body ?? encodeBody(records);
  const leafCount = o.leafCount ?? records.length;
  const head = encodeHeader({ codec: CODEC_GZIP, layout: LAYOUT_SORTED_COLUMNS, schema: SCHEMA_ADDR_U256_U256_ADDRS, leafCount, rawLength: body.length, root });
  return { file: concat(head, gzipSync(body, { level: 9 }), o.tail ?? new Uint8Array()), root, leaves: leafCount };
}

// Raw body writer for encoder bugs the real encoder cannot produce.
function rawBody(records: LeafRecord[], opts: { prefixMinus?: number; nonMinimalFirstA?: boolean }): Bytes {
  const out: number[] = [];
  let prev: Bytes | null = null;
  records.forEach((r, i) => {
    if (prev) {
      let k = 0;
      while (k < 20 && r.account[k] === prev[k]) k++;
      if (i === 1 && opts.prefixMinus && k > 0) k -= opts.prefixMinus;
      out.push(k, ...r.account.subarray(k));
    } else out.push(...r.account);
    prev = r.account;
  });
  const uv = (v: bigint) => { do { let b = Number(v & 0x7fn); v >>= 7n; if (v > 0n) b |= 0x80; out.push(b); } while (v > 0n); };
  records.forEach((r, i) => { if (i === 0 && opts.nonMinimalFirstA) { uv(r.a); out[out.length - 1]! |= 0x80; out.push(0); } else uv(r.a); });
  records.forEach((r) => uv(r.b));
  records.forEach((r) => uv(BigInt(r.list.length)));
  records.forEach((r) => r.list.forEach((x) => out.push(...x)));
  return Uint8Array.from(out);
}

interface Mutant { name: string; bug: string; expect: "offline" | "ethereum"; make(m: PackageManifest, put: (path: string, b: Bytes) => void): Bytes | void }
const set = (m: PackageManifest) => m.claimSets.find((s) => s.id === "blast-balances")!;
const T0 = "data/blast/contract-1/t00.afs";
const T1 = "data/blast/contract-1/t01.afs";
function replaceSegment(m: PackageManifest, put: (p: string, b: Bytes) => void, path: string, s: ReturnType<typeof segment>) {
  put(path, s.file);
  const e = set(m).segments.find((g) => g.path === path)!;
  Object.assign(e, { root: s.root, leaves: s.leaves, bytes: s.file.length, sha256: sha256Hex(s.file) });
}
const plain = (rs: LeafRecord[]) => rs.findIndex((r, i) => r.list.length === 0 && i > 0 && i < rs.length - 1);

const mutants: Mutant[] = [
  { name: "leaf-single-hash", bug: "leaf.ts hashes the leaf once instead of twice", expect: "offline",
    make: (m, put) => replaceSegment(m, put, T0, segment(readSegment(T0), { leaf: singleHashLeaf })) },
  { name: "pair-unsorted", bug: "merkle.ts hashes pairs in position order instead of sorted order", expect: "offline",
    make: (m, put) => replaceSegment(m, put, T0, segment(readSegment(T0), { pair: (a, b) => keccak256(concat(a, b)) })) },
  { name: "drop-record", bug: "ingest drops one record (off-by-one)", expect: "ethereum",
    make: (m, put) => { const rs = readSegment(T0); rs.splice(plain(rs), 1); replaceSegment(m, put, T0, segment(rs)); } },
  { name: "amount-plus-one-wei", bug: "amount parsing adds 1 wei to one record", expect: "ethereum",
    make: (m, put) => { const rs = readSegment(T0); rs[plain(rs)]!.a += 1n; replaceSegment(m, put, T0, segment(rs)); } },
  { name: "redeemers-reordered", bug: "redeemer lists are sorted instead of kept in Blast's order", expect: "ethereum",
    make: (m, put) => {
      const rs = readSegment(T0);
      const r = rs.find((x) => x.list.length > 1)!;
      r.list = [...r.list].reverse();
      replaceSegment(m, put, T0, segment(rs));
    } },
  { name: "partition-wrong-tree", bug: "one account is filed under the neighbouring tree", expect: "offline",
    make: (m, put) => {
      const r0 = readSegment(T0), r1 = readSegment(T1);
      const i = r1.findIndex((r) => r.list.length === 0);
      const [moved] = r1.splice(i, 1);
      r0.push(moved!);
      r0.sort((x, y) => compare(x.account, y.account));
      replaceSegment(m, put, T0, segment(r0));
      replaceSegment(m, put, T1, segment(r1));
    } },
  { name: "prefix-not-longest", bug: "the address encoder stores a shorter shared prefix than the longest", expect: "offline",
    make: (m, put) => { const rs = readSegment(T0); replaceSegment(m, put, T0, segment(rs, { body: rawBody(rs, { prefixMinus: 1 }) })); } },
  { name: "varint-non-minimal", bug: "the varint writer pads a value with an extra zero group", expect: "offline",
    make: (m, put) => { const rs = readSegment(T0); replaceSegment(m, put, T0, segment(rs, { body: rawBody(rs, { nonMinimalFirstA: true }) })); } },
  { name: "duplicate-record", bug: "a record is written twice", expect: "offline",
    make: (m, put) => {
      const rs = readSegment(T0);
      const i = plain(rs);
      const dup = [...rs.slice(0, i + 1), rs[i]!, ...rs.slice(i + 1)];
      const body = rawBody(dup, {});
      replaceSegment(m, put, T0, { ...segment(rs, { body, leafCount: dup.length }), leaves: dup.length });
    } },
  { name: "header-leafcount", bug: "the header counts one leaf too many", expect: "offline",
    make: (m, put) => { const rs = readSegment(T0); const s = segment(rs, { leafCount: rs.length + 1 }); replaceSegment(m, put, T0, { ...s, leaves: rs.length + 1 }); } },
  { name: "gzip-trailing-bytes", bug: "the segment writer appends stray bytes after the gzip stream", expect: "offline",
    make: (m, put) => replaceSegment(m, put, T0, segment(readSegment(T0), { tail: Uint8Array.of(0, 1, 2, 3) })) },
  { name: "gzip-second-member", bug: "the segment writer flushes the body as two gzip members", expect: "offline",
    make: (m, put) => {
      const rs = readSegment(T0);
      const s0 = segment(rs);
      const body = encodeBody(rs);
      const half = body.length >> 1;
      const file = concat(s0.file.subarray(0, HEADER_BYTES), gzipSync(body.subarray(0, half)), gzipSync(body.subarray(half)));
      replaceSegment(m, put, T0, { ...s0, file });
    } },
  { name: "redeemer-index-missing-pair", bug: "the redeemer index builder drops one account of one redeemer", expect: "offline",
    make: (m, put) => {
      const e = set(m).redeemerIndex![0]!;
      const f = readFileSync(join(SRC, e.path));
      const count = new DataView(f.buffer, f.byteOffset).getUint32(4);
      const map = decodeRedeemerBody(new Uint8Array(gunzipSync(f.subarray(8))), count);
      const entries = [...map.entries()].map(([k, v]) => [Uint8Array.from(Buffer.from(k.replace(/^0x/, ""), "hex")), v] as [Bytes, Bytes[]]);
      const victim = entries.find(([, v]) => v.length > 1)!;
      victim[1] = victim[1].slice(1);
      const head = new Uint8Array(8);
      head.set(INDEX_MAGIC);
      new DataView(head.buffer).setUint32(4, entries.length);
      const file = concat(head, gzipSync(encodeRedeemerBody(entries), { level: 9 }));
      put(e.path, file);
      Object.assign(e, { bytes: file.length, sha256: sha256Hex(file) });
    } },
  { name: "stale-manifest-hash", bug: "a segment is rewritten after the manifest was hashed", expect: "offline",
    make: (_m, put) => { const rs = readSegment(T0); rs[plain(rs)]!.a += 1n; put(T0, segment(rs).file); } },
  { name: "manifest-non-canonical", bug: "canonicalJson stops sorting keys", expect: "offline",
    make: (m) => new TextEncoder().encode(JSON.stringify(Object.fromEntries(Object.entries(m).reverse()))) },
];

function materialise(mt: Mutant): string {
  const dir = join(OUT, mt.name);
  rmSync(dir, { recursive: true, force: true });
  const m = JSON.parse(JSON.stringify(base)) as PackageManifest;
  const replaced = new Map<string, Bytes>();
  const manifestOverride = mt.make(m, (p, b) => replaced.set(p, b));
  const paths = [...m.files.map((f) => f.path), ...m.claimSets.flatMap((s) => [...s.segments, ...(s.redeemerIndex ?? [])].map((f) => f.path))];
  for (const p of paths) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    if (replaced.has(p)) writeFileSync(join(dir, p), replaced.get(p)!);
    else linkSync(join(SRC, p), join(dir, p));
  }
  const mb = manifestOverride ?? manifestBytes(m);
  if (!manifestOverride && canonicalJson(JSON.parse(new TextDecoder().decode(mb))) !== new TextDecoder().decode(mb)) throw new Error("harness bug: manifest not canonical");
  writeFileSync(join(dir, "afterlight.json"), mb);
  return dir;
}

function verdict(cmd: string, argv: string[]): { caught: boolean; why: string } {
  try {
    const out = execFileSync(cmd, argv, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
    const warn = out.split("\n").find((l) => /warning|NO$/i.test(l));
    return { caught: false, why: warn ? `passed (warning only: ${warn.trim().slice(0, 160)})` : "passed" };
  } catch (e) {
    const x = e as { stdout?: string; stderr?: string };
    const text = `${x.stdout ?? ""}\n${x.stderr ?? ""}`;
    const line = text.split("\n").map((l) => l.trim()).find((l) => /FAIL|fail|error|Error|does not|differs|not /.test(l) && !/^failures \(/.test(l) && !l.startsWith("RESULT")) ?? text.trim().split("\n").pop();
    return { caught: true, why: (line ?? "").slice(0, 200) };
  }
}

const results = [];
for (const mt of mutants.filter((x) => !only || only.includes(x.name))) {
  const dir = materialise(mt);
  const pyOff = verdict("python3", ["-I", "independent/python-verifier/verify.py", dir, "--offline"]);
  const pyOn = !pyOff.caught && (online || mt.expect === "ethereum") ? verdict("python3", ["-I", "independent/python-verifier/verify.py", dir]) : null;
  const ours = verdict("node", [join(SRC, "afterlight.mjs"), "verify", "--dir", dir, "--offline"]);
  const caught = pyOff.caught || !!pyOn?.caught;
  results.push({ mutant: mt.name, bug: mt.bug, independentOffline: pyOff, independentWithEthereum: pyOn, ours, independentCaught: caught });
  console.log(`${caught ? "CAUGHT " : "MISSED "} ${mt.name.padEnd(28)} independent: ${pyOff.caught ? "offline" : pyOn?.caught ? "Ethereum" : "no"} · ours: ${ours.caught ? "yes" : "no"}`);
  rmSync(dir, { recursive: true, force: true });
}
mkdirSync("docs/results/mutants", { recursive: true });
const file = `docs/results/mutants/run-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), package: SRC, results }, null, 1));
console.log(`${results.filter((r) => r.independentCaught).length}/${results.length} caught by the independent verifier → ${file}`);
