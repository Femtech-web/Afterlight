// Deploy the Afterlight package to X Layer, step by step and idempotently (state in deployments/<network>.json):
//   processor create Afterlight's own TapeOut processor (BEM fee) with supply cap 1: exactly one circuit, ever
//   circuit  mint its single NAND transistor (BEM fee) and tape out a one-gate carrier circuit
//   open     open the circuit's container
//   name     activate its on-chain name (DomainBinding.bind, free today)
//   publish  upload the package (resumable)
//   verify   read every file back through two independent operators (--operators a,b); check bytes, manifest, extra paths, holder, store
//   lifeboat index every file's immutable chunk contracts, deploy the index as data contracts, read it all back that way
//   seal     deploy AfterlightSeal pinning the manifest and the Lifeboat, and hand it the circuit NFT (irreversible;
//            needs --i-approve-sealing)
//   card     print the recovery card: everything a new user needs to rebuild the package from X Layer alone
// Keys: --fork impersonates/funds a local account on an anvil fork; otherwise .secrets/publisher.json (never printed).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createPublicClient, createWalletClient, decodeEventLog, http, parseAbi, type Account, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { equal, sha256Hex } from "@afterlight/core";
import {
  SITE_REGISTRY_ABI, XLAYER, createRpcPool, dataContractInitCode, encodeHead, encodeIndex, fileInfo, openLifeboat, publish,
  readDataContracts, readFile, recoverFile, splitParts, type LifeboatEntry,
} from "@afterlight/engine";

// Refuse fees above what was measured on 2026-12-06 (contracts quoting them are upgradeable). BEM has 8 decimals.
const MAX_FEE = { createCpuBem: 10n ** 7n, nandBem: 10n ** 6n, tapeout: 10n ** 16n, open: 10n ** 17n, bindMonthly: 0n };
const CPU = { name: "Afterlight", symbol: "AFTERLIGHT", story: "Recovery that outlives the infrastructure.", supplyCap: 1n, mintPrice: 0n };

const args = process.argv.slice(2);
const step = args[0];
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const fork = flag("fork");
// Transactions go through one RPC for the whole run (consistent pending nonces): the first that answers as chain 196.
async function firstLive(urls: readonly string[]): Promise<string> {
  for (const u of urls) {
    const r = await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }), signal: AbortSignal.timeout(8_000) })
      .then((x) => x.json() as Promise<{ result?: string }>).catch(() => null);
    if (r?.result && BigInt(r.result) === 196n) return u;
  }
  throw new Error(`no X Layer RPC answered: ${urls.join(", ")}`);
}
const rpcUrl = opt("rpc") ?? (fork ? "http://127.0.0.1:8548" : await firstLive(XLAYER.rpcs));
// --fork --fork-of-mainnet: rehearse on a fork of mainnet starting from the mainnet state, acting as its publisher
// (impersonated; no key is used).
const ofMainnet = fork && flag("fork-of-mainnet");
const network = ofMainnet ? "xlayer-mainnet-fork" : fork ? "xlayer-fork" : "xlayer";
const stateFile = `deployments/${network}.json`;
const state: Record<string, any> = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : ofMainnet ? JSON.parse(readFileSync("deployments/xlayer.json", "utf8")) : {};
const save = () => { mkdirSync("deployments", { recursive: true }); writeFileSync(stateFile, JSON.stringify(state, null, 1)); };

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
  "function mint(uint256 id, uint256 amount)",
  "function creator() view returns (address)",
  "function cpuName() view returns (string)",
  "function supplyCap() view returns (uint256)",
]);
const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address, address) view returns (uint256)",
  "function approve(address, uint256) returns (bool)",
  "function transfer(address, uint256) returns (bool)",
]);
const openerAbi = parseAbi([
  "function FEE() view returns (uint256)",
  "function accountOf(address circuits, uint256 tokenId) view returns (address)",
  "function isOpened(address circuits, uint256 tokenId) view returns (bool)",
  "function open(address circuits, uint256 tokenId) payable returns (address)",
]);
const factoryAbi = parseAbi([
  "function cpuCount() view returns (uint256)",
  "function cpuAt(uint256) view returns (address)",
  "function bem() view returns (address)",
  "function deployFee() view returns (uint256)",
  "function createCPU(string name, string symbol, string story, uint256 supplyCap, uint256 mintPrice) payable returns (address)",
]);
const bindingAbi = parseAbi(["function bind(string name, address container, uint256 months) payable", "function monthlyFee() view returns (uint256)", "function containerPaidUntil(address) view returns (uint40)"]);

