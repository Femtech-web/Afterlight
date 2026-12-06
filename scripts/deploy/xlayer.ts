// Deploy the Afterlight package to X Layer, step by step and idempotently (state in deployments/<network>.json):
//   circuit  mint 1 NAND transistor on the chosen processor and tape out a one-gate carrier circuit
//   open     open the circuit's container
//   name     activate its on-chain name (DomainBinding.bind, free today)
//   publish  upload the package (resumable)
//   verify   read every file back through two independent operators; check bytes, manifest, extra paths, holder, store
//   seal     deploy AfterlightSeal pinning the manifest and hand it the circuit NFT (irreversible; needs --i-approve-sealing)
// Keys: --fork impersonates/funds a local account on an anvil fork; otherwise .secrets/publisher.json (never printed).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createPublicClient, createWalletClient, decodeEventLog, http, parseAbi, type Account, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { equal, sha256Hex } from "@afterlight/core";
import { XLAYER, createRpcPool, fileInfo, publish, readFile } from "@afterlight/engine";

// Refuse fees above what was measured on 2026-12-05 (contracts quoting them are upgradeable).
const MAX_FEE = { mint: 10n ** 16n, tapeout: 10n ** 16n, open: 10n ** 17n, bindMonthly: 0n };

const args = process.argv.slice(2);
const step = args[0];
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const fork = flag("fork");
const rpcUrl = opt("rpc") ?? (fork ? "http://127.0.0.1:8548" : XLAYER.rpcs[0]);
const network = fork ? "xlayer-fork" : "xlayer";
const stateFile = `deployments/${network}.json`;
const state: Record<string, any> = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};
const save = () => { mkdirSync("deployments", { recursive: true }); writeFileSync(stateFile, JSON.stringify(state, null, 1)); };

const PROCESSOR = (opt("processor") ?? state.processor ?? "0x57F319CF056F72F48cF1dbb670F2A3DB007Aa355") as Hex;
const transport = http(rpcUrl, { timeout: 120_000 });
const client = createPublicClient({ transport, cacheTime: 0, pollingInterval: fork ? 250 : 1000 });
const wallet = createWalletClient({ transport });

const cpuAbi = parseAbi([
  "function transistors() view returns (address)",
  "function TAPEOUT_FEE() view returns (uint256)",
  "function nextId() view returns (uint256)",
  "function ownerOf(uint256) view returns (address)",
  "function tapeout(bytes netlist, uint32 nIn, uint32 nOut) payable returns (uint256)",
  "function safeTransferFrom(address from, address to, uint256 id)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
]);
const transistorAbi = parseAbi([
  "function mintPrice() view returns (uint256)",
  "function protocolFee() view returns (uint256)",
  "function NAND() view returns (uint256)",
  "function balanceOf(address, uint256) view returns (uint256)",
  "function mint(uint256 id, uint256 amount) payable",
]);
const openerAbi = parseAbi([
  "function FEE() view returns (uint256)",
  "function accountOf(address circuits, uint256 tokenId) view returns (address)",
  "function isOpened(address circuits, uint256 tokenId) view returns (bool)",
  "function open(address circuits, uint256 tokenId) payable returns (address)",
]);
const factoryAbi = parseAbi(["function cpuCount() view returns (uint256)", "function cpuAt(uint256) view returns (address)"]);
const bindingAbi = parseAbi(["function bind(string name, address container, uint256 months) payable", "function monthlyFee() view returns (uint256)", "function containerPaidUntil(address) view returns (uint40)"]);

async function account(): Promise<Account | Hex> {
  if (fork) {
    const a = "0x00000000000000000000000000000000A17e4119" as Hex;
    await client.request({ method: "anvil_impersonateAccount" as never, params: [a] as never });
    await client.request({ method: "anvil_setBalance" as never, params: [a, "0x56BC75E2D63100000"] as never });
    return a;
  }
  const keyFile = ".secrets/publisher.json";
  if (!existsSync(keyFile)) throw new Error(`${keyFile} is missing; run scripts/deploy/keygen.ts first`);
  return privateKeyToAccount(JSON.parse(readFileSync(keyFile, "utf8")).privateKey as Hex);
}

