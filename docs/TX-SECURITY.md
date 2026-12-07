# Claim transaction security review (app, CLI, SDK)

Scope: everything between "the user typed an address" and "a claim transaction is in their wallet". Reviewed
2026-12-06 against `web/src/{main,eth,data}.ts` (since moved: the UI to `web/components/`, the rest to `web/lib/`), `packages/cli/src/main.ts` and `packages/sdk/src/adapter.ts`.

| Threat | Control | Where | Status |
|---|---|---|---|
| Transaction sent to the wrong contract | Destination is one of Blast's two BlastExit contracts, compiled in; manifests naming anything else are refused at load (`assertKnownBlastExit`). The SDK's `assess` accepts only contracts the adapter declares itself, never one named by data | data.ts, cli, sdk | holds; SDK rule added after the independent adapter review |
| Wrong chain | The app checks `eth_chainId` is 1, asks the wallet to switch, re-checks, and passes `chainId: 0x1` in the transaction so a wallet rejects it if the network changed in between | eth.ts | `chainId` field added in this review |
| Non-zero value or extra calls | `value: 0x0`; a single `claim` call; no approvals, permits or signatures are ever requested | eth.ts, cli | holds |
| A wallet that may not claim | The connected address must be the account or one of its redeemers from the proven leaf; otherwise nothing is sent. The claim is re-simulated from that exact address first | main.ts | holds |
| Smart wallets | A Safe's owners appear as redeemers in Blast's data; a lookup by an owner finds the Safe; funds go to whichever allowed address sends the claim, and the page says so before sending | main.ts | holds (tested on a real Safe) |
| Stale status | `claimed(account)` is read when the card renders and the claim is re-simulated immediately before sending, so a claim made in between surfaces as `AlreadyClaimed` and nothing is sent | main.ts | holds |
| Double send | The claim button is disabled from the first click; it is re-enabled only if nothing was sent | main.ts | fixed in this review |
| Already-executed claim | "Already claimed, remaining 0" and no claim button | main.ts | holds |
| Corrupted or forged data | Files must match the manifest's SHA-256; the tree must rebuild to Blast's root for that tree (compiled in) and `roots(root)` must be true on Ethereum; forged amounts, proofs, roots or senders are rejected by Blast's contract (shown live) | data.ts, main.ts | holds |
| Malicious X Layer RPC | It can withhold or serve wrong bytes; wrong bytes fail hashing and root checks, so it can deny service but cannot produce a valid wrong claim. A decoy seal is refused unless the processor reports it as the circuit's holder | data.ts, cli | holds |
| Malicious Ethereum RPC: status | `claimed`, `roots` and balances are asked of two independent providers; a disagreement is shown instead of an answer | eth.ts | holds |
| Malicious Ethereum RPC: misleading simulation | Simulations are asked of two independent groups of providers; only two different answers count as a disagreement (a provider that does not answer is not one) | eth.ts | fixed in this review; a first version wrongly reported rate limits as disagreement and was caught in browser testing |
| Malicious Ethereum RPC: fake receipt | A receipt is confirmed with a second provider; otherwise the page says only one provider has seen it | eth.ts | fixed in this review |
| Amount shown differs from amount claimed | Amounts shown come from the proven leaf, and the same leaf fields are encoded into the calldata; the walkaway harness also decodes the prepared calldata outside the browser | main.ts, walkaway | holds |
| Impersonating Blast or Polygon | The page is titled and labelled "Afterlight", "independent, not affiliated with Blast"; the footer repeats it for Blast, TapeOut and X Layer; no Blast or Polygon branding | index.html | holds |
| Phishing copies of the app | Out of our control. The destination contract and calldata are always shown and can be checked on any explorer | — | residual |

The worst a hostile infrastructure provider can do to a user of this flow is make them wait, or make them pay gas
for a claim that reverts. The payout path is Blast's contract: it pays only the account or its redeemers, so no
provider, package or page can redirect funds.
