// Build the Blast recovery package from blast.io's raw files: segments, redeemer index, manifest.
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  CODEC_GZIP, LAYOUT_SORTED_COLUMNS, SCHEMA_ADDR_U256_U256_ADDRS, bytesToHex, buildStandardTree, concat,
  encodeBody, encodeHeader, sha256Hex, type ClaimSet, type LeafRecord,
} from "@afterlight/core";
import { BLAST_EXIT, INDEX_MAGIC, blastLeafOf, encodeRedeemerBody } from "@afterlight/blast";
import { ingestContract } from "@afterlight/blast/ingest";

const raw = process.argv[2] ?? "archive/raw/blast-2026-12-05";
const out = process.argv[3] ?? "build/package";
const LEAF = "keccak256(keccak256(abi.encode(address user, uint256 ethAmount, uint256 usdAmount, bytes32 keccak256(abi.encodePacked(address[] redeemers)))))";

const claimSets: ClaimSet[] = [];
for (const [key, label] of [["balances", "Blast balances (ETH, WETH, USDB)"], ["withdrawals", "Unfinished Blast withdrawals"]] as const) {
  const c = BLAST_EXIT[key];
  const { trees } = ingestContract(join(raw, c.id));
  const dir = join(out, "data", "blast", c.id);
  mkdirSync(dir, { recursive: true });
  const set: ClaimSet = {
    id: `blast-${key}`, label, chainId: 1, contract: c.address, implementation: c.implementation, adapter: "blast-exit-v1",
    leaf: LEAF, tree: "openzeppelin-standard", partition: { by: "address-prefix-bits", bits: c.prefixBits },
    assets: [{ symbol: "ETH", field: "a", decimals: 18 }, { symbol: "DAI", field: "b", decimals: 18, token: "0x6B175474E89094C44Da98b954EedeAC495271d0F" }],
    segments: [],
  };
  const redeemerMap = new Map<string, [Uint8Array, Uint8Array[]]>();
  trees.forEach((t, ti) => {
    const records: LeafRecord[] = t.records.map((r) => ({ account: r.user, a: r.eth, b: r.usd, list: r.redeemers }));
    const root = bytesToHex(buildStandardTree(records.map(blastLeafOf)).root);
    if (root !== t.root.toLowerCase()) throw new Error(`${c.id} tree ${ti}: rebuilt root ${root} != ${t.root}`);
    const body = encodeBody(records);
    const file = concat(encodeHeader({ codec: CODEC_GZIP, layout: LAYOUT_SORTED_COLUMNS, schema: SCHEMA_ADDR_U256_U256_ADDRS, leafCount: records.length, rawLength: body.length, root }), gzipSync(body, { level: 9 }));
    const path = `data/blast/${c.id}/t${String(ti).padStart(2, "0")}.afs`;
    writeFileSync(join(out, path), file);
    set.segments.push({ path, tree: ti, root, leaves: records.length, bytes: file.length, sha256: sha256Hex(file) });
    for (const r of records) for (const x of r.list) {
      const k = Buffer.from(x).toString("hex");
      if (!redeemerMap.has(k)) redeemerMap.set(k, [x, []]);
      redeemerMap.get(k)![1].push(r.account);
    }
  });
  if (redeemerMap.size) {
    set.redeemerIndex = [];
    for (let nib = 0; nib < 16; nib++) {
      const entries = [...redeemerMap.values()].filter(([r]) => r[0]! >> 4 === nib);
      const body = encodeRedeemerBody(entries);
      const head = new Uint8Array(8);
      head.set(INDEX_MAGIC);
      new DataView(head.buffer).setUint32(4, entries.length);
      const file = concat(head, gzipSync(body, { level: 9 }));
      const path = `data/blast/${c.id}/redeemers-${nib.toString(16)}.afi`;
      writeFileSync(join(out, path), file);
      set.redeemerIndex.push({ path, bytes: file.length, sha256: sha256Hex(file) });
    }
  }
  claimSets.push(set);
  console.log(`${c.id}: ${set.segments.length} segments, ${set.segments.reduce((n, s) => n + s.bytes, 0)} bytes, redeemer index ${set.redeemerIndex?.reduce((n, s) => n + s.bytes, 0) ?? 0} bytes`);
}
writeFileSync(process.env.CLAIMSETS ?? "build/claimsets.json", JSON.stringify(claimSets, null, 1));
const sums = readFileSync(join(raw, "SHA256SUMS"));
console.log(JSON.stringify({ rawChecksumsSha256: sha256Hex(sums), totalBytes: claimSets.flatMap((s) => [...s.segments, ...(s.redeemerIndex ?? [])]).reduce((n, f) => n + f.bytes, 0) }));
