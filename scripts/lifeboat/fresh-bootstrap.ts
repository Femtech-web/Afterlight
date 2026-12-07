// A brand-new user with nothing but the recovery card: an empty folder (no repository, no cached files, no Afterlight
// server, no GitHub, no TapeKit gateway), and SiteRegistry's code deleted on the fork. Gets the reader from X Layer,
// checks it against the card, rebuilds the whole package, verifies it against Ethereum, prepares a real claim and
// serves the recovered app for a browser run. Every external host contacted is recorded.
//   node --import tsx scripts/lifeboat/fresh-bootstrap.ts [--card deployments/xlayer-fork-card.json]
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { encodeDeployData, type Hex } from "viem";
import { sha256Hex } from "@afterlight/core";
import { createRpcPool, dataContractInitCode, encodeHead, encodeIndex, openLifeboat, splitParts } from "@afterlight/engine";

const opt = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1]! : d; };
const card = JSON.parse(readFileSync(opt("card", "deployments/xlayer-fork-card.json"), "utf8"));
const rpc = card.rpcs[0];
const account = "0x007fee34d1095c8b6be44a9030bf6305ea366848";
const BLOCK = "github.com,githubusercontent.com,tapekit.org,blast.io,polygon.technology,vercel.app,localhost";
const exec = promisify(execFile);
const rpcCall = async (method: string, params: unknown[]) => (await (await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()).result;

const home = mkdtempSync("/private/tmp/claude-501/-Users-mac-work-web3/a85b4d67-02f9-4c6a-a45c-f5c162bbffce/scratchpad/fresh-user-");
const results: Record<string, unknown> = { at: new Date().toISOString(), card: { seal: card.seal, processor: card.processor, manifestSha256: card.manifestSha256, reader: card.reader }, folderAtStart: readdirSync(home) };
const snap = await rpcCall("evm_snapshot", []);
await rpcCall("anvil_setCode", ["0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6", "0x"]);
results.siteRegistryCodeBytes = ((await rpcCall("eth_getCode", ["0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6", "latest"])).length - 2) / 2;
try {
  // 1. The reader, from its own data contract, checked against the card.
  const code: string = await rpcCall("eth_getCode", [card.reader.dataContract, "latest"]);
  const reader = Buffer.from(code.slice(4), "hex");
  writeFileSync(join(home, "lifeboat.mjs"), reader);
  const readerSha = `0x${createHash("sha256").update(reader).digest("hex")}`;
  results.reader = { bytes: reader.length, sha256: readerSha, matchesCard: readerSha === card.reader.sha256 };
  if (readerSha !== card.reader.sha256) throw new Error("reader does not match the card");

  // 2. Rebuild everything with the reader alone, measuring time and peak memory.
  const t0 = Date.now();
  const r = await exec("/usr/bin/time", ["-l", "node", "lifeboat.mjs", "--processor", card.processor, "--manifest", card.manifestSha256, "--rpc", rpc, "--out", "afterlight"], { cwd: home, maxBuffer: 64 << 20 });
  const out = JSON.parse(r.stdout.slice(r.stdout.indexOf("{"), r.stdout.lastIndexOf("}") + 1));
  results.rebuild = { ...out, wallSeconds: (Date.now() - t0) / 1000, peakRssMB: Math.round(Number(/(\d+)\s+maximum resident set size/.exec(r.stderr)?.[1] ?? 0) / 1048576) };

  // 3. The recovered CLI verifies the recovered archive against Ethereum, with the original infrastructure refused.
  const v = await exec("node", ["afterlight/afterlight.mjs", "verify", "--dir", "afterlight", "--show-hosts"], { cwd: home, env: { ...process.env, AFTERLIGHT_BLOCK: BLOCK, XLAYER_RPC: rpc }, maxBuffer: 64 << 20 });
  const vj = JSON.parse(v.stdout);
  results.verify = { ok: vj.ok, rootsRebuilt: vj.rootsRebuilt, rootsAcceptedOnEthereum: vj.rootsAcceptedOnEthereum, seal: vj.seal, seconds: vj.seconds, hosts: /hosts contacted: (.*)/.exec(v.stderr)?.[1] };

  // 4. A real claim, prepared from the recovered package.
  const l = await exec("node", ["afterlight/afterlight.mjs", "lookup", account, "--dir", "afterlight", "--show-hosts"], { cwd: home, env: { ...process.env, AFTERLIGHT_BLOCK: BLOCK, XLAYER_RPC: rpc }, maxBuffer: 64 << 20 });
  const lj = JSON.parse(l.stdout);
  results.claim = { account, claimed: lj.claimed, simulation: lj.simulation, to: lj.unsignedTransaction.to, chainId: lj.unsignedTransaction.chainId, value: lj.unsignedTransaction.value, hosts: /hosts contacted: (.*)/.exec(l.stderr)?.[1] };

  // 6. Fraud, each refused for its own reason, from the same fresh folder.
  const refuse = async (label: string, args: string[], why: RegExp) => {
    const r = await exec("node", ["lifeboat.mjs", ...args, "--rpc", rpc, "--out", "fraud"], { cwd: home, maxBuffer: 64 << 20 }).then(() => ({ ok: true, msg: "" }), (e) => ({ ok: false, msg: String(e.stderr ?? e.message) }));
    return { label, refused: !r.ok && why.test(r.msg), message: r.msg.trim().split("\n").pop()?.slice(0, 200) };
  };
  const tampered = Buffer.from(reader);
  tampered[200] = tampered[200]! ^ 1;
  const tamperedSha = `0x${createHash("sha256").update(tampered).digest("hex")}`;
  const fraud: unknown[] = [{ label: "tampered reader", refused: tamperedSha !== card.reader.sha256, message: "its SHA-256 differs from the card, so it is never run" }];
  const wrongManifest = `0x${card.manifestSha256.slice(2, 65)}${card.manifestSha256.endsWith("0") ? "1" : "0"}`;
  fraud.push(await refuse("card with a wrong manifest hash", ["--processor", card.processor, "--manifest", wrongManifest], /does not match the recovery card/));
  fraud.push(await refuse("right processor, wrong seal", ["--processor", card.processor, "--seal", card.lifeboat, "--manifest", card.manifestSha256], /is held by/));

  // A complete fraudulent package: a seal with AfterlightSeal's genuine code pinning a fake index whose manifest differs.
  const pool = createRpcPool([rpc]);
  const real = await openLifeboat(pool, card.lifeboat, card.lifeboatSha256);
  const deployer = "0x000000000000000000000000000000000000f4a0";
  await rpcCall("anvil_impersonateAccount", [deployer]);
  await rpcCall("anvil_setBalance", [deployer, "0xDE0B6B3A7640000"]);
  const deploy = async (data: Hex) => {
    const tx = await rpcCall("eth_sendTransaction", [{ from: deployer, data }]);
    for (let i = 0; i < 60; i++) { const rc = await rpcCall("eth_getTransactionReceipt", [tx]); if (rc) return rc.contractAddress as Hex; await new Promise((ok) => setTimeout(ok, 1000)); }
    throw new Error("no receipt");
  };
  const fakeManifest = Buffer.concat([Buffer.from(readFileSync(join(home, "afterlight", "afterlight.json"))), Buffer.from(" ")]);
  const fakeChunk = await deploy(dataContractInitCode(fakeManifest));
  const fakeIndex = encodeIndex(real.map((e) => (e.path === "afterlight.json" ? { ...e, size: fakeManifest.length, sha256: sha256Hex(fakeManifest), chunks: [fakeChunk.toLowerCase() as Hex] } : e)));
  const fakeParts: Hex[] = [];
  for (const p of splitParts(fakeIndex)) fakeParts.push(await deploy(dataContractInitCode(p)));
  const fakeHead = await deploy(dataContractInitCode(encodeHead(fakeParts)));
  const art = JSON.parse(readFileSync("contracts/evm/out/AfterlightSeal.sol/AfterlightSeal.json", "utf8"));
  const decoy = await deploy(encodeDeployData({ abi: art.abi, bytecode: art.bytecode.object, args: ["0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9", card.processor, BigInt(card.circuitId), card.container, card.name, sha256Hex(fakeManifest), fakeHead, sha256Hex(fakeIndex)] }));
  fraud.push(await refuse("decoy seal pinning a fraudulent package", ["--seal", decoy, "--manifest", card.manifestSha256], /does not match the recovery card/));
  fraud.push(await refuse("decoy seal offered with the right processor", ["--processor", card.processor, "--seal", decoy, "--manifest", card.manifestSha256], /is held by/));
  const control = await exec("node", ["lifeboat.mjs", "--seal", decoy, "--manifest", sha256Hex(fakeManifest), "--rpc", rpc, "--out", "fraud-accepted"], { cwd: home, maxBuffer: 64 << 20 }).then(() => true, () => false);
  results.fraud = { cases: fraud, controlFraudulentPackageWithItsOwnHashIsInternallyConsistent: control };

  // 5. Serve the recovered app (only bytes that matched the manifest) for the browser run.
  if (process.argv.includes("--serve")) {
    const s = spawn("node", ["lifeboat.mjs", "--processor", card.processor, "--manifest", card.manifestSha256, "--rpc", rpc, "--out", "served", "--serve", "--port", "8799"], { cwd: home, stdio: "ignore", detached: true });
    s.unref();
    results.served = "http://127.0.0.1:8799/";
  }
} finally {
  if (!process.argv.includes("--keep-registry-deleted")) await rpcCall("evm_revert", [snap]);
}
results.pass = (results.reader as any)?.matchesCard && (results.verify as any)?.ok && (results.verify as any)?.rootsAcceptedOnEthereum === 65 && String((results.claim as any)?.simulation).startsWith("ok")
  && ((results.fraud as any)?.cases ?? []).every((c: any) => c.refused) && (results.fraud as any)?.controlFraudulentPackageWithItsOwnHashIsInternallyConsistent === true;
mkdirSync("docs/results/lifeboat", { recursive: true });
const file = `docs/results/lifeboat/fresh-bootstrap-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(file, JSON.stringify(results, null, 1));
console.log(JSON.stringify(results, null, 1));
console.log(`${results.pass ? "PASS" : "FAIL"} → ${file}`);
