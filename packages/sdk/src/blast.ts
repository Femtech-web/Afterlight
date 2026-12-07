// Blast's BlastExit (Ethereum): leaves are OpenZeppelin StandardMerkleTree entries of (account, eth, usd,
// keccak(redeemers)); the account or any listed redeemer may claim and is paid; roots are fixed in BLAST_TREES.
import { decodeFunctionResult, encodeFunctionData } from "viem";
import { HEADER_BYTES, bytesToHex, decodeBody, decodeHeader, findRecord, hexToBytes } from "@afterlight/core";
import {
  BLAST_EXIT, BLAST_EXIT_ABI, BLAST_TREES, CAPSULE_FORMAT, DAI, assertKnownBlastExit, blastTree, checkBlastCapsule, decodeRedeemerBody, treeIndexOf,
  type BlastCapsule,
} from "@afterlight/blast";
import type { Entitlement, EthReader, Hex, RecoveryAdapter } from "./adapter.ts";
import type { PackageReader } from "./package.ts";

interface BlastClaim {
  eth: bigint;
  usd: bigint;
  redeemers: Hex[];
  proof: Hex[];
  root: Hex;
  provenance?: BlastCapsule["from"];
}

const read = async <T>(eth: EthReader, to: Hex, fn: "claimed" | "roots" | "paused", args: unknown[] = []) =>
  decodeFunctionResult({ abi: BLAST_EXIT_ABI, functionName: fn, data: await eth.call(to, encodeFunctionData({ abi: BLAST_EXIT_ABI, functionName: fn, args: args as never })) }) as T;

function entitlement(contract: Hex, account: Hex, c: BlastClaim): Entitlement {
  return {
    adapter: "blast-exit-v1", chainId: 1, contract, account,
    assets: [{ symbol: "ETH", amount: c.eth }, { symbol: "DAI", amount: c.usd, token: DAI as Hex }],
    senders: [account, ...c.redeemers], payout: "sender", claim: c,
  };
}

async function accountEntitlements(pkg: PackageReader, address: Hex, onlySet?: string): Promise<Entitlement[]> {
  const acc = hexToBytes(address);
  const out: Entitlement[] = [];
  for (const set of pkg.manifest.claimSets) {
    if (onlySet && set.id !== onlySet) continue;
    assertKnownBlastExit(set.contract);
    const known = BLAST_TREES[set.id];
    if (!known || known.contract !== set.contract.toLowerCase()) throw new Error(`${set.id} is not one of Blast's claim sets`);
    const t = treeIndexOf(acc, known.partitionBits);
    const seg = set.segments.find((s) => s.tree === t);
    if (!seg) throw new Error(`${set.id}: no segment for tree ${t}`);
    const file = await pkg.read(seg.path);
    const h = decodeHeader(file);
    const records = decodeBody(await pkg.inflate(file.subarray(HEADER_BYTES), h.rawLength), h.leafCount, h.rawLength);
    const r = findRecord(records, acc);
    if (!r) continue;
    const { root, proof } = await blastTree(records, records.indexOf(r));
    if (root !== known.trees[t]![0]) throw new Error(`${seg.path} does not rebuild to Blast's root for tree ${t}`);
    out.push(entitlement(set.contract as Hex, bytesToHex(r.account) as Hex, {
      eth: r.a, usd: r.b, redeemers: r.list.map(bytesToHex) as Hex[], proof: proof as Hex[], root,
      provenance: { manifestSha256: pkg.manifestSha256, segment: seg.path, segmentSha256: seg.sha256 },
    }));
  }
  return out;
}

export const blastAdapter: RecoveryAdapter<PackageReader> = {
  id: "blast-exit-v1",
  contracts: Object.values(BLAST_EXIT).map((c) => ({ chainId: 1, address: (c as { address: string }).address.toLowerCase() as Hex })),

  // As account, then as an approved redeemer. The redeemer index only says where to look: each account it names is
  // proven from that account's own tree and kept only if the proven leaf lists `address` as a redeemer.
  async find(pkg, address) {
    const me = address.toLowerCase();
    const out = await accountEntitlements(pkg, me as Hex);
    for (const set of pkg.manifest.claimSets) {
      const idx = set.redeemerIndex?.find((f) => f.path.endsWith(`redeemers-${me[2]}.afi`));
      if (!idx) continue;
      const file = await pkg.read(idx.path);
      const map = decodeRedeemerBody(await pkg.inflate(file.subarray(8), 64 * 1024 * 1024), new DataView(file.buffer, file.byteOffset).getUint32(4));
      for (const acc of map.get(me.slice(2)) ?? []) {
        for (const e of await accountEntitlements(pkg, bytesToHex(acc) as Hex, set.id)) {
          if ((e.claim as BlastClaim).redeemers.some((r) => r.toLowerCase() === me)) out.push(e);
        }
      }
    }
    return out;
  },

  async status(eth, e) {
    const c = e.claim as BlastClaim;
    const [paused, rootOk, claimed] = await Promise.all([read<boolean>(eth, e.contract, "paused"), read<boolean>(eth, e.contract, "roots", [c.root]), read<boolean>(eth, e.contract, "claimed", [e.account])]);
    const reason = claimed ? "already claimed" : paused ? "BlastExit is paused" : !rootOk ? "root not accepted by BlastExit" : undefined;
    return { claimed, claimable: !reason, reason };
  },

  async transaction(e) {
    const c = e.claim as BlastClaim;
    return { chainId: 1, to: e.contract, value: 0n, data: encodeFunctionData({ abi: BLAST_EXIT_ABI, functionName: "claim", args: [e.account, c.eth, c.usd, c.redeemers, c.proof, c.root] }) };
  },

  toCapsule(e): BlastCapsule {
    const c = e.claim as BlastClaim;
    if (!c.provenance) throw new Error("entitlement has no package provenance");
    const capsule: BlastCapsule = { format: CAPSULE_FORMAT, adapter: "blast-exit-v1", chainId: 1, contract: e.contract, account: e.account, ethWei: c.eth.toString(), daiWei: c.usd.toString(), redeemers: c.redeemers, proof: c.proof, root: c.root, from: c.provenance };
    checkBlastCapsule(capsule);
    return capsule;
  },

  fromCapsule(raw) {
    const c = raw as BlastCapsule;
    checkBlastCapsule(c);
    return entitlement(c.contract, c.account.toLowerCase() as Hex, { eth: BigInt(c.ethWei), usd: BigInt(c.daiWei), redeemers: c.redeemers, proof: c.proof, root: c.root, provenance: c.from });
  },
};