async function account(): Promise<Account | Hex> {
  if (ofMainnet) {
    const a = state.verified.holder as Hex;
    await client.request({ method: "anvil_impersonateAccount" as never, params: [a] as never });
    await client.request({ method: "anvil_setBalance" as never, params: [a, "0xDE0B6B3A7640000"] as never });
    return a;
  }
  if (fork) {
    const a = "0x00000000000000000000000000000000A17e4119" as Hex;
    await client.request({ method: "anvil_impersonateAccount" as never, params: [a] as never });
    await client.request({ method: "anvil_setBalance" as never, params: [a, "0x56BC75E2D63100000"] as never });
    // Stand-in for bridging BEM from BNB Chain: TapeOut's fee wallet (a real X Layer holder) sends 0.2 BEM on the fork.
    const bem = await client.readContract({ address: XLAYER.factory, abi: factoryAbi, functionName: "bem" });
    if ((await client.readContract({ address: bem, abi: erc20Abi, functionName: "balanceOf", args: [a] })) < 2n * 10n ** 7n) {
      const holder = "0x571d447f4f24688eC35Ccf07f1D6993655F6aF15" as Hex;
      await client.request({ method: "anvil_impersonateAccount" as never, params: [holder] as never });
      await client.request({ method: "anvil_setBalance" as never, params: [holder, "0xDE0B6B3A7640000"] as never });
      await send(holder, bem, encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [a, 2n * 10n ** 7n] }));
    }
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

const { encodeFunctionData, decodeFunctionResult } = await import("viem");
const addr = (a: Account | Hex) => (typeof a === "string" ? a : a.address);
const proc = (): Hex => {
  if (!state.processor) throw new Error("run the `processor` step first: Afterlight publishes only under its own processor");
  return state.processor;
};

// Approve exactly what one call will take, never more.
async function approveBem(acct: Account | Hex, bem: Hex, spender: Hex, amount: bigint) {
  const have = await client.readContract({ address: bem, abi: erc20Abi, functionName: "balanceOf", args: [addr(acct)] });
  if (have < amount) throw new Error(`needs ${Number(amount) / 1e8} BEM on X Layer, the publisher has ${Number(have) / 1e8}`);
  if ((await client.readContract({ address: bem, abi: erc20Abi, functionName: "allowance", args: [addr(acct), spender] })) < amount) {
    await send(acct, bem, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] }));
  }
}

async function processor(acct: Account | Hex) {
  if (state.processor) return console.log(`processor already created: ${state.processor} (#${state.processorNumber})`);
  const bem = await client.readContract({ address: XLAYER.factory, abi: factoryAbi, functionName: "bem" });
  const fee = await client.readContract({ address: XLAYER.factory, abi: factoryAbi, functionName: "deployFee" });
  if (fee > MAX_FEE.createCpuBem) throw new Error(`createCPU costs ${fee} BEM units, above the cap`);
  await approveBem(acct, bem, XLAYER.factory, fee);
  const before = await client.readContract({ address: XLAYER.factory, abi: factoryAbi, functionName: "cpuCount" });
  const r = await send(acct, XLAYER.factory, encodeFunctionData({
    abi: factoryAbi, functionName: "createCPU", args: [CPU.name, CPU.symbol, CPU.story, CPU.supplyCap, CPU.mintPrice],
  }));
  const after = await client.readContract({ address: XLAYER.factory, abi: factoryAbi, functionName: "cpuCount" });
  // Identify ours among processors created in the meantime, and check it was created exactly as asked.
  for (let i = before; i < after; i++) {
    const cpu = await client.readContract({ address: XLAYER.factory, abi: factoryAbi, functionName: "cpuAt", args: [i] });
    const t = await client.readContract({ address: cpu, abi: cpuAbi, functionName: "transistors" });
    const [creator, name, cap, price] = await Promise.all([
      client.readContract({ address: t, abi: transistorAbi, functionName: "creator" }),
      client.readContract({ address: t, abi: transistorAbi, functionName: "cpuName" }),
      client.readContract({ address: t, abi: transistorAbi, functionName: "supplyCap" }),
      client.readContract({ address: t, abi: transistorAbi, functionName: "mintPrice" }),
    ]);
    if (creator.toLowerCase() !== addr(acct).toLowerCase() || name !== CPU.name) continue;
    if (cap !== CPU.supplyCap || price !== CPU.mintPrice) throw new Error(`processor ${cpu} has cap ${cap}, price ${price}`);
    Object.assign(state, { processor: cpu, processorNumber: Number(i), transistors: t, processorTx: r.hash, bemFees: { createCpu: fee.toString() } });
    save();
    return console.log(`processor #${i} ${cpu} created (${r.hash})`);
  }
  throw new Error(`createCPU ${r.hash} succeeded but no matching processor was found`);
}

