// Turns what the publisher holds into what the X Layer deploy needs: BEM (bought on PancakeSwap v3 on BNB Chain,
// bridged by TapeOut's LayerZero adapter) and OKB (bridged by Relay). Every transaction is simulated before it is sent
// and every amount has a hard cap or minimum. The key is read from .secrets/publisher.json and never printed.
//   node --import tsx scripts/deploy/fund-publisher.ts status
//   node --import tsx scripts/deploy/fund-publisher.ts relay <eth:eth|eth:usdt|bsc:bnb> <bsc|xlayer> <amount|all>
//   node --import tsx scripts/deploy/fund-publisher.ts bem [--fork]
// --fork: against a local BNB Chain fork (funds the publisher there; does not wait for X Layer arrival).
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, pad, parseAbi, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const args = process.argv.slice(2);
const step = args[0];
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1]! : d; };
const fork = args.includes("--fork");
const BSC_RPC = opt("bsc-rpc", fork ? "http://127.0.0.1:8561" : "https://bsc-dataseed.binance.org")!;
const XLAYER_RPC = "https://xlayerrpc.okx.com";
const ETH_RPC = "https://ethereum-rpc.publicnode.com";

const account = privateKeyToAccount(JSON.parse(readFileSync(".secrets/publisher.json", "utf8")).privateKey as Hex);
const ME = account.address;
const bsc = createPublicClient({ transport: http(BSC_RPC, { timeout: 60_000 }), cacheTime: 0 });
const bscWallet = createWalletClient({ account, transport: http(BSC_RPC, { timeout: 60_000 }) });
const xlayer = createPublicClient({ transport: http(XLAYER_RPC, { timeout: 60_000 }) });
const eth = createPublicClient({ transport: http(ETH_RPC, { timeout: 60_000 }), cacheTime: 0 });
const ethWallet = createWalletClient({ account, transport: http(ETH_RPC, { timeout: 60_000 }) });

const WBNB = "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c";
const BEM_BSC = "0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a";
const BEM_XLAYER = "0x60e62Efa9405d6873C5deaBD4E6CC91c25363952";
const ADAPTER = "0xa84b8d3893de6e9922f2b29be1e1b115845f5e72";
const ROUTER = "0x13f4EA83D0bd40E75C8222255bc855a974568Dd4";
const QUOTER = "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997";
const POOL_FEE = 10_000;
const XLAYER_EID = 30274;
const RELAY_RECEIVERS = ["0x4cd00e387622c35bddb9b4c962c136462338bc31"];

// BEM has 8 decimals and moves over LayerZero in multiples of 100 units; the bridge keeps 0.5%.
const BRIDGE_BEM = 11_300_000n; // 0.113 BEM sent
const ARRIVE_MIN = (BRIDGE_BEM * 995n) / 1000n / 100n * 100n; // at least 0.112435 arrives; 0.11 is needed
const CAP = { swapBnb: 4n * 10n ** 15n, lzFeeBnb: 6n * 10n ** 15n, gasReserveBnb: 4n * 10n ** 14n };

const abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address, uint256) returns (bool)",
  "function allowance(address, address) view returns (uint256)",
  "function quoteExactOutputSingle((address tokenIn, address tokenOut, uint256 amount, uint24 fee, uint160 sqrtPriceLimitX96)) returns (uint256 amountIn, uint160, uint32, uint256)",
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256)",
  "function quoteSend((uint32 dstEid, bytes32 to, uint256 amountLD, uint256 minAmountLD, bytes extraOptions, bytes composeMsg, bytes oftCmd), bool) view returns ((uint256 nativeFee, uint256 lzTokenFee))",
  "function send((uint32 dstEid, bytes32 to, uint256 amountLD, uint256 minAmountLD, bytes extraOptions, bytes composeMsg, bytes oftCmd), (uint256 nativeFee, uint256 lzTokenFee), address) payable",
  "function peers(uint32) view returns (bytes32)",
]);

const fmt = (v: bigint, d: number) => (Number(v) / 10 ** d).toFixed(Math.min(d, 6));
const NATIVE = "0x0000000000000000000000000000000000000000";
const SOURCES = {
  "eth:eth": { chainId: 1, token: NATIVE, decimals: 18, client: eth, wallet: ethWallet, reserve: 10n ** 14n },
  "eth:usdt": { chainId: 1, token: "0xdAC17F958D2ee523a2206206994597C13D831ec7", decimals: 6, client: eth, wallet: ethWallet, reserve: 0n },
  "bsc:bnb": { chainId: 56, token: NATIVE, decimals: 18, client: bsc, wallet: bscWallet, reserve: CAP.gasReserveBnb },
} as const;
const DESTS = { bsc: { chainId: 56, client: bsc }, xlayer: { chainId: 196, client: xlayer } } as const;

