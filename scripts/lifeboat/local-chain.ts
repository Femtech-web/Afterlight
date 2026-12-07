// A local chain that serves exactly what the Lifeboat path reads, so fault-injection runs need no upstream provider:
// every chunk contract of the mainnet Lifeboat (computed from a verified copy of the package and checked against the
// index), the index head and parts, the seal (from a fork where it was deployed) and the processor's ownerOf path
// (accounts and storage captured on the fork with prestateTracer).
//   anvil --port 8549 --chain-id 196 &
//   node --import tsx scripts/lifeboat/local-chain.ts --fork http://127.0.0.1:8548 --local http://127.0.0.1:8549 \
//     --card deployments/xlayer-mainnet-fork-card.json --package <verified copy of the sealed package>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bytesToHex, concat, sha256Hex } from "@afterlight/core";
import { createRpcPool, openLifeboat, readDataContracts, recoverFile } from "@afterlight/engine";

const opt = (n: string) => { const i = process.argv.indexOf(`--${n}`); if (i < 0) throw new Error(`--${n} is required`); return process.argv[i + 1]!; };
const fork = opt("fork"), local = opt("local"), pkg = opt("package");
const card = JSON.parse(readFileSync(opt("card"), "utf8"));
const rpc = async (url: string, method: string, params: unknown[]) => {
  const j = await (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
};
const data = (b: Uint8Array) => bytesToHex(concat(Uint8Array.of(0), b));

const fp = createRpcPool([fork]);
const [head] = await readDataContracts(fp, [card.lifeboat]);
const parts = Array.from({ length: head![4]! }, (_, i) => bytesToHex(head!.subarray(5 + 20 * i, 25 + 20 * i)));
const partBytes = await readDataContracts(fp, parts);
const entries = await openLifeboat(fp, card.lifeboat, card.lifeboatSha256);
const codes = new Map<string, string>([[card.lifeboat.toLowerCase(), data(head!)], ...parts.map((p, i) => [p.toLowerCase(), data(partBytes[i]!)] as [string, string])]);
for (const e of entries) {
  const b = new Uint8Array(readFileSync(join(pkg, e.path)));
  if (b.length !== e.size || sha256Hex(b) !== e.sha256.toLowerCase()) throw new Error(`${e.path} in ${pkg} is not the file the Lifeboat lists`);
  e.chunks.forEach((c, i) => codes.set(c.toLowerCase(), data(b.subarray(i * 24_000, (i + 1) * 24_000))));
}
codes.set(card.seal.toLowerCase(), await rpc(fork, "eth_getCode", [card.seal, "latest"]));

const ownerOf = `0x6352211e${BigInt(card.circuitId).toString(16).padStart(64, "0")}`;
const pre = await rpc(fork, "debug_traceCall", [{ to: card.processor, data: ownerOf }, "latest", { tracer: "prestateTracer" }]) as Record<string, { code?: string; storage?: Record<string, string>; balance?: string; nonce?: number }>;
for (const [a, s] of Object.entries(pre)) {
  if (s.code && s.code !== "0x") codes.set(a.toLowerCase(), s.code);
  for (const [k, v] of Object.entries(s.storage ?? {})) await rpc(local, "anvil_setStorageAt", [a, k, v]);
}
for (const [a, c] of codes) await rpc(local, "anvil_setCode", [a, c]);

const lp = createRpcPool([local]);
const holder = `0x${String(await rpc(local, "eth_call", [{ to: card.processor, data: ownerOf }, "latest"])).slice(26)}`;
if (holder !== card.seal.toLowerCase()) throw new Error(`local ownerOf is ${holder}, not the seal`);
const back = await openLifeboat(lp, card.lifeboat, card.lifeboatSha256);
const manifest = await recoverFile(lp, back.find((e) => e.path === "afterlight.json")!);
if (sha256Hex(manifest) !== card.manifestSha256.toLowerCase()) throw new Error("local Lifeboat does not give the card's manifest");
const out = opt("card").replace(/\.json$/, "-local.json");
writeFileSync(out, JSON.stringify({ ...card, rpcs: [local] }, null, 1));
console.log(JSON.stringify({ contracts: codes.size, storageAccounts: Object.keys(pre).length, holder, manifest: card.manifestSha256, card: out }));