async function circuit(acct: Account | Hex) {
  if (state.circuitId) return console.log(`circuit already taped out: #${state.circuitId}`);
  const transistors = await client.readContract({ address: proc(), abi: cpuAbi, functionName: "transistors" });
  const nand = await client.readContract({ address: transistors, abi: transistorAbi, functionName: "NAND" });
  const have = await client.readContract({ address: transistors, abi: transistorAbi, functionName: "balanceOf", args: [addr(acct), nand] });
  if (have < 1n) {
    const price = await client.readContract({ address: transistors, abi: transistorAbi, functionName: "mintPrice" });
    const fee = await client.readContract({ address: transistors, abi: transistorAbi, functionName: "protocolFee" });
    if (price + fee > MAX_FEE.nandBem) throw new Error(`transistor mint costs ${price + fee} BEM units, above the cap`);
    const bem = await client.readContract({ address: XLAYER.factory, abi: factoryAbi, functionName: "bem" });
    await approveBem(acct, bem, transistors, price + fee);
    const r = await send(acct, transistors, encodeFunctionData({ abi: transistorAbi, functionName: "mint", args: [nand, 1n] }));
    state.mintTx = r.hash;
    state.bemFees = { ...state.bemFees, nand: (price + fee).toString() };
  }
  // One NAND fed by input 0 twice: out = NOT in. The circuit only carries the container; it decides nothing.
  const netlist = "0x00000002000002" as Hex;
  const fee = await client.readContract({ address: proc(), abi: cpuAbi, functionName: "TAPEOUT_FEE" });
  if (fee > MAX_FEE.tapeout) throw new Error(`tape-out fee ${fee} wei is above the cap`);
  const r = await send(acct, proc(), encodeFunctionData({ abi: cpuAbi, functionName: "tapeout", args: [netlist, 1, 1] }), fee);
  const minted = r.logs.map((l) => { try { return decodeEventLog({ abi: cpuAbi, ...l }); } catch { return null; } }).find((e) => e?.eventName === "Transfer");
  state.circuitId = (minted!.args as { tokenId: bigint }).tokenId.toString();
  state.tapeoutTx = r.hash;
  save();
  console.log(`taped out circuit #${state.circuitId} (${r.hash})`);
}

