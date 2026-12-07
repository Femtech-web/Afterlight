// The adapter interface (docs/ADAPTERS.md). The core knows how to preserve, publish, retrieve and check bytes; an
// adapter knows one protocol: where its entitlements come from, how they are proven, who may claim, how to tell
// whether a claim was already made, and which transaction claims. `recover` adds the checks every protocol needs.
export type Hex = `0x${string}`;

export interface EthReader {
  chainId(): Promise<number>;
  call(to: Hex, data: Hex, from?: Hex): Promise<Hex>;
  getCode(address: Hex): Promise<Hex>;
}

export interface Entitlement {
  adapter: string;
  chainId: number;
  /** The payout contract; the claim transaction may go nowhere else. */
  contract: Hex;
  /** Whose claim this is. */
  account: Hex;
  assets: { symbol: string; amount: bigint; token?: Hex }[];
  /** Who may send the claim. */
  senders: Hex[] | "anyone";
  /** Who receives the assets: whoever sends, or a fixed address. */
  payout: "sender" | Hex;
  /** Adapter-specific claim arguments (proofs and the like). */
  claim: unknown;
}

export interface ClaimStatus {
  claimed: boolean;
  claimable: boolean;
  reason?: string;
}

export interface UnsignedTx {
  chainId: number;
  to: Hex;
  value: 0n;
  data: Hex;
}

export interface RecoveryAdapter<Archive> {
  id: string;
  /** The payout contracts this adapter may ever send a claim to. Compiled in or set by whoever configures the
   *  adapter; never read from an archive, package or capsule, which an attacker could have written. */
  contracts: readonly { chainId: number; address: Hex }[];
  /** Entitlements of `address` (as account or as an allowed sender), each already proven locally against a root the adapter trusts. */
  find(archive: Archive, address: Hex): Promise<Entitlement[]>;
  /** Live state on the settlement chain. */
  status(eth: EthReader, e: Entitlement): Promise<ClaimStatus>;
  transaction(e: Entitlement, eth: EthReader): Promise<UnsignedTx>;
  /** Check a whole archive against the settlement chain, where the protocol has one. */
  verify?(archive: Archive, eth: EthReader): Promise<{ ok: boolean; details: Record<string, unknown> }>;
  /** A self-contained record of one entitlement that can be checked without the archive. */
  toCapsule(e: Entitlement): unknown;
  /** Throws unless the capsule passes every check that needs no network. */
  fromCapsule(c: unknown): Entitlement;
}

export interface Assessment {
  entitlement: Entitlement;
  status: ClaimStatus;
  transaction: UnsignedTx;
  sender: Hex;
  simulation: { ok: true } | { ok: false; reason: string };
}

export interface Refused {
  entitlement: Entitlement;
  refused: string;
}

const lower = (a: string) => a.toLowerCase();

// Checks that do not depend on the protocol: a payout contract the adapter trusts (not one named by the
// entitlement), right chain, contract code present, no value, an allowed sender, a fresh status, and a simulation from
// the actual sender. Entitlements are treated as untrusted input. Nothing is signed or sent.
export async function assess<A>(adapter: RecoveryAdapter<A>, e: Entitlement, eth: EthReader, from?: Hex): Promise<Assessment> {
  if (!adapter.contracts.some((c) => c.chainId === e.chainId && lower(c.address) === lower(e.contract))) {
    throw new Error(`${e.contract} on chain ${e.chainId} is not a payout contract ${adapter.id} trusts`);
  }
  if ((await eth.chainId()) !== e.chainId) throw new Error(`the Ethereum reader is on another chain than ${e.chainId}`);
  const transaction = await adapter.transaction(e, eth);
  if (lower(transaction.to) !== lower(e.contract) || transaction.value !== 0n || transaction.chainId !== e.chainId) {
    throw new Error(`${adapter.id} built a transaction that is not a zero-value call to the payout contract on chain ${e.chainId}`);
  }
  const code = (await eth.getCode(transaction.to)).toLowerCase();
  if (code.length <= 2 || code.startsWith("0xef0100")) throw new Error(`${transaction.to} has no contract code on chain ${e.chainId}`);
  const status = await adapter.status(eth, e);
  const sender = lower(from ?? e.account) as Hex;
  let simulation: Assessment["simulation"];
  if (!status.claimable) simulation = { ok: false, reason: status.reason ?? (status.claimed ? "already claimed" : "not claimable") };
  else if (e.senders !== "anyone" && !e.senders.map(lower).includes(sender)) simulation = { ok: false, reason: `${sender} may not send this claim` };
  else {
    try {
      await eth.call(transaction.to, transaction.data, sender);
      simulation = { ok: true };
    } catch (err) {
      simulation = { ok: false, reason: `reverted: ${(err as Error).message}` };
    }
  }
  return { entitlement: e, status, transaction, sender, simulation };
}

// One refused entitlement does not hide the others: each is assessed on its own.
export async function recover<A>(adapter: RecoveryAdapter<A>, archive: A, address: Hex, eth: EthReader, from?: Hex): Promise<(Assessment | Refused)[]> {
  const out: (Assessment | Refused)[] = [];
  for (const e of await adapter.find(archive, address)) {
    try {
      out.push(await assess(adapter, e, eth, from));
    } catch (err) {
      out.push({ entitlement: e, refused: (err as Error).message });
    }
  }
  return out;
}

export interface Discovery {
  address: Hex;
  /** In the preserved snapshot. `status` is present only when an Ethereum reader was given; without one, nothing
   *  about the addresses leaves the device and "unclaimed" is unknown. */
  found: { entitlement: Entitlement; role: "account" | "sender"; status?: ClaimStatus }[];
  error?: string;
}

// Several addresses at once, for wallets: snapshot entitlements first (local), then, only if `eth` is given, whether
// each is still unclaimed. One failing address does not stop the others.
export async function discover<A>(adapter: RecoveryAdapter<A>, archive: A, addresses: Hex[], eth?: EthReader): Promise<Discovery[]> {
  const out: Discovery[] = [];
  for (const address of [...new Set(addresses.map(lower))] as Hex[]) {
    try {
      const found: Discovery["found"] = [];
      for (const e of await adapter.find(archive, address)) {
        found.push({ entitlement: e, role: lower(e.account) === address ? "account" : "sender", status: eth ? await adapter.status(eth, e) : undefined });
      }
      out.push({ address, found });
    } catch (err) {
      out.push({ address, found: [], error: (err as Error).message });
    }
  }
  return out;
}