async function send(acct: Account | Hex, to: Hex, data: Hex, value = 0n): Promise<{ hash: Hex; gasUsed: bigint; logs: any[] }> {
  const hash = await wallet.sendTransaction({ account: acct, chain: null, to, data, value });
  const r = await client.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (r.status !== "success") throw new Error(`transaction reverted: ${hash}`);
  return { hash, gasUsed: r.gasUsed, logs: r.logs };
}

const { encodeFunctionData } = await import("viem");
const addr = (a: Account | Hex) => (typeof a === "string" ? a : a.address);

async function circuit(acct: Account | Hex) {
  if (state.circuitId) return console.log(`circuit already taped out: #${state.circuitId}`);
  const transistors = await client.readContract({ address: PROCESSOR, abi: cpuAbi, functionName: "transistors" });
  const nand = await client.readContract({ address: transistors, abi: transistorAbi, functionName: "NAND" });
  const have = await client.readContract({ address: transistors, abi: transistorAbi, functionName: "balanceOf", args: [addr(acct), nand] });
  if (have < 1n) {
    const price = await client.readContract({ address: transistors, abi: transistorAbi, functionName: "mintPrice" });
    const fee = await client.readContract({ address: transistors, abi: transistorAbi, functionName: "protocolFee" });
    if (price + fee > MAX_FEE.mint) throw new Error(`transistor mint costs ${price + fee} wei, above the cap`);
    const r = await send(acct, transistors, encodeFunctionData({ abi: transistorAbi, functionName: "mint", args: [nand, 1n] }), price + fee);
    state.mintTx = r.hash;
  }
  // One NAND fed by input 0 twice: out = NOT in. The circuit only carries the container; it decides nothing.
  const netlist = "0x00000002000002" as Hex;
  const fee = await client.readContract({ address: PROCESSOR, abi: cpuAbi, functionName: "TAPEOUT_FEE" });
  if (fee > MAX_FEE.tapeout) throw new Error(`tape-out fee ${fee} wei is above the cap`);
  const r = await send(acct, PROCESSOR, encodeFunctionData({ abi: cpuAbi, functionName: "tapeout", args: [netlist, 1, 1] }), fee);
  const minted = r.logs.map((l) => { try { return decodeEventLog({ abi: cpuAbi, ...l }); } catch { return null; } }).find((e) => e?.eventName === "Transfer");
  state.processor = PROCESSOR;
  state.circuitId = (minted!.args as { tokenId: bigint }).tokenId.toString();
  state.tapeoutTx = r.hash;
  save();
  console.log(`taped out circuit #${state.circuitId} (${r.hash})`);
}

async function open(acct: Account | Hex) {
  const id = BigInt(state.circuitId);
  const container = await client.readContract({ address: XLAYER.opener, abi: openerAbi, functionName: "accountOf", args: [PROCESSOR, id] });
  if (!(await client.readContract({ address: XLAYER.opener, abi: openerAbi, functionName: "isOpened", args: [PROCESSOR, id] }))) {
    const fee = await client.readContract({ address: XLAYER.opener, abi: openerAbi, functionName: "FEE" });
    if (fee > MAX_FEE.open) throw new Error(`container opening fee ${fee} wei is above the cap`);
    state.openTx = (await send(acct, XLAYER.opener, encodeFunctionData({ abi: openerAbi, functionName: "open", args: [PROCESSOR, id] }), fee)).hash;
  }
  const count = await client.readContract({ address: XLAYER.factory, abi: factoryAbi, functionName: "cpuCount" });
  let num = -1;
  for (let i = Number(count) - 1; i >= 0 && num < 0; i--) {
    if ((await client.readContract({ address: XLAYER.factory, abi: factoryAbi, functionName: "cpuAt", args: [BigInt(i)] })).toLowerCase() === PROCESSOR.toLowerCase()) num = i;
  }
  state.container = container;
  state.processorNumber = num;
  state.name = `${state.circuitId}.2.${num}.tape`;
  save();
  writeFileSync(`deployments/${network}-home.json`, JSON.stringify({ chainId: 196, name: state.name, container, processor: PROCESSOR, circuitId: state.circuitId, registry: XLAYER.siteRegistry, rpcs: XLAYER.rpcs }, null, 1));
  console.log(`container ${container} opened; name ${state.name}`);
}

