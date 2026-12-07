import {
  type Bytes,
  type ClaimSet,
  type LeafRecord,
  type StandardTree,
  HEADER_BYTES,
  buildStandardTree,
  bytesToHex,
  concat,
  decodeBody,
  decodeHeader,
  equal,
  findRecord,
  hexToBytes,
  keccak256,
  nodeIndexOf,
  proofFor,
  rootFromProof,
  uint256,
} from "@afterlight/core";
import type { ClaimStatus, Entitlement, EthReader, Hex, PackageReader, RecoveryAdapter } from "@afterlight/sdk";
import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";

export const ADAPTER_ID = "merkle-distributor-v1";
export const CAPSULE_FORMAT = "afterlight-capsule/merkle-distributor-v1";
const MAX_BODY = 64 << 20;
const MAX_PROOF = 64;

const abi = parseAbi([
  "function claim(uint256 index, address account, uint256 amount, bytes32[] merkleProof)",
  "function isClaimed(uint256 index) view returns (bool)",
  "function merkleRoot() view returns (bytes32)",
  "function token() view returns (address)",
  "function balanceOf(address owner) view returns (uint256)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
]);

/** Trusted inputs: never taken from the archive or a capsule. Without `root`, the root is checked on chain in `status`. */
export interface DistributorConfig {
  chainId: number;
  contract: Hex;
  root?: Hex;
}

/** `Entitlement.claim` for this adapter. */
export interface DistributorClaim {
  root: Hex;
  index: bigint;
  amount: bigint;
  proof: Hex[];
}

export interface DistributorCapsule {
  format: typeof CAPSULE_FORMAT;
  chainId: number;
  contract: Hex;
  token: Hex;
  symbol: string;
  account: Hex;
  index: string;
  amount: string;
  root: Hex;
  proof: Hex[];
}

interface Loaded {
  records: LeafRecord[];
  tree: StandardTree;
  root: Hex;
}

/** keccak256(abi.encodePacked(uint256 index, address account, uint256 amount)) */
export const leafHash = (index: bigint, account: Bytes, amount: bigint): Bytes => keccak256(concat(uint256(index), account, uint256(amount)));

const lower = <T extends string>(s: T) => s.toLowerCase() as T;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;
const UINT = /^(0|[1-9][0-9]{0,77})$/;

function address(v: unknown, what: string): Hex {
  if (typeof v !== "string" || !ADDRESS.test(v)) throw new Error(`${what} is not an address`);
  return lower(v as Hex);
}

function hash(v: unknown, what: string): Hex {
  if (typeof v !== "string" || !HASH.test(v)) throw new Error(`${what} is not a 32-byte hex value`);
  return lower(v as Hex);
}

function uint(v: unknown, what: string): bigint {
  const n = typeof v === "bigint" ? v : typeof v === "string" && UINT.test(v) ? BigInt(v) : -1n;
  if (n < 0n || n >= 1n << 256n) throw new Error(`${what} is not a uint256`);
  return n;
}

function proofOf(v: unknown): Hex[] {
  if (!Array.isArray(v) || v.length > MAX_PROOF) throw new Error("proof is not a list of at most 64 hashes");
  return v.map((x, i) => hash(x, `proof[${i}]`));
}

const proves = (index: bigint, account: Hex, amount: bigint, proof: Hex[], root: Hex) =>
  equal(rootFromProof(leafHash(index, hexToBytes(account), amount), proof.map(hexToBytes)), hexToBytes(root));

async function read<T>(eth: EthReader, to: Hex, functionName: string, args: unknown[] = []): Promise<T> {
  const data = encodeFunctionData({ abi, functionName, args } as never);
  return decodeFunctionResult({ abi, functionName, data: await eth.call(to, data) } as never) as T;
}

