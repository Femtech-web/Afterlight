# Adapters: how a protocol plugs into Afterlight

Afterlight separates what every recovery needs (preserving bytes, publishing them on TapeOut, retrieving and checking
them, sealing, the Lifeboat, capsules, transaction safety) from what one protocol needs (where its entitlements come
from, how they are proven, who may claim, whether a claim was made, which transaction claims).

## Layers

| Layer | Package | Protocol-specific? |
|---|---|---|
| Format: canonical manifest, segments, Merkle helpers, hashing | `@afterlight/core` | no |
| Engine: resumable publisher, verified reader, RPC pool, Lifeboat | `@afterlight/engine` | no |
| Seal (holds the circuit NFT, pins manifest and Lifeboat) | `contracts/evm/src/AfterlightSeal.sol` | no |
| SDK: the adapter interface, `recover` / `assess`, `openPackage` | `@afterlight/sdk` | no |
| Adapters | `@afterlight/sdk` (`blastAdapter`, `zkevmAdapter`); protocol helpers in `@afterlight/blast`, `@afterlight/polygon-zkevm` | yes |
| CLI and app | `packages/cli`, `web/` | Blast-specific screens today; the zkEVM path is CLI-only |

## The interface (`packages/sdk/src/adapter.ts`)

```ts
interface RecoveryAdapter<Archive> {
  id: string;
  contracts: readonly { chainId: number; address: Hex }[];             // the only payout contracts, never from an archive
  find(archive: Archive, address: Hex): Promise<Entitlement[]>;   // see "What each method must guarantee"
  status(eth: EthReader, e: Entitlement): Promise<ClaimStatus>;          // { claimed, claimable, reason? }
  transaction(e: Entitlement, eth: EthReader): Promise<UnsignedTx>;      // { chainId, to, value: 0n, data }
  verify?(archive: Archive, eth: EthReader): Promise<{ ok: boolean; details: Record<string, unknown> }>;
  toCapsule(e: Entitlement): unknown;
  fromCapsule(c: unknown): Entitlement;
}

interface Entitlement {
  adapter: string; chainId: number;
  contract: Hex;                      // the payout contract: the only allowed destination
  account: Hex;                       // whose claim it is
  assets: { symbol: string; amount: bigint; token?: Hex }[];
  senders: Hex[] | "anyone";          // who may send the claim
  payout: "sender" | Hex;             // who receives the assets
  claim: unknown;                     // adapter-specific arguments
}
```

`Archive` is whatever the adapter reads: for package-based adapters, a `PackageReader` from `openPackage(readRaw,
inflate)`, which only returns files whose SHA-256 matches the canonical manifest. Where bytes come from (a folder,
SiteRegistry, the Lifeboat, a gateway) is the caller's choice.

### What each method must guarantee

- **`contracts`** comes from the adapter's author or operator (compiled in, or set when the adapter is configured),
  never from an archive, package or capsule: an attacker can write those, including a contract of their own with a
  matching root.
- **Every method treats an `Entitlement` as untrusted input** and re-checks what it relies on (adapter id, chain,
  contract, amounts against claim arguments).
