// Polygon zkEVM exits on the Agglayer bridge (Ethereum): anyone may send a claim and the leaf fixes who is paid. The
// archive is a set of preserved exits (personal capsules); the rollup exit proof is rebuilt from Ethereum each time.
import { ZKEVM, buildClaim, leafValue, smtRoot, type PreservedClaim } from "@afterlight/polygon-zkevm";
import { bytesToHex } from "@afterlight/core";
import type { Entitlement, EthReader, Hex, RecoveryAdapter } from "./adapter.ts";

const call = (eth: EthReader) => (to: string, data: Hex, from?: string) => eth.call(to as Hex, data, from as Hex | undefined);

function entitlement(p: PreservedClaim): Entitlement {
  const native = /^0x0{40}$/i.test(p.originToken) && p.originNetwork === 0;
  return {
    adapter: "polygon-zkevm-exit-v1", chainId: 1, contract: ZKEVM.bridge as Hex, account: p.destinationAddress.toLowerCase() as Hex,
    assets: [{ symbol: native ? "ETH" : "token", amount: BigInt(p.amount), ...(native ? {} : { token: p.originToken }) }],
    senders: "anyone", payout: p.destinationAddress, claim: p,
  };
}

export const zkevmAdapter: RecoveryAdapter<PreservedClaim[]> = {
  id: "polygon-zkevm-exit-v1",
  contracts: [{ chainId: 1, address: ZKEVM.bridge as Hex }],

  async find(preserved, address) {
    return preserved.filter((p) => p.destinationAddress.toLowerCase() === address.toLowerCase()).map((p) => zkevmAdapter.fromCapsule(p));
  },

  async status(eth, e) {
    const b = await buildClaim(e.claim as PreservedClaim, call(eth));
    const reason = b.claimed ? "already claimed" : !b.gerKnown ? "exit roots not known to Ethereum" : undefined;
    return { claimed: b.claimed, claimable: !reason, reason };
  },

  async transaction(e, eth) {
    const b = await buildClaim(e.claim as PreservedClaim, call(eth));
    return { chainId: 1, to: b.to, value: 0n, data: b.data };
  },

  toCapsule: (e) => e.claim,

  // Offline: the leaf and its proof must reach the local exit root recorded in the capsule; status() then requires
  // that root to be Ethereum's.
  fromCapsule(raw) {
    const p = raw as PreservedClaim;
    if (p.format !== "afterlight-zkevm-claim/1" || p.localProof.length !== 32) throw new Error("not a preserved zkEVM exit");
    if (bytesToHex(smtRoot(leafValue(p), p.localProof, p.depositCount)) !== p.localExitRoot.toLowerCase()) throw new Error("exit does not reach its local exit root");
    return entitlement(p);
  },
};
