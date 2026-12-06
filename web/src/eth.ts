import { decodeErrorResult, decodeFunctionResult, encodeFunctionData, type Hex } from "viem";
import { BLAST_EXIT_ABI } from "@afterlight/blast";
import type { Claim } from "./data.ts";

export const ETH_RPCS = ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://1rpc.io/eth", "https://cloudflare-eth.com"];
const ERC20_BALANCE = "0x70a08231";

async function rpc<T>(method: string, params: unknown[], rpcs = ETH_RPCS): Promise<T> {
  let last: unknown;
  for (const url of rpcs) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const j = await r.json();
      if (j.error) {
        if (method === "eth_call" && j.error.data) return Promise.reject(Object.assign(new Error(j.error.message), { revertData: j.error.data }));
        throw new Error(j.error.message);
      }
      return j.result as T;
    } catch (e) {
      if ((e as { revertData?: string }).revertData) throw e;
      last = e;
    }
  }
  throw new Error(`Ethereum RPC failed: ${String(last)}`);
}

export function claimArgs(c: Claim) {
  return [
    `0x${Array.from(c.record.account, (b) => b.toString(16).padStart(2, "0")).join("")}` as Hex,
    c.record.a,
    c.record.b,
    c.record.list.map((x) => `0x${Array.from(x, (b) => b.toString(16).padStart(2, "0")).join("")}` as Hex),
    c.proof,
    c.root,
  ] as const;
}

export function claimCalldata(c: Claim): Hex {
  return encodeFunctionData({ abi: BLAST_EXIT_ABI, functionName: "claim", args: claimArgs(c) });
}

async function view(to: string, data: Hex): Promise<Hex> {
  return rpc<Hex>("eth_call", [{ to, data }, "latest"]);
}

export async function isClaimed(contract: string, account: Hex): Promise<boolean> {
  const data = encodeFunctionData({ abi: BLAST_EXIT_ABI, functionName: "claimed", args: [account] });
  return decodeFunctionResult({ abi: BLAST_EXIT_ABI, functionName: "claimed", data: await view(contract, data) });
}

export async function isRootAccepted(contract: string, root: Hex): Promise<boolean> {
  const data = encodeFunctionData({ abi: BLAST_EXIT_ABI, functionName: "roots", args: [root] });
  return decodeFunctionResult({ abi: BLAST_EXIT_ABI, functionName: "roots", data: await view(contract, data) });
}

export async function contractHoldings(contract: string, dai: string): Promise<{ eth: bigint; dai: bigint; block: number }> {
  const [eth, d, block] = await Promise.all([
    rpc<Hex>("eth_getBalance", [contract, "latest"]),
    view(dai, `${ERC20_BALANCE}${contract.slice(2).toLowerCase().padStart(64, "0")}` as Hex),
    rpc<Hex>("eth_blockNumber", []),
  ]);
  return { eth: BigInt(eth), dai: BigInt(d), block: Number(block) };
}

export type Simulation = { ok: true } | { ok: false; error: string };

// eth_call of claim() as if sent by `from`. Nothing is signed or sent.
export async function simulateClaim(contract: string, from: Hex, data: Hex): Promise<Simulation> {
  try {
    await rpc("eth_call", [{ from, to: contract, data }, "latest"]);
    return { ok: true };
  } catch (e) {
    const revert = (e as { revertData?: Hex }).revertData;
    if (revert && revert.length >= 10) {
      try {
        return { ok: false, error: decodeErrorResult({ abi: BLAST_EXIT_ABI, data: revert }).errorName };
      } catch {
        return { ok: false, error: revert.slice(0, 10) };
      }
    }
    return { ok: false, error: String((e as Error).message) };
  }
}

interface Eip1193 {
  request(a: { method: string; params?: unknown[] }): Promise<unknown>;
}

export function wallet(): Eip1193 | null {
  return (globalThis as { ethereum?: Eip1193 }).ethereum ?? null;
}

export async function sendWithWallet(contract: string, data: Hex): Promise<{ from: Hex; hash: Hex }> {
  const w = wallet();
  if (!w) throw new Error("No browser wallet found.");
  const [from] = (await w.request({ method: "eth_requestAccounts" })) as Hex[];
  if (!from) throw new Error("The wallet returned no account.");
  const chainId = (await w.request({ method: "eth_chainId" })) as string;
  if (chainId !== "0x1") await w.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x1" }] });
  const hash = (await w.request({ method: "eth_sendTransaction", params: [{ from, to: contract, data, value: "0x0" }] })) as Hex;
  return { from, hash };
}

export async function walletAccount(): Promise<Hex | null> {
  const w = wallet();
  if (!w) return null;
  const accounts = (await w.request({ method: "eth_accounts" })) as Hex[];
  return accounts[0] ?? null;
}