- **`find`** returns only entitlements it has proven locally against a commitment it does not take from the
  archive: compiled-in constants (Blast's 65 roots) or a value it will check on chain in `status`. In the second
  case the entitlement must not be shown to anyone before `status` has confirmed it. It returns the entitlements
  where `address` is the account, and may also return those where it is an allowed sender.
- **`status`** reads live state: already claimed, paused, root accepted, deadline passed. `claimable` is false with a
  `reason` whenever the claim cannot succeed.
- **`transaction`** builds a zero-value call to `e.contract` on `e.chainId`. Never an approval, never another
  contract. `assess` rejects anything else.
- **`senders` and `payout`** describe the contract's own rule honestly, so a user can see who gets paid.
- **`fromCapsule`** throws unless every check that needs no network passes. A capsule holds no secret. Anything a
  capsule states that the proof does not commit to (a token symbol, for example) is confirmed on chain in `status`.
- **`verify`**, where present, covers at least: integrity of every file, every commitment checked on chain, and the
  payout contract's identity (code, implementation; zero `implementation` in a manifest means not a proxy).

`EthReader` is `{ chainId(), call(to, data, from?), getCode(address) }`.

### What `assess` / `recover` add for every adapter

`e.contract` is one of the adapter's `contracts` on `e.chainId`; the Ethereum reader is on that chain; the
transaction goes only to that contract with no value, and the contract has code; the sender is allowed; status is
read fresh; the claim is simulated from the real sender. Nothing is signed or sent. A destination whose code is
empty or only an EIP-7702 delegation is refused. `assess` throws on a refusal; `recover` reports each refused
entitlement next to the others instead of aborting. Call adapters through `assess`: an adapter's own methods may
also guard, but `assess` is the one that must.

## An independent adapter

An agent with no access to our adapters, CLI or app built a `merkle-distributor-v1` adapter (the 2020 Uniswap
MerkleDistributor design) from this document, FORMAT.md and the SDK interface alone, and ran it end to end on a
local chain, including a real claim. Its report and our response to each gap it found:
[independent/merkle-distributor/REPORT.md](../independent/merkle-distributor/REPORT.md),
[RESPONSE.md](../independent/merkle-distributor/RESPONSE.md). Its most important finding, that `assess` trusted the
entitlement's own contract address, is fixed above.

## Format limits found so far (planned for format 1.2)

- One tree layout (`openzeppelin-standard`) and a free-text leaf: real distributors built with other layouts
  cannot be packaged yet. Planned: registered `tree` and `leafHash` ids that readers must recognise.
- One record per account; index-keyed lists with repeated accounts need a new layout.
- Single-root contracts use `bits: 0` (one segment); a lookup rebuilds the whole tree.
- Package bytes depend on the platform's gzip header; identity is the decoded content plus the pinned manifest.

## Prerequisites: when can a protocol be made recoverable?

Afterlight does not make every asset recoverable. A protocol qualifies only if all of these hold:

| # | Prerequisite | Blast | Polygon zkEVM | zkSync Lite | Abstract |
|---|---|---|---|---|---|
| P1 | A payout contract pays against a proof checked on chain, not an operator's signature or approval | ✓ | ✓ | ✓ | ✗ |
| P2 | The commitment the proof is checked against is on chain and readable | ✓ 65 roots | ✓ local exit root | ✓ | — |
| P3 | The full claim data can be obtained now, lawfully, and checked against P2 | ✓ mirrored | ✗ only per address (personal capsules) | ✓ published | — |
| P4 | The payout path keeps working without the operator (no expiry or sweep, or a known deadline) | ✓ released, unpaused | ~ upgradeable and pausable by Polygon's timelock | ~ pausable, upgradeable by governance | ✗ |
| P5 | Who may claim and who is paid are fixed by the contract | ✓ | ✓ | ✓ | — |
| P6 | Funds are still held by the payout contract | ✓ | ✓ (shared bridge) | ✓ | — |

## How much of the existing code already fits

| Area | Fit | Notes |
|---|---|---|
| Package format | general for leaf schemas of `(address, uint256, uint256, address[])` under an address-prefix partition; tree layout and leaf hash are named per claim set | a different leaf or tree is new adapter code, not a new format |
| Engine, Lifeboat, seal, capsules | fully general | nothing protocol-specific |
| SDK interface + `recover` | general | Blast and zkEVM go through it ([results/adapters](results/adapters/recover-both.json)) |
| CLI `verify`, `lookup` and the app's screens | Blast-specific | they call the same helpers the Blast adapter uses; moving them onto the SDK is mechanical |
| Ingestion (mirroring a protocol's data) | per protocol | `@afterlight/blast/ingest` for Blast; `zkevm-preserve` for zkEVM |