async function sendBsc(to: Hex, data: Hex, value = 0n, what = "") {
  await bsc.call({ account: ME, to, data, value });
  const hash = await bscWallet.sendTransaction({ chain: null, to, data, value });
  const r = await bsc.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (r.status !== "success") throw new Error(`${what} reverted: ${hash}`);
  console.log(`${what}: ${hash} (gas ${r.gasUsed})`);
  return hash;
}

async function status() {
  const [ethBal, usdt, bnb, bemBsc, okb, bemX] = await Promise.all([
    eth.getBalance({ address: ME }),
    eth.readContract({ address: SOURCES["eth:usdt"].token, abi, functionName: "balanceOf", args: [ME] }),
    bsc.getBalance({ address: ME }),
    bsc.readContract({ address: BEM_BSC, abi, functionName: "balanceOf", args: [ME] }),
    xlayer.getBalance({ address: ME }),
    xlayer.readContract({ address: BEM_XLAYER, abi, functionName: "balanceOf", args: [ME] }),
  ]);
  console.log(JSON.stringify({ publisher: ME, ethereum: { ETH: fmt(ethBal, 18), USDT: fmt(usdt, 6) }, bsc: { BNB: fmt(bnb, 18), BEM: fmt(bemBsc, 8) }, xlayer: { OKB: fmt(okb, 18), BEM: fmt(bemX, 8) } }));
  return { bnb, bemBsc, okb, bemX };
}

async function bem() {
  if (fork) await bsc.request({ method: "anvil_setBalance" as never, params: [ME, "0x5C2A2F3A9C8000"] as never });
  if ((await xlayer.readContract({ address: BEM_XLAYER, abi, functionName: "balanceOf", args: [ME] })) >= 11_000_000n && !fork) return console.log("publisher already holds 0.11 BEM on X Layer");
  const peer = await bsc.readContract({ address: ADAPTER, abi, functionName: "peers", args: [XLAYER_EID] });
  if (peer.toLowerCase() !== pad(BEM_XLAYER).toLowerCase()) throw new Error(`unexpected X Layer peer ${peer}`);

  let have = await bsc.readContract({ address: BEM_BSC, abi, functionName: "balanceOf", args: [ME] });
  if (have < BRIDGE_BEM) {
    const want = BRIDGE_BEM - have + 50_000n;
    const { result } = await bsc.simulateContract({ address: QUOTER, abi, functionName: "quoteExactOutputSingle", args: [{ tokenIn: WBNB, tokenOut: BEM_BSC, amount: want, fee: POOL_FEE, sqrtPriceLimitX96: 0n }] });
    const amountIn = (result[0] * 102n) / 100n;
    if (amountIn > CAP.swapBnb) throw new Error(`buying BEM would cost ${fmt(amountIn, 18)} BNB, above the cap`);
    await sendBsc(ROUTER, encodeFunctionData({ abi, functionName: "exactInputSingle", args: [{ tokenIn: WBNB, tokenOut: BEM_BSC, fee: POOL_FEE, recipient: ME, amountIn, amountOutMinimum: want, sqrtPriceLimitX96: 0n }] }), amountIn, `swap ${fmt(amountIn, 18)} BNB → ≥ ${fmt(want, 8)} BEM`);
    have = await bsc.readContract({ address: BEM_BSC, abi, functionName: "balanceOf", args: [ME] });
  }
  if ((await bsc.readContract({ address: BEM_BSC, abi, functionName: "allowance", args: [ME, ADAPTER] })) < BRIDGE_BEM) {
    await sendBsc(BEM_BSC, encodeFunctionData({ abi, functionName: "approve", args: [ADAPTER, BRIDGE_BEM] }), 0n, "approve exactly 0.113 BEM to TapeOut's adapter");
  }
  const p = { dstEid: XLAYER_EID, to: pad(ME), amountLD: BRIDGE_BEM, minAmountLD: ARRIVE_MIN, extraOptions: "0x" as Hex, composeMsg: "0x" as Hex, oftCmd: "0x" as Hex };
  const fee = await bsc.readContract({ address: ADAPTER, abi, functionName: "quoteSend", args: [p, false] });
  const value = (fee.nativeFee * 110n) / 100n;
  if (value > CAP.lzFeeBnb) throw new Error(`LayerZero fee ${fmt(value, 18)} BNB is above the cap`);
  await sendBsc(ADAPTER, encodeFunctionData({ abi, functionName: "send", args: [p, { nativeFee: value, lzTokenFee: 0n }, ME] }), value, `bridge 0.113 BEM to X Layer (fee ${fmt(fee.nativeFee, 18)} BNB, unused part refunded)`);
  if (fork) return;
  for (let i = 0; i < 60; i++) {
    const x = await xlayer.readContract({ address: BEM_XLAYER, abi, functionName: "balanceOf", args: [ME] });
    if (x >= ARRIVE_MIN) return console.log(`arrived on X Layer: ${fmt(x, 8)} BEM`);
    await new Promise((r) => setTimeout(r, 10_000));
  }
  console.log("not arrived after 10 minutes; LayerZero can take longer. Rerun `status` later.");
}

