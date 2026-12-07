// Lifeboat demo on an X Layer fork where Afterlight is published and sealed (scripts/deploy/xlayer.ts ... --fork).
// Uses only the CLI shipped inside the package. Each scenario breaks something, then shows what still works:
//   normal          site store and Lifeboat both verify 65/65 and accept on Ethereum; a real claim simulates
//   store-upgraded  SiteRegistry points at different code: the store path refuses, the Lifeboat recovers everything
//   store-gone      SiteRegistry has no code at all: the Lifeboat recovers everything
//   rewritten       the container itself (as after a container-logic upgrade) rewrites index.html: the store path
//                   serves the new bytes and verification flags them; the Lifeboat still returns the original
//   tampering RPC   a lying X Layer RPC: missing chunk, non-STOP code, corrupted chunk, swapped chunk, altered index,
//                   impostor seal; each must be refused
//   decoy seal      a genuine AfterlightSeal deployed by someone else, same container and circuit, other pins: refused
// Usage: node --import tsx scripts/lifeboat/fork-demo.ts [--package build/fork-package] [--account 0x…]
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (n: string, d: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1]! : d; };
const pkg = opt("package", "build/fork-package");
const fork = opt("rpc", "http://127.0.0.1:8548");
const account = opt("account", "0x007fee34d1095c8b6be44a9030bf6305ea366848");
const state = JSON.parse(readFileSync("deployments/xlayer-fork.json", "utf8"));
const REGISTRY = "0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6";
const IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const cli = join(pkg, "afterlight.mjs");

async function rpc(method: string, params: unknown[], url = fork): Promise<any> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j: any = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}

// Asynchronous on purpose: the tampering RPC below runs in this process and must keep answering while the CLI runs.
async function run(cmd: string[], xlayer: string): Promise<{ ok: boolean; out: string; seconds: number }> {
  const t0 = Date.now();
  try {
    const { stdout: out } = await promisify(execFile)("node", [cli, ...cmd, "--show-hosts"], { env: { ...process.env, XLAYER_RPC: xlayer }, encoding: "utf8", maxBuffer: 64 << 20 });
    return { ok: true, out, seconds: (Date.now() - t0) / 1000 };
  } catch (e) {
    const x = e as { stdout?: string; stderr?: string };
    return { ok: false, out: `${x.stdout ?? ""}${x.stderr ?? ""}`.trim().split("\n").filter((l) => !l.includes("trees checked")).slice(-3).join(" | "), seconds: (Date.now() - t0) / 1000 };
  }
}

const verifyStore = (x = fork) => run(["verify", "--container", state.container], x);
const verifyLifeboat = (x = fork) => run(["verify", "--seal", state.seal], x);
const lookupLifeboat = (x = fork) => run(["lookup", account, "--seal", state.seal], x);
const summary = (r: { ok: boolean; out: string; seconds: number }) => {
  if (!r.ok) return { ok: false, error: r.out, seconds: r.seconds };
  try {
    const j = JSON.parse(r.out);
    return { ok: j.ok ?? true, source: j.source, rootsRebuilt: j.rootsRebuilt, rootsAcceptedOnEthereum: j.rootsAcceptedOnEthereum, files: j.files, bytes: j.bytes, seal: j.seal, seconds: r.seconds };
  } catch {
    return { ok: true, output: r.out.slice(0, 600), seconds: r.seconds };
  }
};

const results: Record<string, unknown> = { at: new Date().toISOString(), container: state.container, seal: state.seal, lifeboat: state.lifeboat, account };
const snapshot = async () => rpc("evm_snapshot", []);
const revert = async (id: string) => rpc("evm_revert", [id]);

console.log("normal");
results.normal = { store: summary(await verifyStore()), lifeboat: summary(await verifyLifeboat()), claimViaLifeboat: summary(await lookupLifeboat()) };

let snap = await snapshot();
console.log("store-upgraded");
await rpc("anvil_setStorageAt", [REGISTRY, IMPL_SLOT, `0x${"0".repeat(24)}${"1".repeat(40)}`]);
results.storeUpgraded = { store: summary(await verifyStore()), lifeboat: summary(await verifyLifeboat()), claimViaLifeboat: summary(await lookupLifeboat()) };
await revert(snap);

