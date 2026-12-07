// Anchor the recovery card on Ethereum: one transaction from the publisher to itself, value 0, whose calldata is the
// card's canonical JSON, so anyone can later read the card from Ethereum with any node and compare it with copies
// elsewhere. Without --i-approve-anchor it only builds, simulates and prices the transaction. --max-cost-eth caps the
// fee so the transaction can never cost more than the approved amount (it waits for a low enough base fee instead).
//   node --import tsx scripts/deploy/anchor-card.ts [--card deployments/xlayer-card.json] [--rpc URL] [--max-cost-eth N] [--i-approve-anchor]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseEther, toHex, type Hex } from "viem";
import { mainnet } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { canonicalJson } from "@afterlight/core";

const arg = (n: string, d?: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1]! : d; };
const cardFile = arg("card", "deployments/xlayer-card.json")!;
if (!existsSync(cardFile)) throw new Error(`${cardFile} not found: seal and run the card step first`);
const card = JSON.parse(readFileSync(cardFile, "utf8"));
if (!card.seal) throw new Error("the card names no seal; anchor only the sealed release's card");
const bytes = new TextEncoder().encode(canonicalJson(card));
const data = toHex(bytes);
const account = privateKeyToAccount(JSON.parse(readFileSync(".secrets/publisher.json", "utf8")).privateKey as Hex);
const transport = http(arg("rpc", "https://ethereum-rpc.publicnode.com"));
const client = createPublicClient({ chain: mainnet, transport });
const tx = { account, to: account.address, value: 0n, data } as const;
const [gas, fees, balance] = await Promise.all([client.estimateGas(tx), client.estimateFeesPerGas(), client.getBalance({ address: account.address })]);
const capEth = arg("max-cost-eth");
const maxFeePerGas = capEth ? [fees.maxFeePerGas, parseEther(capEth) / gas].reduce((a, b) => (a < b ? a : b)) : fees.maxFeePerGas;
const maxPriorityFeePerGas = fees.maxPriorityFeePerGas < maxFeePerGas ? fees.maxPriorityFeePerGas : maxFeePerGas;
const cost = gas * maxFeePerGas;
const plan = { from: account.address, to: account.address, value: "0", cardBytes: bytes.length, gas: gas.toString(), maxFeePerGasGwei: Number(maxFeePerGas) / 1e9, maxCostEth: Number(cost) / 1e18, balanceEth: Number(balance) / 1e18, seal: card.seal, manifestSha256: card.manifestSha256 };
console.log(JSON.stringify(plan, null, 1));
if (!process.argv.includes("--i-approve-anchor")) { console.log("simulated only; rerun with --i-approve-anchor to send"); process.exit(0); }
if (balance < cost) throw new Error("not enough ETH on the publisher for the anchor");
const hash = await createWalletClient({ chain: mainnet, transport }).sendTransaction({ ...tx, gas, maxFeePerGas, maxPriorityFeePerGas });
writeFileSync("deployments/card-anchor.json", JSON.stringify({ ...plan, hash, status: "pending" }, null, 1));
console.log(`sent ${hash}; waiting for inclusion`);
const r = await client.waitForTransactionReceipt({ hash, timeout: 3_600_000 });
writeFileSync("deployments/card-anchor.json", JSON.stringify({ ...plan, hash, block: Number(r.blockNumber), status: r.status }, null, 1));
console.log(`anchored in block ${r.blockNumber}: ${hash}`);
