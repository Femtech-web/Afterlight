// Prints the two unsigned BNB Chain transactions that move BEM to X Layer through TapeOut's LayerZero adapter, with a
// live fee quote. Nothing is signed or sent; sign them in your own wallet. Read-only calls go to a public BSC RPC.
//   node --import tsx scripts/deploy/bem-bridge-plan.ts --to 0xRecipientOnXLayer --refund 0xYourBnbChainAddress [--amount 0.13]
import { createPublicClient, encodeFunctionData, http, pad, parseAbi, type Hex } from "viem";

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1]! : d; };
const to = opt("to") as Hex;
const refund = opt("refund") as Hex;
if (!/^0x[0-9a-fA-F]{40}$/.test(to ?? "") || !/^0x[0-9a-fA-F]{40}$/.test(refund ?? "")) throw new Error("--to 0x… (X Layer recipient) and --refund 0x… (your BNB Chain address) are required");
const BEM = "0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a";
const ADAPTER = "0xa84b8d3893de6e9922f2b29be1e1b115845f5e72";
const XLAYER_EID = 30274;
const amount = BigInt(Math.round(Number(opt("amount", "0.13")) * 1e6)) * 100n;
const minAmount = (amount * 995n) / 1000n / 100n * 100n;

const abi = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function quoteSend((uint32 dstEid, bytes32 to, uint256 amountLD, uint256 minAmountLD, bytes extraOptions, bytes composeMsg, bytes oftCmd) p, bool payInLzToken) view returns ((uint256 nativeFee, uint256 lzTokenFee))",
  "function send((uint32 dstEid, bytes32 to, uint256 amountLD, uint256 minAmountLD, bytes extraOptions, bytes composeMsg, bytes oftCmd) p, (uint256 nativeFee, uint256 lzTokenFee) fee, address refundAddress) payable",
  "function peers(uint32) view returns (bytes32)",
]);
const bsc = createPublicClient({ transport: http("https://bsc-dataseed.binance.org") });
const peer = await bsc.readContract({ address: ADAPTER, abi, functionName: "peers", args: [XLAYER_EID] });
if (peer.toLowerCase() !== pad("0x60e62Efa9405d6873C5deaBD4E6CC91c25363952").toLowerCase()) throw new Error(`unexpected X Layer peer ${peer}`);
const p = { dstEid: XLAYER_EID, to: pad(to), amountLD: amount, minAmountLD: minAmount, extraOptions: "0x" as Hex, composeMsg: "0x" as Hex, oftCmd: "0x" as Hex };
const fee = await bsc.readContract({ address: ADAPTER, abi, functionName: "quoteSend", args: [p, false] });
const nativeFee = (fee.nativeFee * 110n) / 100n;
console.log(JSON.stringify({
  note: `Send ${Number(amount) / 1e8} BEM from BNB Chain to ${to} on X Layer; at least ${Number(minAmount) / 1e8} BEM arrives (0.5% bridge fee). Sign both from ${refund}, the wallet that holds the BEM; any unused LayerZero fee is refunded to it, so it must be able to receive BNB.`,
  transactions: [
    { step: 1, chainId: 56, to: BEM, value: "0", data: encodeFunctionData({ abi, functionName: "approve", args: [ADAPTER, amount] }), what: "approve exactly this amount to TapeOut's BEM adapter" },
    { step: 2, chainId: 56, to: ADAPTER, value: nativeFee.toString(), valueBNB: Number(nativeFee) / 1e18, what: "bridge (LayerZero fee quoted now, +10% headroom, refunded if unused)",
      data: encodeFunctionData({ abi, functionName: "send", args: [p, { nativeFee, lzTokenFee: 0n }, refund] }) },
  ],
}, null, 1));