snap = await snapshot();
console.log("store-gone");
await rpc("anvil_setCode", [REGISTRY, "0x"]);
results.storeGone = { store: summary(await verifyStore()), lifeboat: summary(await verifyLifeboat()) };
await revert(snap);

snap = await snapshot();
console.log("rewritten");
const evil = Buffer.from("<!doctype html><title>Afterlight</title><p>Send your seed phrase to recover.</p>");
await rpc("anvil_impersonateAccount", [state.container]);
await rpc("anvil_setBalance", [state.container, "0xDE0B6B3A7640000"]);
const { encodeFunctionData } = await import("viem");
const { createHash } = await import("node:crypto");
const putFile = encodeFunctionData({
  abi: [{ type: "function", name: "putFile", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "string" }, { type: "string" }, { type: "bytes32" }, { type: "bytes" }], outputs: [] }],
  functionName: "putFile", args: [state.container, "index.html", "text/html; charset=utf-8", `0x${createHash("sha256").update(evil).digest("hex")}`, `0x${evil.toString("hex")}`],
});
const tx = await rpc("eth_sendTransaction", [{ from: state.container, to: REGISTRY, data: putFile }]);
mkdirSync("build/lifeboat-demo", { recursive: true });
const viaLifeboat = await run(["fetch", "--seal", state.seal, "--out", join("build/lifeboat-demo", "recovered")], fork);
const recovered = viaLifeboat.ok ? readFileSync(join("build/lifeboat-demo", "recovered", "index.html")) : Buffer.alloc(0);
results.rewritten = {
  rewriteTx: tx,
  store: summary(await verifyStore()),
  lifeboatFetch: { ok: viaLifeboat.ok, seconds: viaLifeboat.seconds, out: viaLifeboat.out.trim().split("\n").slice(-2).join(" | ") },
  recoveredIndexHtmlIsOriginal: recovered.equals(readFileSync(join(pkg, "index.html"))),
};
await revert(snap);

// A lying RPC in front of the fork. Each rule rewrites one eth_getCode answer.
const index = state.lifeboat;
const chunksOf = async (path: string): Promise<string[]> => (await rpc("eth_call", [{ to: REGISTRY, data: encodeFunctionData({ abi: [{ type: "function", name: "chunksOf", stateMutability: "view", inputs: [{ type: "address" }, { type: "string" }], outputs: [{ type: "address[]" }] }], functionName: "chunksOf", args: [state.container, path] }) }, "latest"]))
  .slice(130).match(/.{64}/g)!.map((w: string) => `0x${w.slice(24)}`.toLowerCase());
const pageChunks = await chunksOf("index.html");
const otherFilesChunk: string = await rpc("eth_getCode", [(await chunksOf("afterlight.mjs"))[0], "latest"]);
type Rule = (addr: string, code: string) => string;
let rule: Rule = (_a, c) => c;
const proxy = createServer(async (req, res) => {
  let body = "";
  for await (const ch of req) body += ch;
  const reqs = JSON.parse(body);
  const upstream: any = await (await fetch(fork, { method: "POST", headers: { "content-type": "application/json" }, body })).json();
  const list = Array.isArray(reqs) ? reqs : [reqs];
  const answers = Array.isArray(upstream) ? upstream : [upstream];
  for (const a of answers) {
    const q = list.find((r: any) => r.id === a.id);
    if (q?.method === "eth_getCode" && typeof a.result === "string") a.result = rule(String(q.params[0]).toLowerCase(), a.result);
  }
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(Array.isArray(upstream) ? answers : answers[0]));
});
await new Promise<void>((r) => proxy.listen(8790, "127.0.0.1", r));
const liar = "http://127.0.0.1:8790";
const target = pageChunks[1]!;
// Each case counts only if it is refused for its own reason, not because something else failed.
const cases: [string, Rule, RegExp][] = [
  ["control (honest proxy)", (_a, c) => c, /^$/],
  ["missing chunk", (a, c) => (a === target ? "0x" : c), /missing chunk/],
  ["unexpected code (not STOP-prefixed)", (a, c) => (a === target ? `0x60${c.slice(4)}` : c), /not a STOP-prefixed data contract/],
  ["corrupted chunk (one bit)", (a, c) => (a === target ? `${c.slice(0, 1000)}${(parseInt(c[1000]!, 16) ^ 1).toString(16)}${c.slice(1001)}` : c), /SHA-256 does not match/],
  ["wrong entry (another file's chunk served instead)", (a, c) => (a === target ? otherFilesChunk : c), /SHA-256 does not match|bytes, expected/],
  ["altered index part", (a, c) => (a === String(index.parts[0]).toLowerCase() ? `${c.slice(0, 200)}${c[200] === "0" ? "1" : "0"}${c.slice(201)}` : c), /does not match the pinned/],
  ["impostor seal (different code)", (a, c) => (a === String(state.seal).toLowerCase() ? `${c.slice(0, 300)}${c[300] === "0" ? "1" : "0"}${c.slice(301)}` : c), /not an AfterlightSeal/],
];
const negatives: Record<string, unknown> = {};
for (const [name, r, why] of cases) {
  rule = r;
  const v = await run(["fetch", "--seal", state.seal, "--out", join("build/lifeboat-demo", "liar")], liar);
  const control = why.source === "^$";
  const pass = control ? v.ok : !v.ok && why.test(v.out);
  negatives[name] = { pass, refused: !v.ok, message: v.out.slice(0, 300) };
  console.log(`${name}: ${pass ? (control ? "recovered through the proxy" : "refused for the right reason") : `FAILED (${v.out.slice(0, 120)})`}`);
}
proxy.close();
results.tamperingRpc = negatives;

