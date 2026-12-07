// After sealing: the seal's transactions, circuit ownership, the seal's code (immutables masked) and every pin, read
// through two operators; and the publisher's former write path simulated one block before the seal (control) and now.
//   node --import tsx scripts/verify/post-seal.ts
import { readFileSync } from "node:fs";
import { createPublicClient, encodeFunctionData, http, keccak256, parseAbi, sha256, toHex, type Hex } from "viem";
import { SITE_REGISTRY_ABI, XLAYER } from "@afterlight/engine";
const s = JSON.parse(readFileSync("deployments/xlayer.json", "utf8"));
const sealCode = JSON.parse(readFileSync("packages/cli/src/seal-code.json", "utf8")) as { hash: string; refs: [number, number][] };
const cpu = parseAbi(["function ownerOf(uint256) view returns (address)", "function safeTransferFrom(address,address,uint256)"]);
const seal = parseAbi(["function container() view returns (address)", "function processor() view returns (address)", "function circuitId() view returns (uint256)", "function manifestSha256() view returns (bytes32)", "function lifeboat() view returns (address)", "function lifeboatSha256() view returns (bytes32)"]);
const out: Record<string, unknown> = {};
for (const url of ["https://rpc.xlayer.tech", "https://xlayer.drpc.org"]) {
  const c = createPublicClient({ transport: http(url) });
  const [r1, r2] = await Promise.all([c.getTransactionReceipt({ hash: s.sealDeployTx }), c.getTransactionReceipt({ hash: s.sealTransferTx })]);
  const holder = await c.readContract({ address: s.processor, abi: cpu, functionName: "ownerOf", args: [1n] });
  const code = Buffer.from((await c.getCode({ address: s.seal }))!.slice(2), "hex");
  for (const [a, l] of sealCode.refs) code.fill(0, a, a + l);
  const pins = Object.fromEntries(await Promise.all(["container", "processor", "circuitId", "manifestSha256", "lifeboat", "lifeboatSha256"].map(async (f) => [f, String(await c.readContract({ address: s.seal, abi: seal, functionName: f as never }))])));
  const before = r2.blockNumber - 1n;
  const remove = encodeFunctionData({ abi: SITE_REGISTRY_ABI, functionName: "removeFile", args: [s.container, "index.html"] });
  const body = toHex("altered");
  const overwrite = encodeFunctionData({ abi: SITE_REGISTRY_ABI, functionName: "putFile", args: [s.container, "index.html", "text/html; charset=utf-8", sha256(body), body] });
  const sim = async (data: Hex, block: bigint) => c.call({ account: s.verified.holder, to: XLAYER.siteRegistry as Hex, data, blockNumber: block }).then(() => "would succeed", (e) => `reverts (${String(e.shortMessage ?? e.message).split("\n")[0]!.slice(0, 80)})`);
  const transfer = await c.call({ account: s.verified.holder, to: s.processor, data: encodeFunctionData({ abi: cpu, functionName: "safeTransferFrom", args: [s.verified.holder, s.verified.holder, 1n] }) }).then(() => "would succeed", (e) => `reverts (${String(e.shortMessage ?? e.message).split("\n")[0]!.slice(0, 80)})`);
  out[url] = {
    sealDeployTx: { status: r1.status, block: Number(r1.blockNumber), contract: r1.contractAddress }, sealTransferTx: { status: r2.status, block: Number(r2.blockNumber) },
    circuitHolder: holder, holderIsSeal: holder.toLowerCase() === s.seal.toLowerCase(), sealCodeIsAfterlightSeal: keccak256(code) === sealCode.hash, pins,
    publisherRemoveIndexHtml: { atBlockBeforeSeal: await sim(remove, before), now: await sim(remove, await c.getBlockNumber()) },
    publisherOverwriteIndexHtml: { atBlockBeforeSeal: await sim(overwrite, before), now: await sim(overwrite, await c.getBlockNumber()) }, publisherTransferCircuitNow: transfer,
  };
}
console.log(JSON.stringify(out, null, 1));