async function open(acct: Account | Hex) {
  const id = BigInt(state.circuitId);
  const container = await client.readContract({ address: XLAYER.opener, abi: openerAbi, functionName: "accountOf", args: [proc(), id] });
  if (!(await client.readContract({ address: XLAYER.opener, abi: openerAbi, functionName: "isOpened", args: [proc(), id] }))) {
    const fee = await client.readContract({ address: XLAYER.opener, abi: openerAbi, functionName: "FEE" });
    if (fee > MAX_FEE.open) throw new Error(`container opening fee ${fee} wei is above the cap`);
    state.openTx = (await send(acct, XLAYER.opener, encodeFunctionData({ abi: openerAbi, functionName: "open", args: [proc(), id] }), fee)).hash;
  }
  state.container = container;
  state.name = `${state.circuitId}.2.${state.processorNumber}.tape`;
  save();
  writeFileSync(`deployments/${network}-home.json`, JSON.stringify({ chainId: 196, name: state.name, container, processor: proc(), circuitId: state.circuitId, registry: XLAYER.siteRegistry, rpcs: fork ? [rpcUrl] : XLAYER.rpcs }, null, 1));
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
  state.publish = { ...report, gasUsed: report.gasUsed.toString(), feeWei: report.feeWei.toString(), manifestSha256: sha256Hex(files.find((f) => f.path === "afterlight.json")!.bytes), at: new Date().toISOString() };
  save();
  console.log(JSON.stringify(state.publish));
}

// Read every published file back from chain through two independent operators and compare with the local package.
async function verify(acct: Account | Hex) {
  const pkg = opt("package") ?? "build/package";
  const operators = fork ? [rpcUrl] : opt("operators")?.split(",") ?? ["https://xlayerrpc.okx.com", "https://xlayer.drpc.org"];
  const local = packageFiles(pkg);
  const manifestSha = sha256Hex(readFileSync(join(pkg, "afterlight.json")));
  const impl = await client.getStorageAt({ address: XLAYER.siteRegistry, slot: "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" });
  if (!impl?.toLowerCase().endsWith("a85c4143d1d4a77f54b8e4ecc9e6d1418afea45f")) throw new Error(`unexpected SiteRegistry implementation ${impl}`);
  const holder = await client.readContract({ address: proc(), abi: cpuAbi, functionName: "ownerOf", args: [BigInt(state.circuitId)] });
  const container = await client.readContract({ address: XLAYER.opener, abi: openerAbi, functionName: "accountOf", args: [proc(), BigInt(state.circuitId)] });
  if (container.toLowerCase() !== String(state.container).toLowerCase()) throw new Error("container does not match the circuit");
  const pathCount = Number(await client.readContract({ address: XLAYER.siteRegistry, abi: parseAbi(["function pathCount(address) view returns (uint256)"]), functionName: "pathCount", args: [container] }));
  if (pathCount !== local.length) throw new Error(`container has ${pathCount} paths, the package has ${local.length}`);
  const block = `0x${(await client.getBlockNumber()).toString(16)}`;
  for (const url of operators) {
    const pool = createRpcPool([url], { maxBatch: url.includes("drpc") ? 3 : 10, rounds: 8 });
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

async function inParallel<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  }));
  return out;
}

async function deployData(acct: Account | Hex, data: Uint8Array, have?: Hex): Promise<{ address: Hex; gasUsed: bigint }> {
  if (have) {
    const [code] = await readDataContracts(createRpcPool([rpcUrl]), [have]).catch(() => [undefined]);
    if (code && equal(code, data)) return { address: have, gasUsed: 0n };
  }
  const hash = await wallet.sendTransaction({ account: acct, chain: null, data: dataContractInitCode(data) });
  const r = await client.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (r.status !== "success" || !r.contractAddress) throw new Error(`data contract deployment failed: ${hash}`);
  return { address: r.contractAddress, gasUsed: r.gasUsed };
}