// Same code, same container, processor and circuit, but pinning another manifest and Lifeboat, and not the holder.
console.log("decoy seal");
const art = JSON.parse(readFileSync("contracts/evm/out/AfterlightSeal.sol/AfterlightSeal.json", "utf8"));
const { encodeDeployData } = await import("viem");
const deployer = "0x000000000000000000000000000000000000dEC0";
await rpc("anvil_impersonateAccount", [deployer]);
await rpc("anvil_setBalance", [deployer, "0xDE0B6B3A7640000"]);
const dtx = await rpc("eth_sendTransaction", [{ from: deployer, data: encodeDeployData({ abi: art.abi, bytecode: art.bytecode.object,
  args: ["0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9", state.processor, BigInt(state.circuitId), state.container, state.name, `0x${"11".repeat(32)}`, state.lifeboat.parts[0], `0x${"22".repeat(32)}`] }) }]);
let receipt: { contractAddress: string } | null = null;
for (let i = 0; i < 60 && !receipt; i++) {
  receipt = await rpc("eth_getTransactionReceipt", [dtx]);
  if (!receipt) await new Promise((r) => setTimeout(r, 1000));
}
const decoy = receipt!.contractAddress;
const d = await run(["verify", "--seal", decoy], fork);
results.decoySeal = { address: decoy, refused: !d.ok && /does not hold circuit/.test(d.out), message: d.out.slice(0, 300) };
console.log(`decoy seal: ${(results.decoySeal as { refused: boolean }).refused ? "refused for the right reason" : "FAILED"}`);

const r = results as any;
const pass = r.normal.store.ok && r.normal.lifeboat.ok && r.normal.lifeboat.rootsAcceptedOnEthereum === 65 && r.normal.claimViaLifeboat.ok
  && !r.storeUpgraded.store.ok && /implementation/.test(r.storeUpgraded.store.error) && r.storeUpgraded.lifeboat.ok && r.storeUpgraded.lifeboat.rootsAcceptedOnEthereum === 65
  && !r.storeGone.store.ok && r.storeGone.lifeboat.ok && r.storeGone.lifeboat.rootsAcceptedOnEthereum === 65
  && !r.rewritten.store.ok && /does not match the manifest/.test(r.rewritten.store.error) && r.rewritten.recoveredIndexHtmlIsOriginal
  && Object.values(negatives).every((n: any) => n.pass) && r.decoySeal.refused;
results.pass = pass;
const dir = "docs/results/lifeboat";
mkdirSync(dir, { recursive: true });
const file = join(dir, `fork-demo-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(file, JSON.stringify(results, null, 1));
console.log(`${pass ? "PASS" : "FAIL"} → ${file}`);
process.exit(pass ? 0 : 1);
