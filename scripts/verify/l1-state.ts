// Pin BlastExit's on-chain state at one Ethereum block: roots accepted, authority, paused, implementations, balances.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, http, fallback, erc20Abi, formatEther } from "viem";
import { mainnet } from "viem/chains";
import { BLAST_EXIT, BLAST_EXIT_ABI, DAI } from "@afterlight/blast";

const raw = process.argv[2] ?? "archive/raw/blast-2026-12-05";
const client = createPublicClient({
  chain: mainnet,
  transport: fallback([http("https://ethereum-rpc.publicnode.com"), http("https://eth.drpc.org"), http("https://1rpc.io/eth")]),
});
const blockNumber = await client.getBlockNumber();
const block = await client.getBlock({ blockNumber });
const IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const out: Record<string, unknown> = { chainId: 1, blockNumber: Number(blockNumber), blockHash: block.hash, timestamp: new Date(Number(block.timestamp) * 1000).toISOString(), contracts: {} };
for (const c of Object.values(BLAST_EXIT)) {
  const manifest = JSON.parse(readFileSync(join(raw, c.id, "manifest.json"), "utf8"));
  const address = c.address as `0x${string}`;
  const accepted = await client.multicall({
    blockNumber,
    contracts: manifest.trees.map((t: { root: `0x${string}` }) => ({ address, abi: BLAST_EXIT_ABI, functionName: "roots", args: [t.root] })),
    allowFailure: false,
  });
  const [authority, paused] = await Promise.all([
    client.readContract({ address, abi: BLAST_EXIT_ABI, functionName: "authority", blockNumber }),
    client.readContract({ address, abi: BLAST_EXIT_ABI, functionName: "paused", blockNumber }),
  ]);
  const implementation = `0x${(await client.getStorageAt({ address, slot: IMPL_SLOT, blockNumber }))!.slice(26)}`;
  const eth = await client.getBalance({ address, blockNumber });
  const dai = await client.readContract({ address: DAI, abi: erc20Abi, functionName: "balanceOf", args: [address], blockNumber });
  (out.contracts as Record<string, unknown>)[c.id] = {
    address, implementation, authority, paused,
    rootsAccepted: (accepted as boolean[]).filter(Boolean).length, roots: manifest.trees.length,
    ethBalance: formatEther(eth), daiBalance: formatEther(dai),
  };
}
console.log(JSON.stringify(out, null, 1));