async function name(acct: Account | Hex) {
  const fee = await client.readContract({ address: XLAYER.domainBinding, abi: bindingAbi, functionName: "monthlyFee" });
  if (fee > MAX_FEE.bindMonthly) throw new Error(`name fee is ${fee} wei a month; review before paying`);
  const months = 119n;
  state.bindTx = (await send(acct, XLAYER.domainBinding, encodeFunctionData({ abi: bindingAbi, functionName: "bind", args: [state.name, state.container, months] }), fee * months)).hash;
  state.paidUntil = Number(await client.readContract({ address: XLAYER.domainBinding, abi: bindingAbi, functionName: "containerPaidUntil", args: [state.container] }));
  save();
  console.log(`${state.name} active until ${new Date(state.paidUntil * 1000).toISOString()}`);
}

// The package is exactly what its manifest lists, plus the manifest itself; anything else in the folder is ignored.
function packageFiles(pkg: string): { path: string; contentType: string; bytes: Uint8Array }[] {
  const m = JSON.parse(readFileSync(join(pkg, "afterlight.json"), "utf8"));
  const listed: { path: string; contentType: string }[] = [
    ...m.files.map((f: { path: string; contentType: string }) => ({ path: f.path, contentType: f.contentType })),
    ...m.claimSets.flatMap((s: { segments: { path: string }[]; redeemerIndex?: { path: string }[] }) =>
      [...s.segments, ...(s.redeemerIndex ?? [])].map((f) => ({ path: f.path, contentType: "application/octet-stream" }))),
    { path: "afterlight.json", contentType: "application/json" },
  ];
  return listed.map((f) => ({ ...f, bytes: new Uint8Array(readFileSync(join(pkg, f.path))) }));
}

async function publishStep(acct: Account | Hex) {
  const pkg = opt("package") ?? "build/package";
  const manifest = JSON.parse(readFileSync(join(pkg, "afterlight.json"), "utf8"));
  if (manifest.home?.container?.toLowerCase() !== String(state.container).toLowerCase()) throw new Error("package was not built for this container; rebuild with deployments home file");
  const files = packageFiles(pkg);
  const reader = createRpcPool([rpcUrl], { maxBatch: fork ? 20 : 10 });
  const report = await publish(files, { container: state.container, account: acct, wallet, client, reader, window: Number(opt("window") ?? 6), log: (m) => console.log(m) });
  state.publish = { ...report, gasUsed: report.gasUsed.toString(), feeWei: report.feeWei.toString(), manifestSha256: sha256Hex(readFileSync(join(pkg, "afterlight.json"))), at: new Date().toISOString() };
  save();
  console.log(JSON.stringify(state.publish));
}

