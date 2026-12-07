// Blast and Polygon zkEVM through the same SDK entry point (recover), against Ethereum mainnet. Read-only.
// Usage: node --import tsx scripts/adapters/recover-both.ts [--package build/package]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { blastAdapter, openPackage, recover, zkevmAdapter, type EthReader, type Hex } from "@afterlight/sdk";

const pkgDir = process.argv.includes("--package") ? process.argv[process.argv.indexOf("--package") + 1]! : "build/package";
const RPCS = (process.env.ETH_RPC ?? "https://ethereum-rpc.publicnode.com,https://eth.drpc.org").split(",");
async function rpc(method: string, params: unknown[]) {
  let last: unknown;
  for (const url of RPCS) {
    try {
      const j: any = await (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
      if (j.error) throw Object.assign(new Error(j.error.message), { revert: !!j.error.data });
      return j.result;
    } catch (e) {
      if ((e as { revert?: boolean }).revert) throw e;
      last = e;
    }
  }
  throw new Error(String(last));
}
const eth: EthReader = {
  chainId: async () => Number(await rpc("eth_chainId", [])),
  call: (to, data, from) => rpc("eth_call", [{ to, data, ...(from ? { from } : {}) }, "latest"]),
  getCode: (address) => rpc("eth_getCode", [address, "latest"]),
};
const inflate = async (gz: Uint8Array, max: number) => new Uint8Array(inflateRawSync(gz.subarray(10, gz.length - 8), { maxOutputLength: max }));

const pkg = await openPackage(async (p) => new Uint8Array(readFileSync(join(pkgDir, p))), inflate);
const safe = "0x007fee34d1095c8b6be44a9030bf6305ea366848" as Hex;
const owner = (await blastAdapter.find(pkg, safe))[0]!.senders[1] as Hex;
const preserved = JSON.parse(readFileSync("docs/results/zkevm/preserved-0x0f4a.json", "utf8"));
const zkAddr = preserved[0].destinationAddress as Hex;
const show = (xs: Awaited<ReturnType<typeof recover>>) => xs.map((a) => "refused" in a ? a : ({
  adapter: a.entitlement.adapter, account: a.entitlement.account, assets: a.entitlement.assets.map((x) => `${x.amount} ${x.symbol}`),
  senders: a.entitlement.senders, payout: a.entitlement.payout, status: a.status, sender: a.sender, simulation: a.simulation,
  transaction: { chainId: a.transaction.chainId, to: a.transaction.to, value: "0", dataBytes: (a.transaction.data.length - 2) / 2 },
}));
const results = {
  at: new Date().toISOString(),
  blastFromAccount: show(await recover(blastAdapter, pkg, safe, eth)),
  blastFromRedeemer: show(await recover(blastAdapter, pkg, safe, eth, owner)),
  blastFromStranger: show(await recover(blastAdapter, pkg, safe, eth, "0x000000000000000000000000000000000000dEaD")),
  zkevm: show(await recover(zkevmAdapter, preserved, zkAddr, eth)),
  zkevmFromThirdParty: show(await recover(zkevmAdapter, preserved, zkAddr, eth, "0x000000000000000000000000000000000000dEaD")),
  blastCapsuleRoundTrip: show([await (await import("@afterlight/sdk")).assess(blastAdapter, blastAdapter.fromCapsule(blastAdapter.toCapsule((await blastAdapter.find(pkg, safe))[0]!)), eth)]),
};
mkdirSync("docs/results/adapters", { recursive: true });
writeFileSync("docs/results/adapters/recover-both.json", JSON.stringify(results, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 1));
for (const [k, v] of Object.entries(results)) if (Array.isArray(v)) console.log(k, v.map((a) => ("refused" in a ? `refused: ${a.refused}` : `${a.status.claimable ? "claimable" : a.status.reason} · simulation ${a.simulation.ok ? "ok" : a.simulation.reason}`)).join("; "));