// The Lifeboat lets anyone recover the original bytes with eth_getCode alone, even if SiteRegistry, the container
// logic, the factory, names or gateways change or disappear: SiteRegistry stores each chunk as an immutable contract.
async function lifeboat(acct: Account | Hex) {
  const pkg = opt("package") ?? "build/package";
  const manifestSha = sha256Hex(readFileSync(join(pkg, "afterlight.json")));
  if (state.verified?.manifestSha256 !== manifestSha) throw new Error("run `verify` on this exact package first");
  const local = packageFiles(pkg);
  const pool = createRpcPool([rpcUrl], { maxBatch: fork ? 20 : 8 });
  const block = `0x${(await client.getBlockNumber()).toString(16)}`;
  const entries = await inParallel(local, 4, async (f): Promise<LifeboatEntry> => {
    const [ret] = await pool.batch([{ to: XLAYER.siteRegistry, block, data: encodeFunctionData({ abi: SITE_REGISTRY_ABI, functionName: "chunksOf", args: [state.container, f.path] }) }]);
    const chunks = decodeFunctionResult({ abi: SITE_REGISTRY_ABI, functionName: "chunksOf", data: ret as Hex }).map((a) => a.toLowerCase() as Hex);
    const e = { path: f.path, size: f.bytes.length, sha256: sha256Hex(f.bytes), chunks };
    if (!equal(await recoverFile(pool, e, block), f.bytes)) throw new Error(`${f.path}: chunk contracts do not reassemble the local file`);
    return e;
  });
  const index = encodeIndex(entries);
  const indexSha256 = sha256Hex(index);
  if (state.lifeboat?.indexSha256 !== indexSha256) state.lifeboat = { indexSha256, indexBytes: index.length, chunks: entries.reduce((n, e) => n + e.chunks.length, 0), parts: [] };
  let gas = 0n;
  const parts = splitParts(index);
  for (const [i, part] of parts.entries()) {
    const d = await deployData(acct, part, state.lifeboat.parts[i]);
    state.lifeboat.parts[i] = d.address;
    gas += d.gasUsed;
    save();
  }
  const head = await deployData(acct, encodeHead(state.lifeboat.parts), state.lifeboat.head);
  state.lifeboat.head = head.address;
  gas += head.gasUsed;
  state.lifeboat.deployGas = (BigInt(state.lifeboat.deployGas ?? 0) + gas).toString();
  save();
  const back = await openLifeboat(pool, state.lifeboat.head, indexSha256);
  const t0 = Date.now();
  await inParallel(back, 4, async (e) => {
    const f = local.find((x) => x.path === e.path);
    if (!f || !equal(await recoverFile(pool, e), f.bytes)) throw new Error(`${e.path}: Lifeboat read-back differs`);
  });
  state.lifeboat.readBackSeconds = (Date.now() - t0) / 1000;
  if (back.length !== local.length) throw new Error("Lifeboat read-back lists a different number of files");
  state.lifeboat.verified = { manifestSha256: manifestSha, block: parseInt(block, 16), files: back.length, at: new Date().toISOString() };
  save();
  console.log(JSON.stringify(state.lifeboat));
}

async function seal(acct: Account | Hex) {
  if (!flag("i-approve-sealing")) throw new Error("sealing is irreversible: rerun with --i-approve-sealing after review");
  const pkg = opt("package") ?? "build/package";
  const manifestSha = sha256Hex(readFileSync(join(pkg, "afterlight.json")));
  if (state.verified?.manifestSha256 !== manifestSha) throw new Error("run `verify` on this exact package first");
  if (state.lifeboat?.verified?.manifestSha256 !== manifestSha) throw new Error("run `lifeboat` on this exact package first");
  const onchain = await readFile(createRpcPool([rpcUrl]), state.container, "afterlight.json", (await fileInfo(createRpcPool([rpcUrl]), state.container, "afterlight.json")).size, manifestSha);
  if (sha256Hex(onchain) !== manifestSha) throw new Error("on-chain manifest differs from the verified one");
  if (!state.seal) {
    const art = JSON.parse(readFileSync("contracts/evm/out/AfterlightSeal.sol/AfterlightSeal.json", "utf8"));
    const hash = await wallet.deployContract({
      account: acct, chain: null, abi: art.abi, bytecode: art.bytecode.object,
      args: [XLAYER.domainBinding, proc(), BigInt(state.circuitId), state.container, state.name, manifestSha, state.lifeboat.head, state.lifeboat.indexSha256],
    });
    const r = await client.waitForTransactionReceipt({ hash });
    state.seal = r.contractAddress;
    state.sealDeployTx = hash;
    save();
  }
  const holder = await client.readContract({ address: proc(), abi: cpuAbi, functionName: "ownerOf", args: [BigInt(state.circuitId)] });
  if (holder.toLowerCase() !== String(state.seal).toLowerCase()) {
    state.sealTransferTx = (await send(acct, proc(), encodeFunctionData({ abi: cpuAbi, functionName: "safeTransferFrom", args: [addr(acct), state.seal, BigInt(state.circuitId)] }))).hash;
    save();
  }
  console.log(`sealed: circuit #${state.circuitId} now held by ${state.seal}, pinning manifest ${manifestSha} and Lifeboat ${state.lifeboat.head}`);
}