// Read every published file back from chain through two independent operators and compare with the local package.
async function verify(acct: Account | Hex) {
  const pkg = opt("package") ?? "build/package";
  const operators = fork ? [rpcUrl] : ["https://rpc.xlayer.tech", "https://xlayer.drpc.org"];
  const local = packageFiles(pkg);
  const manifestSha = sha256Hex(readFileSync(join(pkg, "afterlight.json")));
  const impl = await client.getStorageAt({ address: XLAYER.siteRegistry, slot: "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" });
  if (!impl?.toLowerCase().endsWith("a85c4143d1d4a77f54b8e4ecc9e6d1418afea45f")) throw new Error(`unexpected SiteRegistry implementation ${impl}`);
  const holder = await client.readContract({ address: PROCESSOR, abi: cpuAbi, functionName: "ownerOf", args: [BigInt(state.circuitId)] });
  const container = await client.readContract({ address: XLAYER.opener, abi: openerAbi, functionName: "accountOf", args: [PROCESSOR, BigInt(state.circuitId)] });
  if (container.toLowerCase() !== String(state.container).toLowerCase()) throw new Error("container does not match the circuit");
  const pathCount = Number(await client.readContract({ address: XLAYER.siteRegistry, abi: parseAbi(["function pathCount(address) view returns (uint256)"]), functionName: "pathCount", args: [container] }));
  if (pathCount !== local.length) throw new Error(`container has ${pathCount} paths, the package has ${local.length}`);
  const block = `0x${(await client.getBlockNumber()).toString(16)}`;
  for (const url of operators) {
    const pool = createRpcPool([url], { maxBatch: url.includes("drpc") ? 3 : 10 });
    for (const f of local) {
      const info = await fileInfo(pool, container, f.path, block);
      const back = await readFile(pool, container, f.path, info.size, sha256Hex(f.bytes), block);
      if (!equal(back, f.bytes)) throw new Error(`${f.path} differs on ${url}`);
    }
    console.log(`${url}: ${local.length} files identical at block ${parseInt(block, 16)}`);
  }
  state.verified = { manifestSha256: manifestSha, block: parseInt(block, 16), operators, files: local.length, holder, at: new Date().toISOString() };
  save();
  console.log(JSON.stringify(state.verified));
  void acct;
}

async function seal(acct: Account | Hex) {
  if (!flag("i-approve-sealing")) throw new Error("sealing is irreversible: rerun with --i-approve-sealing after review");
  const pkg = opt("package") ?? "build/package";
  const manifestSha = sha256Hex(readFileSync(join(pkg, "afterlight.json")));
  if (state.verified?.manifestSha256 !== manifestSha) throw new Error("run `verify` on this exact package first");
  const onchain = await readFile(createRpcPool([rpcUrl]), state.container, "afterlight.json", (await fileInfo(createRpcPool([rpcUrl]), state.container, "afterlight.json")).size, manifestSha);
  if (sha256Hex(onchain) !== manifestSha) throw new Error("on-chain manifest differs from the verified one");
  if (!state.seal) {
    const art = JSON.parse(readFileSync("contracts/evm/out/AfterlightSeal.sol/AfterlightSeal.json", "utf8"));
    const hash = await wallet.deployContract({
      account: acct, chain: null, abi: art.abi, bytecode: art.bytecode.object,
      args: [XLAYER.domainBinding, PROCESSOR, BigInt(state.circuitId), state.container, state.name, manifestSha],
    });
    const r = await client.waitForTransactionReceipt({ hash });
    state.seal = r.contractAddress;
    state.sealDeployTx = hash;
    save();
  }
  const holder = await client.readContract({ address: PROCESSOR, abi: cpuAbi, functionName: "ownerOf", args: [BigInt(state.circuitId)] });
  if (holder.toLowerCase() !== String(state.seal).toLowerCase()) {
    state.sealTransferTx = (await send(acct, PROCESSOR, encodeFunctionData({ abi: cpuAbi, functionName: "safeTransferFrom", args: [addr(acct), state.seal, BigInt(state.circuitId)] }))).hash;
    save();
  }
  console.log(`sealed: circuit #${state.circuitId} now held by ${state.seal}, pinning ${manifestSha}`);
}

const steps: Record<string, (a: Account | Hex) => Promise<void>> = { circuit, open, name, publish: publishStep, verify, seal };
const run = steps[step ?? ""];
if (!run) {
  console.log("usage: xlayer.ts circuit|open|name|publish|verify|seal [--fork] [--rpc URL] [--processor 0x…] [--package DIR] [--i-approve-sealing]");
  process.exit(1);
}
await run(await account());
