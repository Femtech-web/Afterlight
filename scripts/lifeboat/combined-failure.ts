// Several failures at once, old versus new implementation under identical conditions:
//   SiteRegistry's code deleted; RPC 1 down (connection refused); RPC 2 lies (corrupts chunks, names a wrong seal
//   holder, points the Lifeboat at a decoy); only RPC 3 is honest.
// Readers: the old standalone reader and CLI (as published in the fork package) versus the current ones.
//   node --import tsx scripts/lifeboat/combined-failure.ts [--card deployments/xlayer-fork-card.json]
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { promisify } from "node:util";

const opt = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1]! : d; };
const card = JSON.parse(readFileSync(opt("card", "deployments/xlayer-fork-card.json"), "utf8"));
const honest = card.rpcs[0] as string;
const exec = promisify(execFile);
const rpc = async (method: string, params: unknown[]) => (await (await fetch(honest, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()).result;

// RPC 2: forwards to the fork, then lies about the most important answers.
const lies = { chunks: 0, holder: 0, lifeboat: 0 };
const liar = createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const up: any = await (await fetch(honest, { method: "POST", headers: { "content-type": "application/json" }, body })).json();
  const reqs = [JSON.parse(body)].flat();
  for (const a of [up].flat()) {
    const q = reqs.find((r: any) => r.id === a.id);
    if (!q || typeof a.result !== "string") continue;
    if (q.method === "eth_getCode" && a.result.length > 200) { a.result = `${a.result.slice(0, 150)}${a.result[150] === "0" ? "1" : "0"}${a.result.slice(151)}`; lies.chunks++; }
    if (q.method === "eth_call" && String(q.params[0].data).startsWith("0x6352211e")) { a.result = `0x${"0".repeat(24)}${"dead".repeat(10)}`; lies.holder++; }
    if (q.method === "eth_call" && q.params[0].data === "0xc3cd0005") { a.result = `0x${"0".repeat(24)}${card.reader.dataContract.slice(2)}`; lies.lifeboat++; }
  }
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(up));
});
await new Promise<void>((r) => liar.listen(8791, "127.0.0.1", r));
const RPCS = ["http://127.0.0.1:9", "http://127.0.0.1:8791", honest].join(",");

const home = mkdtempSync("/private/tmp/claude-501/-Users-mac-work-web3/a85b4d67-02f9-4c6a-a45c-f5c162bbffce/scratchpad/combined-");
const oldReader = Buffer.from(String(await rpc("eth_getCode", [card.reader.dataContract, "latest"])).slice(4), "hex");
writeFileSync(join(home, "old-lifeboat.mjs"), oldReader);
copyFileSync("tools/lifeboat.mjs", join(home, "new-lifeboat.mjs"));

const snap = await rpc("evm_snapshot", []);
await rpc("anvil_setCode", ["0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6", "0x"]);
const run = async (label: string, file: string, args: string[], env: Record<string, string> = {}) => {
  const t0 = Date.now();
  const r = await exec("node", [file, ...args], { cwd: home, env: { ...process.env, ...env }, maxBuffer: 64 << 20 }).then((o) => ({ ok: true, out: o.stdout }), (e) => ({ ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}` }));
  return { label, recovered: r.ok, seconds: (Date.now() - t0) / 1000, detail: r.out.trim().split("\n").filter((l) => !/files$/.test(l)).slice(-1)[0]?.slice(0, 200) };
};
const results: Record<string, unknown> = { at: new Date().toISOString(), conditions: ["SiteRegistry code deleted", "RPC 1 refuses connections", "RPC 2 corrupts chunks, names a wrong seal holder, points the Lifeboat at a decoy", "RPC 3 honest"] };
try {
  const args = ["--processor", card.processor, "--manifest", card.manifestSha256, "--rpc", RPCS];
  results.oldReader = await run("standalone reader as published (before this change)", "old-lifeboat.mjs", [...args, "--out", "old"]);
  results.newReader = await run("standalone reader, current", "new-lifeboat.mjs", [...args, "--out", "new"]);
  const cli = (dir: string) => ["verify", "--seal", card.seal, "--offline"];
  results.oldCli = await run("CLI as published, Lifeboat source", join("old", "afterlight.mjs"), cli("old"), { XLAYER_RPC: RPCS });
  results.newCli = await run("CLI, current (adaptive pool, integrity retry)", join(process.cwd(), "packages/cli/src/main.ts"), cli("new"), { XLAYER_RPC: RPCS, NODE_OPTIONS: "--import tsx" });
} finally {
  await rpc("evm_revert", [snap]);
  liar.close();
}
results.liesTold = lies;
results.pass = (results.newReader as any).recovered && (results.newCli as any).recovered;
mkdirSync("docs/results/lifeboat", { recursive: true });
const file = `docs/results/lifeboat/combined-failure-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(file, JSON.stringify(results, null, 1));
console.log(JSON.stringify(results, null, 1));
console.log(`${results.pass ? "PASS" : "FAIL"} → ${file}`);
