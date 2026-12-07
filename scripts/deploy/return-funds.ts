// Return everything left on the publisher to the user's address once no funded operation remains: BEM on X Layer and
// BSC first, then each chain's native balance (OKB, BNB, ETH) swept to zero. Legacy-priced transactions make the
// fee exact; X Layer's L1 data fee is read from its GasPriceOracle and subtracted too. Without --i-approve-return it
// only prints the plan.
//   node --import tsx scripts/deploy/return-funds.ts --to 0x… [--i-approve-return]
import { readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, getAddress, http, parseAbi, serializeTransaction, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const i = process.argv.indexOf("--to");
const to = getAddress(process.argv[i + 1] ?? "");
const send = process.argv.includes("--i-approve-return");
const account = privateKeyToAccount(JSON.parse(readFileSync(".secrets/publisher.json", "utf8")).privateKey as Hex);
const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)", "function transfer(address, uint256) returns (bool)"]);
const oracle = parseAbi(["function getL1Fee(bytes) view returns (uint256)"]);
const CHAINS = [
  { name: "X Layer", id: 196, rpc: "https://rpc.xlayer.tech", native: "OKB", bem: "0x60e62Efa9405d6873C5deaBD4E6CC91c25363952", l1Fee: true },
  { name: "BSC", id: 56, rpc: "https://bsc-dataseed.binance.org", native: "BNB", bem: "0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a", l1Fee: false },
  { name: "Ethereum", id: 1, rpc: "https://ethereum-rpc.publicnode.com", native: "ETH", bem: null, l1Fee: false },
] as const;

const fmt = (v: bigint, d = 18) => (Number(v) / 10 ** d).toFixed(9);
const results: Record<string, unknown>[] = [];
for (const c of CHAINS) {
  const client = createPublicClient({ transport: http(c.rpc, { retryCount: 6, retryDelay: 2000 }) }) as PublicClient;
  const wallet = createWalletClient({ account, transport: http(c.rpc) });
  const base = await client.getGasPrice();
  const gasPrice = c.id === 1 ? (base * 3n) / 2n : base;
  const txs: { what: string; hash?: Hex; amount: string }[] = [];
  const sendTx = async (what: string, tx: { to: Hex; data?: Hex; value?: bigint; gas: bigint }, amount: string) => {
    await client.call({ account: account.address, ...tx, gasPrice });
    if (!send) return void txs.push({ what, amount });
    const hash = await wallet.sendTransaction({ chain: null, ...tx, gasPrice, type: "legacy" });
    const r = await client.waitForTransactionReceipt({ hash, timeout: 300_000 });
    if (r.status !== "success") throw new Error(`${c.name} ${what} reverted: ${hash}`);
    txs.push({ what, hash, amount });
  };
  if (c.bem) {
    const bal = await client.readContract({ address: c.bem, abi: erc20, functionName: "balanceOf", args: [account.address] });
    if (bal > 0n) {
      const data = encodeFunctionData({ abi: erc20, functionName: "transfer", args: [to, bal] });
      const gas = await client.estimateGas({ account: account.address, to: c.bem, data });
      const d = await client.readContract({ address: c.bem, abi: erc20, functionName: "decimals" });
      await sendTx("BEM", { to: c.bem, data, gas }, `${fmt(bal, d)} BEM`);
    }
  }
  const balance = await client.getBalance({ address: account.address });
  let fee = 21_000n * gasPrice;
  if (c.l1Fee) {
    const unsigned = serializeTransaction({ chainId: c.id, to, value: balance, gas: 21_000n, gasPrice, nonce: await client.getTransactionCount({ address: account.address }), type: "legacy" });
    fee += 2n * (await client.readContract({ address: "0x420000000000000000000000000000000000000F", abi: oracle, functionName: "getL1Fee", args: [unsigned] }));
  }
  if (balance > fee) await sendTx(c.native, { to, value: balance - fee, gas: 21_000n }, `${fmt(balance - fee)} ${c.native}`);
  results.push({ chain: c.name, txs, left: send ? fmt(await client.getBalance({ address: account.address })) + ` ${c.native}` : undefined });
}
const out = { at: new Date().toISOString(), from: account.address, to, sent: send, results };
if (send) writeFileSync("deployments/funds-returned.json", JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify(out, null, 1));