// The recovery card is the root of trust for a new user: the seal (or processor + circuit) says where to look, the
// manifest SHA-256 says what is genuine, and the reader's own data contract and SHA-256 say how to read it.
async function card(acct: Account | Hex) {
  void acct;
  if (!state.seal || !state.lifeboat?.head) throw new Error("seal first");
  const pool = createRpcPool([rpcUrl]);
  const holder = await client.readContract({ address: proc(), abi: cpuAbi, functionName: "ownerOf", args: [BigInt(state.circuitId)] });
  if (holder.toLowerCase() !== String(state.seal).toLowerCase()) throw new Error(`circuit is held by ${holder}, not the recorded seal`);
  const entries = await openLifeboat(pool, state.lifeboat.head, state.lifeboat.indexSha256);
  const reader = entries.find((e) => e.path === "lifeboat.mjs");
  const manifest = entries.find((e) => e.path === "afterlight.json");
  if (!reader || reader.chunks.length !== 1 || !manifest || manifest.sha256 !== state.verified.manifestSha256) throw new Error("Lifeboat index lacks a one-chunk reader or the verified manifest");
  const c = {
    format: "afterlight-recovery-card/1", chain: "X Layer (chainId 196)", name: state.name, processor: proc(), circuitId: state.circuitId,
    seal: state.seal, container: state.container, manifestSha256: manifest.sha256, lifeboat: state.lifeboat.head, lifeboatSha256: state.lifeboat.indexSha256,
    reader: { dataContract: reader.chunks[0], sha256: reader.sha256, bytes: reader.size },
    rpcs: fork ? [rpcUrl] : XLAYER.rpcs,
  };
  const rpc = c.rpcs[0];
  const md = `# Afterlight recovery card

Keep this card. With it and any X Layer node you can rebuild the whole recovery package, without TapeOut's site store,
names or gateways, GitHub, or any Afterlight server.

| | |
|---|---|
| Processor (circuit ${c.circuitId}) | \`${c.processor}\` |
| Seal | \`${c.seal}\` |
| Manifest SHA-256 | \`${c.manifestSha256}\` |
| Reader data contract | \`${c.reader.dataContract}\` |
| Reader SHA-256 | \`${c.reader.sha256}\` |

1. Get the reader from X Layer and check it:
   \`\`\`
   curl -s -X POST ${rpc} -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"eth_getCode","params":["${c.reader.dataContract}","latest"]}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(Buffer.from(JSON.parse(s).result.slice(4),"hex")))' > lifeboat.mjs
   shasum -a 256 lifeboat.mjs   # must print ${c.reader.sha256.slice(2)}
   \`\`\`
2. Rebuild and check every file against the manifest above, then serve the app locally:
   \`\`\`
   node lifeboat.mjs --processor ${c.processor} --manifest ${c.manifestSha256} --rpc ${rpc} --out afterlight --serve
   \`\`\`
3. Check the archive against Ethereum: \`node afterlight/afterlight.mjs verify --dir afterlight\`
`;
  writeFileSync(`deployments/${network}-card.json`, JSON.stringify(c, null, 1));
  writeFileSync(`deployments/${network}-card.md`, md);
  console.log(JSON.stringify(c, null, 1));
}

const steps: Record<string, (a: Account | Hex) => Promise<void>> = { processor, circuit, open, name, publish: publishStep, verify, lifeboat, seal, card };
const run = steps[step ?? ""];
if (!run) {
  console.log("usage: xlayer.ts processor|circuit|open|name|publish|verify|lifeboat|seal|card [--fork [--fork-of-mainnet]] [--rpc URL] [--package DIR] [--i-approve-sealing]");
  process.exit(1);
}
await run(await account());