export function merkleDistributorAdapter(cfg: DistributorConfig): RecoveryAdapter<PackageReader> {
  const contract = address(cfg.contract, "configured contract");
  const pinned = cfg.root === undefined ? undefined : hash(cfg.root, "configured root");
  if (!Number.isSafeInteger(cfg.chainId) || cfg.chainId <= 0) throw new Error("configured chainId is invalid");
  const cache = new WeakMap<PackageReader, Map<string, Promise<Loaded>>>();

  function claimSet(archive: PackageReader): ClaimSet {
    const sets = archive.manifest.claimSets.filter((s) => s.adapter === ADAPTER_ID && s.chainId === cfg.chainId && lower(s.contract) === contract);
    if (sets.length !== 1) throw new Error(`the package must have exactly one ${ADAPTER_ID} claim set for ${contract} on chain ${cfg.chainId}, found ${sets.length}`);
    return sets[0]!;
  }

  function assetOf(set: ClaimSet) {
    const [asset, ...rest] = set.assets;
    if (!asset || rest.length || asset.field !== "b" || !asset.token) throw new Error("claim set must list exactly one asset: field b, with its token");
    return { symbol: asset.symbol, decimals: asset.decimals, token: address(asset.token, "asset token") };
  }

  // Decodes the claim set's single tree and rebuilds it; every check that needs no network.
  async function decode(archive: PackageReader, set: ClaimSet): Promise<Loaded> {
    if (set.tree !== "openzeppelin-standard") throw new Error(`unsupported tree layout ${set.tree}`);
    if (set.partition.by !== "address-prefix-bits" || set.partition.bits !== 0) throw new Error("a MerkleDistributor has one root, so the partition must be address-prefix-bits with 0 bits");
    const [seg, ...more] = set.segments;
    if (!seg || more.length || seg.tree !== 0) throw new Error("expected exactly one segment, tree 0");
    assetOf(set);
    const bytes = await archive.read(seg.path);
    const h = decodeHeader(bytes);
    if (bytes.length !== seg.bytes || h.leafCount !== seg.leaves || lower(h.root) !== lower(seg.root)) throw new Error(`${seg.path}: header disagrees with the manifest`);
    if (pinned && lower(seg.root) !== pinned) throw new Error(`${seg.path}: root ${seg.root} is not the configured root ${pinned}`);
    if (h.rawLength > MAX_BODY) throw new Error(`${seg.path}: body larger than ${MAX_BODY} bytes`);
    const records = decodeBody(await archive.inflate(bytes.subarray(HEADER_BYTES), h.rawLength), h.leafCount, h.rawLength);
    const indexes = new Set<bigint>();
    for (const r of records) {
      if (r.list.length) throw new Error(`${seg.path}: ${bytesToHex(r.account)} has a non-empty list`);
      if (indexes.has(r.a)) throw new Error(`${seg.path}: index ${r.a} appears twice`);
      indexes.add(r.a);
    }
    const tree = buildStandardTree(records.map((r) => leafHash(r.a, r.account, r.b)));
    const root = bytesToHex(tree.root);
    if (root !== lower(seg.root)) throw new Error(`${seg.path}: rebuilt root ${root} differs from ${seg.root}`);
    return { records, tree, root };
  }

  function load(archive: PackageReader, set: ClaimSet): Promise<Loaded> {
    let m = cache.get(archive);
    if (!m) cache.set(archive, (m = new Map()));
    const key = set.segments[0]?.path ?? "";
    let p = m.get(key);
    if (!p) m.set(key, (p = decode(archive, set)));
    return p;
  }

  // Every entry point re-checks that an entitlement belongs to the configured contract and is self-consistent,
  // because `assess` takes the destination from the entitlement itself.
  function own(e: Entitlement): DistributorClaim & { token: Hex } {
    if (e.adapter !== ADAPTER_ID || e.chainId !== cfg.chainId || lower(e.contract) !== contract) throw new Error(`entitlement is not for ${contract} on chain ${cfg.chainId}`);
    const c = e.claim as Partial<DistributorClaim> | null;
    if (!c || typeof c !== "object") throw new Error("entitlement has no claim");
    const claim = { root: hash(c.root, "root"), index: uint(c.index, "index"), amount: uint(c.amount, "amount"), proof: proofOf(c.proof) };
    const account = address(e.account, "account");
    const [asset, ...rest] = e.assets;
    if (!asset || rest.length || asset.amount !== claim.amount || !asset.token) throw new Error("entitlement assets disagree with the claim");
    if (e.senders !== "anyone" || typeof e.payout !== "string" || lower(e.payout) !== account) throw new Error("a MerkleDistributor claim may be sent by anyone and always pays the account");
    if (pinned && claim.root !== pinned) throw new Error("entitlement root is not the configured root");
    return { ...claim, token: address(asset.token, "asset token") };
  }

  const entitlement = (account: Hex, asset: { symbol: string; token: Hex }, claim: DistributorClaim): Entitlement => ({
    adapter: ADAPTER_ID,
    chainId: cfg.chainId,
    contract,
    account,
    assets: [{ symbol: asset.symbol, amount: claim.amount, token: asset.token }],
    senders: "anyone",
    payout: account,
    claim,
  });

  return {
    id: ADAPTER_ID,
    contracts: Object.freeze([Object.freeze({ chainId: cfg.chainId, address: contract })]),

    async find(archive, who) {
      const account = hexToBytes(address(who, "address"));
      const set = claimSet(archive);
      const { records, tree, root } = await load(archive, set);
      const r = findRecord(records, account);
      if (!r) return [];
      const leaf = leafHash(r.a, r.account, r.b);
      const proof = proofFor(tree, nodeIndexOf(tree, leaf));
      if (!equal(rootFromProof(leaf, proof), tree.root)) throw new Error("proof does not reach the root");
      return [entitlement(bytesToHex(r.account), assetOf(set), { root, index: r.a, amount: r.b, proof: proof.map(bytesToHex) })];
    },

    async status(eth, e): Promise<ClaimStatus> {
      const c = own(e);
      const no = (reason: string, claimed = false): ClaimStatus => ({ claimed, claimable: false, reason });
      if ((await eth.chainId()) !== e.chainId) return no(`the Ethereum reader is not on chain ${e.chainId}`);
      let root: Hex, token: Hex, claimed: boolean;
      try {
        [root, token, claimed] = await Promise.all([
          read<Hex>(eth, contract, "merkleRoot"),
          read<Hex>(eth, contract, "token"),
          read<boolean>(eth, contract, "isClaimed", [c.index]),
        ]);
      } catch (err) {
        return no(`${contract} does not answer as a MerkleDistributor: ${(err as Error).message.split("\n")[0]}`);
      }
      if (lower(root) !== c.root) return no(`on-chain merkleRoot ${root} is not the root this entitlement was proven against (${c.root})`);
      if (lower(token) !== c.token) return no(`the distributor pays ${token}, not ${c.token}`);
      if (claimed) return no("already claimed", true);
      const [balance, symbol] = await Promise.all([read<bigint>(eth, token, "balanceOf", [contract]), read<string>(eth, token, "symbol")]);
      if (symbol !== e.assets[0]!.symbol) return no(`the token's symbol is ${symbol}, not ${e.assets[0]!.symbol}`);
      if (balance < c.amount) return no(`the distributor holds ${balance}, less than ${c.amount}`);
      return { claimed: false, claimable: true };
    },

    async transaction(e) {
      const c = own(e);
      const data = encodeFunctionData({ abi, functionName: "claim", args: [c.index, address(e.account, "account"), c.amount, c.proof] });
      return { chainId: cfg.chainId, to: contract, value: 0n, data };
    },

    async verify(archive, eth) {
      const details: Record<string, unknown> = {};
      try {
        const set = claimSet(archive);
        const asset = assetOf(set);
        const { records, root } = await load(archive, set);
        const total = records.reduce((n, r) => n + r.b, 0n);
        const chainId = await eth.chainId();
        const [onchainRoot, token] = await Promise.all([read<Hex>(eth, contract, "merkleRoot"), read<Hex>(eth, contract, "token")]);
        const [symbol, decimals, balance] = await Promise.all([
          read<string>(eth, token, "symbol"),
          read<number>(eth, token, "decimals"),
          read<bigint>(eth, token, "balanceOf", [contract]),
        ]);
        Object.assign(details, { leaves: records.length, root, onchainRoot, token, symbol, decimals, totalListed: total, distributorBalance: balance });
        const checks = {
          chain: chainId === cfg.chainId,
          root: lower(onchainRoot) === root,
          token: lower(token) === asset.token,
          symbol: symbol === asset.symbol,
          decimals: decimals === asset.decimals,
          funded: balance > 0n,
        };
        details.checks = checks;
        details.fundedForEveryListedClaim = balance >= total;
        return { ok: Object.values(checks).every(Boolean), details };
      } catch (err) {
        return { ok: false, details: { ...details, error: (err as Error).message } };
      }
    },

    toCapsule(e): DistributorCapsule {
      const c = own(e);
      return {
        format: CAPSULE_FORMAT,
        chainId: e.chainId,
        contract,
        token: c.token,
        symbol: e.assets[0]!.symbol,
        account: address(e.account, "account"),
        index: c.index.toString(),
        amount: c.amount.toString(),
        root: c.root,
        proof: c.proof,
      };
    },

    fromCapsule(x) {
      if (!x || typeof x !== "object" || Array.isArray(x)) throw new Error("capsule is not an object");
      const v = x as Record<string, unknown>;
      const keys = ["account", "amount", "chainId", "contract", "format", "index", "proof", "root", "symbol", "token"];
      if (Object.keys(v).sort().join() !== keys.join()) throw new Error(`capsule must have exactly the fields ${keys.join(", ")}`);
      if (v.format !== CAPSULE_FORMAT) throw new Error("not a merkle-distributor-v1 capsule");
      if (v.chainId !== cfg.chainId || address(v.contract, "contract") !== contract) throw new Error(`capsule is not for ${contract} on chain ${cfg.chainId}`);
      if (typeof v.symbol !== "string" || !v.symbol || v.symbol.length > 32) throw new Error("capsule symbol is invalid");
      const account = address(v.account, "account");
      const claim: DistributorClaim = { root: hash(v.root, "root"), index: uint(v.index, "index"), amount: uint(v.amount, "amount"), proof: proofOf(v.proof) };
      if (pinned && claim.root !== pinned) throw new Error("capsule root is not the configured root");
      if (!proves(claim.index, account, claim.amount, claim.proof, claim.root)) throw new Error("capsule proof does not reach its root");
      return entitlement(account, { symbol: v.symbol, token: address(v.token, "token") }, claim);
    },
  };
}