// Relay from Ethereum or BNB Chain to the publisher's own address on BNB Chain or X Layer, native coin out.
async function relay() {
  const src = SOURCES[args[1] as keyof typeof SOURCES];
  const dst = DESTS[args[2] as keyof typeof DESTS];
  if (!src || !dst) throw new Error("usage: relay <eth:eth|eth:usdt|bsc:bnb> <bsc|xlayer> <amount|all>");
  const held = src.token === NATIVE ? await src.client.getBalance({ address: ME }) : await src.client.readContract({ address: src.token, abi, functionName: "balanceOf", args: [ME] });
  const amount = args[3] === "all" ? held - src.reserve : BigInt(Math.round(Number(args[3]) * 10 ** src.decimals));
  if (amount <= 0n || amount > held - src.reserve) throw new Error(`asked for ${args[3]}, the publisher holds ${fmt(held, src.decimals)} (keeping ${fmt(src.reserve, src.decimals)} for gas)`);
  const before = await dst.client.getBalance({ address: ME });
  const q: any = await (await fetch("https://api.relay.link/quote", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ user: ME, recipient: ME, originChainId: src.chainId, destinationChainId: dst.chainId, originCurrency: src.token, destinationCurrency: NATIVE, amount: amount.toString(), tradeType: "EXACT_INPUT" }),
  })).json();
  const d = q.details;
  if (!d || d.currencyOut.currency.chainId !== dst.chainId || d.currencyOut.currency.address !== NATIVE) throw new Error(`unexpected Relay quote: ${JSON.stringify(q).slice(0, 300)}`);
  if (d.recipient && String(d.recipient).toLowerCase() !== ME.toLowerCase()) throw new Error(`Relay would pay ${d.recipient}, not the publisher`);
  if (Number(d.currencyOut.amountUsd) < 0.95 * Number(d.currencyIn.amountUsd)) throw new Error(`Relay would return $${d.currencyOut.amountUsd} for $${d.currencyIn.amountUsd}`);
  const items: { id: string; data: any }[] = q.steps.flatMap((s: any) => s.items.map((i: any) => ({ id: s.id, data: i.data })));
  // Only an exact approval of the input token to Relay's receiver, then the deposit to that receiver.
  for (const { id, data } of items) {
    if (data.chainId !== src.chainId) throw new Error(`Relay step ${id} is on chain ${data.chainId}`);
    if (id === "approve") {
      if (src.token === NATIVE || String(data.to).toLowerCase() !== src.token.toLowerCase()) throw new Error("unexpected approval target");
      const spender = `0x${String(data.data).slice(34, 74)}`.toLowerCase();
      if (!String(data.data).startsWith("0x095ea7b3") || !RELAY_RECEIVERS.includes(spender) || BigInt(`0x${String(data.data).slice(74, 138)}`) !== amount) throw new Error("unexpected approval");
    } else if (id === "deposit") {
      if (!RELAY_RECEIVERS.includes(String(data.to).toLowerCase()) || BigInt(data.value ?? 0) !== (src.token === NATIVE ? amount : 0n)) throw new Error(`unexpected Relay deposit ${JSON.stringify(data).slice(0, 200)}`);
    } else throw new Error(`unexpected Relay step ${id}`);
  }
  console.log(`Relay: ${d.currencyIn.amountFormatted} ${d.currencyIn.currency.symbol} → ${d.currencyOut.amountFormatted} ${d.currencyOut.currency.symbol} (chain ${dst.chainId})`);
  if (args.includes("--quote-only")) return;
  for (const { id, data } of items) {
    await src.client.call({ account: ME, to: data.to, data: data.data, value: BigInt(data.value ?? 0) });
    const hash = await src.wallet.sendTransaction({ chain: null, to: data.to, data: data.data, value: BigInt(data.value ?? 0) });
    const r = await src.client.waitForTransactionReceipt({ hash, timeout: 300_000 });
    if (r.status !== "success") throw new Error(`Relay ${id} reverted: ${hash}`);
    console.log(`Relay ${id}: ${hash}`);
  }
  for (let i = 0; i < 60; i++) {
    const now = await dst.client.getBalance({ address: ME });
    if (now > before) return console.log(`arrived on chain ${dst.chainId}: +${fmt(now - before, 18)}, now ${fmt(now, 18)}`);
    await new Promise((r) => setTimeout(r, 5_000));
  }
  console.log("not arrived after 5 minutes; rerun `status` later");
}

const run = { status, bem, relay }[step as "status"];
if (!run) {
  console.log("usage: fund-publisher.ts status | relay <eth:eth|eth:usdt|bsc:bnb> <bsc|xlayer> <amount|all> [--quote-only] | bem [--fork]");
  process.exit(1);
}
await run();
