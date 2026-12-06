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

// Status reads ask two independent providers; if both answer and disagree, nothing is shown as fact.
async function view(to: string, data: Hex): Promise<Hex> {
  const answers = await Promise.allSettled(ETH_RPCS.slice(0, 2).map((u) => rpc<Hex>("eth_call", [{ to, data }, "latest"], [u])));
  const ok = answers.filter((a): a is PromiseFulfilledResult<Hex> => a.status === "fulfilled").map((a) => a.value);
  if (ok.length === 2 && ok[0] !== ok[1]) throw new Error("Ethereum providers disagree; try again later");
  if (ok.length) return ok[0]!;
  return rpc<Hex>("eth_call", [{ to, data }, "latest"], ETH_RPCS.slice(2));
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

export async function connectWallet(): Promise<Hex> {
  const w = wallet();
  if (!w) throw new Error("No browser wallet found.");
  const [from] = (await w.request({ method: "eth_requestAccounts" })) as Hex[];
  if (!from) throw new Error("The wallet returned no account.");
  return from.toLowerCase() as Hex;
}

// Sends only on Ethereum mainnet, only the given calldata to the given contract, with no value.
export async function sendWithWallet(from: Hex, contract: string, data: Hex): Promise<Hex> {
  const w = wallet()!;
  if ((await w.request({ method: "eth_chainId" })) !== "0x1") {
    await w.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x1" }] });
    if ((await w.request({ method: "eth_chainId" })) !== "0x1") throw new Error("The wallet is not on Ethereum mainnet; nothing was sent.");
  }
  return (await w.request({ method: "eth_sendTransaction", params: [{ from, to: contract, data, value: "0x0" }] })) as Hex;
}

export async function waitForReceipt(hash: Hex, timeoutMs = 600_000): Promise<{ status: "success" | "reverted"; block: number }> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const r = await rpc<{ status: Hex; blockNumber: Hex } | null>("eth_getTransactionReceipt", [hash]).catch(() => null);
    if (r) return { status: r.status === "0x1" ? "success" : "reverted", block: Number(r.blockNumber) };
    await new Promise((res) => setTimeout(res, 4000));
  }
  throw new Error("No receipt yet; check the transaction in your wallet or a block explorer.");
}

export async function walletAccount(): Promise<Hex | null> {
  const w = wallet();
  if (!w) return null;
  const accounts = (await w.request({ method: "eth_accounts" })) as Hex[];
  return accounts[0] ?? null;
}
