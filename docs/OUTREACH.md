# Outreach and discovery: what the evidence says, and how we will (and will not) reach people

Research only: nothing has been sent, posted or signed. Raw results are in [`results/outreach/`](results/outreach);
the scripts that produce them are in `scripts/outreach/`. Afterlight is independent and is not affiliated with Blast,
Polygon, TapeOut, X Layer or OKX. Dollar values use ETH = $1,500 (the price behind the README's ≥ $100 count).

---

## 1. Why are Blast's entitlements unclaimed?

**Simply put.** "People don't know" explains less than it seems. Most records are dust that would cost more in gas
than they hold. Most of the money sits with a few hundred accounts. And the owners of almost all sampled unclaimed
accounts have not used their keys at all since claims opened, on Ethereum, Base or Arbitrum. A broadcast cannot reach
an owner who is not looking. What can reach them is a notice in their wallet the day they come back, and a claim path
that still works whenever that is.

### What we measured

| | Result | Source |
|---|---|---|
| Claims opened | Contract 1 first claim 2026-10-31 04:18 UTC (deployed 10-30, funded 10-31); contract 2 first claim 11-03 23:25 UTC. About five weeks before the README snapshot (block 26,567,189, 12-05) | `blast-claims.json` (per-address, kept private; regenerate with `scripts/outreach/claims.ts`) |
| Claims so far (to 12-06) | Contract 1: 4,495 claims (3,542 direct, 953 through 317 contract transactions such as Safes and batches). Contract 2: 803. Failed claim transactions: 7 | same |
| Pace (contract 1, claims per week) | 1,281 → 1,109 → 843 → 528 → 602 | same |
| Value claimed (contract 1) | 5.7% by 11-03, 9.4% by 11-07, 11.2% by 11-14, 11.7% by 11-21, 12.1% by 11-28, **12.5% by 12-05** (ETH 13.4%, DAI 11.0%) | [`timelines.json`](results/outreach/timelines.json) |
| Dust | 86.7% of contract 1's 2,196,136 records are worth under $1 and hold 0.6% of the value. The median record is worth $0.012; the median direct claim paid 0.0000616 ETH (≈ $0.09) in gas | [`population.json`](results/outreach/population.json), `blast-claims.json` |
| Claim rate rises with size | Share of records claimed: 0.04% (< $0.01), 0.8% ($1–10), 2.4% ($100–1k), 6.4% ($1k–10k), 16% (≥ $10k); lower bounds, 218 contract-routed claims stay unattributed | `population.json` |
| Concentration | The top 100 accounts hold 45% of contract 1's value ($10.4M of $23.1M); 17 accounts of ≥ $100k hold 30% | same |
| ≥ $100 | 15,236 accounts hold 88% of contract 1's value; 1,769 of them are smart wallets | same |
| Smart wallets | 96,410 accounts have redeemers (owners Blast committed in the leaf), 96,276 of them exactly one. 21 redeemers can each claim for more than 100 accounts: 54,264 accounts, $1.8M | same |
| Dormancy (sample) | Unclaimed contract-1 accounts, 60 at $100–10k and 40 at ≥ $10k, chosen deterministically. **None sent an Ethereum transaction in the five weeks after claims opened; 1 of 98 still unclaimed sent one on Base or Arbitrum.** 78% had used one of these chains before; 58% (68% of the ≥ $10k group) hold more than 0.001 ETH on Ethereum, enough for a claim | [`activity-sample.json`](results/outreach/activity-sample.json) |
| Smart-wallet owners (sample) | Of 39 unclaimed smart wallets' first redeemers, 7 were active on one of the three chains since claims opened; 10 are contracts or EIP-7702 accounts on Ethereum | same |
| Exchanges | 6 of 18 well-known exchange addresses checked have unclaimed entitlements (5.75 ETH, 332 DAI); Etherscan labels two of them "Binance 14" and "Gate Deposit". Only the exchange can claim these | [`observations.json`](results/outreach/observations.json) |

### Each explanation against the evidence

| Explanation | Evidence | Verdict |
|---|---|---|
| Unaware | Blast announced on X (2 Oct, 4 Nov) and on blast.io; Binance Wallet told its users to claim on Blast's site ([notice](https://www.binance.com/en/support/announcement/detail/3d17d644f8a1424dac792f28d6673eb9)). Sampled unclaimed owners are dormant, not active-and-unaware | Cannot be separated from dormancy; "active but unaware" is rare in the sample |
| Claims opened only recently | Five weeks; but the flow is front-loaded (≈ 9% of value in week 1, +3 points in the next four) | Real, but the tail is not catching up quickly |
| Too small for gas | 86.7% of records are under $1; the median is worth about 1/8 of a typical claim's gas | Explains most of the **count**, not the value |
| Lost keys | 22% of the dormant ≥ $100 sample never sent a transaction on Ethereum, Base or Arbitrum (L2-only users, farming wallets or lost keys look the same) | Possible, not measurable from public data |
| Exchange or custodial addresses | Present (6/18 checked) but small in that set; no exchange notice found saying it would claim for users | Real, minor in what we could check |
| Bridge and protocol contracts | Smart accounts were given owners as redeemers; 21 operator-like redeemers control 54,264 accounts | Real; Blast's records list these keys, and Blast may know who runs them |
| Airdrop farming / sybils | Half the records are under one cent; one key redeems up to 33,710 accounts | Consistent, not proven |
| Smart wallets without usable redeemers | Owners are committed for 96,410 accounts; whether every owner key still works is unknowable | Unknown |
| Withdrew before shutdown | Records are residual balances at shutdown; the median ($0.012) looks like leftover gas | Likely for the dust |
| UI or process friction | Blast Mobile users must import their seed phrase into another wallet and get a different address ([blast.io](https://blast.io/) FAQ). Smart-wallet owners are the most active unclaimed group | Plausible for Mobile and smart wallets |
| Waiting | No on-chain deadline; blast.io support until 4 Nov 2027 ([Blast via Ourcryptotalk](https://ourcryptotalk.com/news/blast-l2-shutdown-recovery-guide)) | No urgency exists, by design |

### Other shutdowns and claims

| Case | Claimed | Over | Source |
|---|---|---|---|
| Blast (this work) | 12.5% of value; 3.8% of accounts ≥ $100 (583 of 15,236, README) | 5 weeks | above |
| ZKsync Lite | 1.6% of ETH under pull claims; then 82% after batched `claimTo` (anyone may send, the leaf fixes who is paid) | 4 months; then 7 weeks | `timelines.json`, `observations.json`, [ZKsync](https://www.zksync.io/blog/zksync-lite-sunset) |
| Polygon zkEVM | Under 1% of ~940k exits by count (partial `ClaimEvent` log coverage) | ~5 months | [POLYGON-ZKEVM](POLYGON-ZKEVM.md) |
| dYdX v3 | Almost $30M withdrawn, over $70M left | about a week | [L2BEAT thread](https://threadreaderapp.com/thread/1853756976510984623.html) |
| Aztec Connect | A user who missed the sunset was pointed to a self-run ejector; the abandoned contract was later drained (about $2.1M, as reported) | — | [Aztec forum](https://forum.aztec.network/t/i-wasnt-paying-attention-eth-still-on-aztec-connect-after-march-31st-2024/6116), [The Defiant](https://thedefiant.io/news/hacks/aztec-connect-deprecated-contract-exploit-2-1m-zk-proof) |
| Arbitrum airdrop (a gain, not a residue) | about 94% of 1.16B ARB (69.4M unclaimed went to the DAO) | 6 months | [The Block](https://www.theblock.co/news/defi/2023-09-25-arbitrum-dao-unclaimed-airdrop-252727) |
| Uniswap airdrop | about 30,000 of ~220–250k eligible never claimed | years | [Dune](https://dune.com/blog/uni-airdrop-analysis) |

The one case where most of the money moved was ZKsync Lite, after someone pushed claims in batches. **Blast's contract
cannot be pushed:** it pays `msg.sender` and accepts only the account or its redeemers. Only owners can act.

### What this changes

1. **Wallets, not broadcasts.** A wallet that checks its own addresses locally can tell a dormant owner the day they
   return. That is the highest-leverage integration (section 2).
2. **Time matters more than reach.** If owners come back over years, the claim path must outlive blast.io: this is
   what Afterlight is for.
3. **Blast may know the operators.** The 21 large redeemer keys are in Blast's own records; if Blast knows who runs
   them, it can reach them. We will not.
4. **Exchanges can check their own addresses** with the CLI, privately.
5. **One question for Blast:** contract 2 was funded with about 963 ETH and 1,755,103 DAI, but its 16,004 leaves total
   579.17 ETH and 1,615,798 DAI ([`observations.json`](results/outreach/observations.json)). We may be missing context.

Limits: samples are small (0 of 38 gives a 95% upper bound near 9%); only three chains were checked; nonces miss
received-only activity; dollar values move with ETH.

---

## 2. Wallet integration surfaces

**Simply put.** The best place to tell someone "you have unclaimed funds" is their own wallet, and the best way to
find out is on their own device, without sending their addresses anywhere.

| Surface | How discovery fits | Needs from our SDK | Privacy | Status |
|---|---|---|---|---|
| **OKX Wallet / OKLink** (X Layer ecosystem) | Portfolio notice; OKLink address-page notice | Package reader from X Layer, `discoverMany`, filter file | In-wallet: local. Explorer: server sees the address (it already does) | Ask via X Layer developer channel |
| **Safe{Wallet}** | Afterlight as a custom Safe App (add by URL); if the same Safe (same address and owners) exists on Ethereum, it can claim as the account and keep the funds in the Safe | Safe Apps SDK in the app; redeemer lookup (`find` as sender) | The app sees the Safe address | New listings paused ([Safe help](https://help.safe.global/articles/1158568108-how-to-build-a-safe-app-and-get-it-listed-in-safewallet)); custom apps work |
| **Blockscout DAppscout** | Same app in Blockscout's marketplace iframe | Safe Apps SDK (same work) | As above | [Form-based listing](https://docs.blockscout.com/using-blockscout/blockscout-apps/dapp-integration) |
| **MetaMask** | A Snap with a home page, cron job and notification | Network access to read the package | Local | `endowment:network-access` needs allowlisting, and new third-party Snap submissions are paused ([MetaMask docs](https://docs.metamask.com/snaps/how-to/get-allowlisted.md)): not viable now |
| **Rabby / DeBank** | DeBank portfolio "position"; Rabby shows DeBank data | Adapter spec, package format, claimed status | Server-side (DeBank already sees addresses) | No plugin API; [Rabby integration docs](https://rabby.io/docs/integrating-rabby-wallet), [GitHub issues](https://github.com/RabbyHub/Rabby/issues) |
| **Zerion** (and similar trackers) | Protocol position for "Blast (retired)" | Same | Server-side | Requests via [roadmap](https://roadmap.zerion.io/) ([help](https://help.zerion.io/en/articles/4119278-what-tokens-and-protocols-does-zerion-support)) |
| **Revoke.cash-style checkers** | "Check if you are affected" page per retired chain, like its [exploit checker](https://revoke.cash/exploits) | Package + `discoverMany` | Client-side possible | Open source ([repo](https://github.com/RevokeCash/revoke.cash)); ask before any PR |
| **WalletConnect** | Transport only: lets mobile wallets connect to the app to send the claim | Nothing | — | App-side work |

Two app fixes come out of this review:
- The page says "nothing is sent to an Afterlight server". True, but `claimed()` and the simulation send the address
  to two public Ethereum RPC providers (`web/lib/eth.ts`). Say so, and offer the existing custom-RPC option first.
- Phishing filters may flag any third-party "claim" page. Keep a dispute path ready ([MetaMask's list](https://github.com/MetaMask/eth-phishing-detect),
  [ChainPatrol search](https://app.chainpatrol.io/search), [SEAL appeals](https://securityalliance.org/contact)).

---

## 3. Discovering across many addresses and packages without leaking them

**Simply put.** A wallet asks "do any of my addresses appear in any recovery package?" Today the answer reveals a
little at each step. The design below keeps the first and most common answer ("no") entirely on the device.

### What leaks today (`discover()` and the app)

| Step | What leaves the device | To whom |
|---|---|---|
| Fetch the tree segment for an address | 6 bits of the address (one of 64 trees, ~34,000 accounts each) | X Layer RPC or gateway |
| Fetch the redeemer index | 4 bits (one of 16 files) | same |
| `claimed(account)` | the exact address | Ethereum RPC |
| Several addresses checked in one session | that they belong to one person | anyone who sees the requests together |

### Proposed shape

```ts
interface PackageRef {
  id: string;                       // "blast-exit-v1@<manifestSha256>"
  card: RecoveryCard;               // trust comes from the card, never from a URL
  filter?: { path: string; sha256: Hex; kind: "binary-fuse-16" };  // accounts and redeemers
}
interface DiscoverOptions {
  status: "none" | "claimed-snapshot" | "own-rpc";   // default "none": nothing leaves the device
  decoys?: number;                  // extra segments / accounts fetched or read per real one
  minValue?: { eth?: bigint; dai?: bigint };          // hide dust below the gas cost
}
function discoverMany(addresses: Hex[], packages: PackageRef[], opts: DiscoverOptions): AsyncIterable<Finding>;
```

1. **Filter, locally.** Each package ships a hash-pinned membership filter of every account and redeemer: about
   5 MB for Blast's 2.25M keys (accounts plus 35,717 redeemers) at a 1-in-65,536 false-positive rate (an estimate;
   not built yet). Almost every wallet address stops here with nothing sent.
2. **Fetch only for matches,** with optional decoy segments, or the whole 57 MB of segments once, which leaks nothing.
3. **Prove locally** against the root compiled into the adapter (as today).
4. **Status:** a claimed-accounts snapshot, published with its block number, answers most cases locally. Public data
   attributes 96% of claims to their accounts (`blast-claims.json`); the publisher resolves the rest with a few
   `claimed()` reads, so no wallet has to. The snapshot is a hint; the simulation before sending is the authority. With `own-rpc`, use the wallet's
   own node, mix the real account with decoys from the same segment in one Multicall3, and never put two of the user's
   addresses in one request.
5. **Polygon zkEVM:** no full archive exists, so discovery is over the user's saved capsules, held locally. Until
   31 December 2027 a wallet can fetch exits from Polygon's API (which reveals the address to Polygon) and save capsules.

To build: filter file (FORMAT 1.2), `discoverMany`, decoy-aware status reads, the claimed snapshot with its block
number, a capsule store interface, and a pinned list of recovery cards.

---

## 4. How we will reach people

**Simply put.** We talk to teams through their documented channels and to the public through our own. We never
contact affected wallets.

**Safeguards (non-negotiable).**
- Never DM, email, tag or message an affected address or person; never send tokens, NFTs or on-chain messages.
- Never ask for keys, seed phrases, signatures, approvals or payment. The only transaction is the user's own `claim`
  to Blast's contract, which pays the sender.
- No urgency: BlastExit has no deadline. No promised amounts. Say plainly what is not covered: only ETH, WETH and
  USDB balances are; BLAST and other tokens are not.
- Verifiable links only: the repository, the app on X Layer, Blast's contract addresses, and the verifier.
- Say "independent, not affiliated", every time. Never use Blast's or Polygon's branding.
- Never publish lists of unclaimed addresses or amounts; results stay aggregate.
- The guidance we point to: [SEAL](https://securityalliance.org/sos) ("We will never ask you for payment, seed phrases,
  or private keys"), [MetaMask](https://support.metamask.io/stay-safe/safety-in-web3/scammers-and-phishers-rugpulls-and-airdrop-scams),
  [FBI IC3](https://www.ic3.gov/PSA/2023/PSA230811), [CFTC](https://www.cftc.gov/LearnAndProtect/AdvisoriesAndArticles/RecoveryFrauds.html).

**Before anything is sent:** the repository is public, the README matches the deployment (published and verified,
seal pending), and one canonical "official links" section lists the gateway, container, processor and manifest hash.

| Who | Channel | Ask |
|---|---|---|
| Blast | [x.com/blast](https://x.com/blast) (the account Blast used for the shutdown; Blastscan [points there](https://blastscan.io/)); [github.com/blast-io](https://github.com/blast-io) | Feedback; a link after blast.io closes; telling operators of large redeemer sets; the contract-2 question |
| Polygon | [Sunset forum thread](https://forum.polygon.technology/t/polygon-zkevm-mainnet-beta-sunset-claim-your-funds/21856); [support](https://support.polygon.technology/support/solutions/articles/82000927750-recovering-funds-from-polygon-zkevm-the-claims-interface); [agglayer/aggkit issues](https://github.com/agglayer/aggkit) | Publish the signed exit certificate; feedback on capsules |
| TapeOut | [TAPs "Idea" issue](https://github.com/TapeOutProtocol/TAPs) | Feedback; the recovery-package and Lifeboat TAP |
| X Layer / OKX | X Layer Discord #dev-support ([docs](https://web3.okx.com/xlayer/docs/developer/build-on-xlayer/network-information)) | OKX Wallet / OKLink notice; feedback |
| Wallets | Each wallet's documented channel (above) | A local-discovery integration; feedback on the API |
| Exchanges | Official support or institutional channels | Check their own Blast addresses with the CLI |
| Reviewers | SEAL info@ ([contact](https://securityalliance.org/contact)); ETHBEAT, formerly L2BEAT ([rename](https://cryptobriefing.com/l2beat-rebrands-ethbeat-privacy-staking/)); a public GitHub review request | An independent review of the app's transaction safety |

---

## 5. One consented real recovery

**Simply put.** One real person, with their own wallet, recovers their own funds, chooses what we may publish, and we
write down exactly what happened.

1. **Self first.** If anyone on the team held funds on Blast, recover those: no solicitation at all.
2. **One public call, on our own channels** (repository and the project's account), optionally shared by Blast or
   ETHBEAT. No replies under other people's posts, no DMs, no targeting by balance.
3. **The volunteer finds themselves:** they type the URL from the repository, check their address without a wallet,
   and decide.
4. **What we promise:** nothing about amounts and no payment; we never see their screen, keys or signatures; they can
   withdraw consent until publication; they choose whether their address is named (the transaction itself is public).
5. **What they do:** inspect the unsigned transaction (to BlastExit, value 0, `claim`), optionally block blast.io in
   their browser, and send it from their own wallet.
6. **What we record** (`docs/results/real-recovery/<date>.json`): transaction hash, block, contract, amounts read from
   Ethereum, package manifest hash, app URL and version, whether blast.io was reachable, and the volunteer's written
   consent (a public comment or email). No HAR files, IP addresses or screenshots unless they ask.
