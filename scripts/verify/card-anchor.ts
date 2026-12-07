// The recovery card anchored on Ethereum, checked from public data only: the anchor transaction through two Ethereum
// nodes (sender, recipient, value, success, calldata equal to the card's canonical JSON); the sender is the key that
// created processor #494 and deployed the seal on X Layer; every card value matches X Layer through two operators.
//   node --import tsx scripts/verify/card-anchor.ts [--card deployments/xlayer-card.json] [--anchor deployments/card-anchor.json]
import { readFileSync } from "node:fs";
import { createPublicClient, hexToBytes, http, parseAbi, sha256, toHex, type Hex } from "viem";
import { canonicalJson } from "@afterlight/core";

const arg = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1]! : d; };
const card = JSON.parse(readFileSync(arg("card", "deployments/xlayer-card.json"), "utf8"));
const anchor = JSON.parse(readFileSync(arg("anchor", "deployments/card-anchor.json"), "utf8")) as { hash: Hex };
const dep = JSON.parse(readFileSync("deployments/xlayer.json", "utf8"));
const cardHex = toHex(new TextEncoder().encode(canonicalJson(card)));
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const seal = parseAbi(["function container() view returns (address)", "function processor() view returns (address)", "function circuitId() view returns (uint256)", "function manifestSha256() view returns (bytes32)", "function lifeboat() view returns (address)", "function lifeboatSha256() view returns (bytes32)"]);
const cpu = parseAbi(["function ownerOf(uint256) view returns (address)"]);

const ethereum: Record<string, unknown> = {};
let publisher = "";
for (const url of ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"]) {
  const c = createPublicClient({ transport: http(url, { retryCount: 6, retryDelay: 2000 }) });
  const [tx, r] = await Promise.all([c.getTransaction({ hash: anchor.hash }), c.getTransactionReceipt({ hash: anchor.hash })]);
  publisher ||= tx.from;
  ethereum[url] = {
    block: Number(r.blockNumber), status: r.status, from: tx.from, selfTransaction: same(tx.from, tx.to ?? ""), value: tx.value.toString(),
    calldataIsCanonicalCard: tx.input === cardHex, calldataSha256: sha256(hexToBytes(tx.input)), feeEth: Number(r.gasUsed * r.effectiveGasPrice) / 1e18,
  };
}

const xlayer: Record<string, unknown> = {};
for (const url of ["https://rpc.xlayer.tech", "https://xlayer.drpc.org"]) {
  const c = createPublicClient({ transport: http(url, { retryCount: 6, retryDelay: 2000 }) });
  const senders = Object.fromEntries(await Promise.all((["processorTx", "mintTx", "sealDeployTx", "sealTransferTx"] as const).map(async (k) => [k, (await c.getTransaction({ hash: dep[k] })).from])));
  const pin = async (f: string) => String(await c.readContract({ address: card.seal, abi: seal, functionName: f as never }));
  const reader = Buffer.from((await c.getCode({ address: card.reader.dataContract }))!.slice(4), "hex");
  const checks = {
    holderIsSeal: same(await c.readContract({ address: card.processor, abi: cpu, functionName: "ownerOf", args: [BigInt(card.circuitId)] }), card.seal),
    sealPinsCard: same(await pin("manifestSha256"), card.manifestSha256) && same(await pin("lifeboat"), card.lifeboat) && same(await pin("lifeboatSha256"), card.lifeboatSha256)
      && same(await pin("processor"), card.processor) && same(await pin("container"), card.container) && (await pin("circuitId")) === card.circuitId,
    readerMatchesCard: reader.length === card.reader.bytes && sha256(reader) === card.reader.sha256,
  };
  xlayer[url] = { senders, anchorSenderCreatedProcessorAndSeal: Object.values(senders).every((s) => same(String(s), publisher)), ...checks };
}

const all = [...Object.values(ethereum), ...Object.values(xlayer)] as Record<string, unknown>[];
const ok = all.every((v) => Object.values(v).every((x) => typeof x !== "boolean" || x)) && Object.values(ethereum).every((v) => (v as { status: string }).status === "success");
console.log(JSON.stringify({ anchorTx: anchor.hash, cardSha256: sha256(cardHex), cardBytes: (cardHex.length - 2) / 2, publisher, ethereum, xlayer, ok }, null, 1));
