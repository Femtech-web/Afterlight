// A minimal wallet integration with the Afterlight SDK, as a wallet would run it for its user's address:
// discover what is claimable, verify it against Ethereum, prepare the unsigned transaction, save a capsule, and
// check the transaction before handing it to the signer. Nothing is signed or sent. Node 22, no install.
//   node examples/wallet-integration.mjs <package folder> <address> [ethereum rpc url]
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { assess, blastAdapter, checkClaimTx, discover, openPackage } from "../sdk/afterlight-sdk.mjs";

const [dir, address, url = "https://ethereum-rpc.publicnode.com"] = process.argv.slice(2);
if (!dir || !/^0x[0-9a-fA-F]{40}$/.test(address ?? "")) {
  console.error("usage: node examples/wallet-integration.mjs <package folder> <address> [ethereum rpc url]");
  process.exit(1);
}

// The Ethereum reader the SDK needs: chainId, eth_call (from a sender) and getCode.
async function rpc(method, params) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw Object.assign(new Error(j.error.message), { data: j.error.data });
  return j.result;
}
const eth = {
  chainId: async () => Number(await rpc("eth_chainId", [])),
  call: (to, data, from) => rpc("eth_call", [{ to, data, ...(from ? { from } : {}) }, "latest"]),
  getCode: (a) => rpc("eth_getCode", [a, "latest"]),
};

// Any copy of the package works; openPackage checks every file against the manifest's SHA-256.
const pkg = await openPackage(
  async (path) => new Uint8Array(await readFile(join(dir, path))),
  async (gz, max) => new Uint8Array(gunzipSync(gz, { maxOutputLength: max })),
);

const [result] = await discover(blastAdapter, pkg, [address], eth);
if (result.error) throw new Error(result.error);
if (!result.found.length) {
  console.log(`No entitlement for ${address} in package ${pkg.manifestSha256}.`);
  process.exit(0);
}
for (const { entitlement, role, status } of result.found) {
  const sender = role === "account" ? entitlement.account : address;
  const a = await assess(blastAdapter, entitlement, eth, sender);
  const capsule = blastAdapter.toCapsule(entitlement);
  const check = checkClaimTx(a.transaction, sender);
  console.log(JSON.stringify({
    package: pkg.manifestSha256, account: entitlement.account, role,
    assets: entitlement.assets.map((x) => `${x.amount} wei ${x.symbol}`),
    status, simulation: a.simulation,
    unsignedTransaction: { chainId: a.transaction.chainId, to: a.transaction.to, value: "0", data: `${a.transaction.data.slice(0, 74)}…` },
    checkBeforeSigning: check.ok ? "ok" : check.problems,
    capsuleBytes: JSON.stringify(capsule).length,
  }, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 1));
}
