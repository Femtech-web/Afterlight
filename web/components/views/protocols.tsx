"use client";
import { Code, REPO, Section } from "../ui.tsx";

export function Protocols() {
  return (
    <>
      <section className="pt-8">
        <h1 className="mb-3 text-[clamp(30px,5vw,44px)] leading-tight font-bold">Preserve your users&apos; recovery path before you shut down</h1>
        <p className="max-w-[780px] text-[18px]">When an L2, bridge or app winds down, its claim contract often keeps paying, but the data and website that produce the proofs go offline. A recovery package keeps that path open: your claim data, a way to rebuild every proof, and the app itself, stored on X Layer and checked by your own contract on Ethereum.</p>
      </section>

      <Section title="What your protocol needs" kicker="Fit">
        <ul className="list-disc pl-6">
          <li>Claims paid by a contract on a chain that keeps running (usually Ethereum), with no backend in the loop.</li>
          <li>A claim list or the data to rebuild it, and a proof the contract checks (for example a Merkle root it stores).</li>
          <li>Ideally, no admin who can pause or sweep the contract; if there is one, users should know.</li>
        </ul>
        <p className="text-muted">Afterlight cannot create a claim path that does not exist, extend a contract deadline or recover state that was never published.</p>
      </Section>

      <Section title="The workflow" kicker="Six steps">
        <ol className="list-decimal pl-6">
          <li className="my-2"><b>Prepare the data.</b> Mirror your claim list and check it against the roots your contract accepts. For Blast: 2,212,140 records, 65 trees, every root accepted on Ethereum.</li>
          <li className="my-2"><b>Choose or write an adapter.</b> An adapter knows one protocol: where entitlements come from, how they are proven, who may claim, how to tell if a claim was made, and which transaction claims. It implements <a className="underline" href="#/docs/adapters"><code>RecoveryAdapter</code></a>; the SDK adds the checks every protocol needs.</li>
          <li className="my-2"><b>Build the package.</b> Records in compact, sorted segments; a canonical manifest listing every file&apos;s SHA-256 (<a className="underline" href="#/docs/format">package format</a>).</li>
          <li className="my-2"><b>Validate against your contracts.</b> Rebuild every root, ask the contract whether it accepts each one, simulate a real claim, try forged ones.</li>
          <li className="my-2"><b>Publish through TapeOut.</b> Your own processor and container on X Layer; every file stored on chain; read back byte for byte through two independent node operators.</li>
          <li className="my-2"><b>Preserve independent access.</b> Pin a Lifeboat index, seal the package, print a recovery card, and keep copies elsewhere (mirrors, Arweave).</li>
        </ol>
        <Code>{`node --import tsx scripts/build/package.ts                         # build: manifest + every file
node afterlight.mjs verify --dir build/package                     # rebuild every root; ask the contract
node --import tsx scripts/deploy/xlayer.ts publish                 # store on X Layer through TapeOut
node --import tsx scripts/deploy/xlayer.ts verify                  # read back through two operators
node --import tsx scripts/deploy/xlayer.ts lifeboat                # pin the chunk index
node --import tsx scripts/deploy/xlayer.ts seal --i-approve-sealing  # irreversible
node --import tsx scripts/deploy/xlayer.ts card                    # the recovery card`}</Code>
        <p className="text-sm text-muted">Full walkthrough with costs: <a className="underline" href="#/docs/protocols">protocol onboarding</a> and the <a className="underline" href="#/docs/runbook">mainnet runbook</a>.</p>
      </Section>

      <Section title="Proof that it generalises: an adapter built without us" kicker="Independent">
        <p className="max-w-[780px]">An independent implementer was given only the specification and the SDK interface, not the Blast code, and asked to support a protocol Afterlight had never seen: a Uniswap-style <b>MerkleDistributor</b>. They built the contract, 20,000 claims, a package and an adapter, without changing Afterlight&apos;s core. All 27 end-to-end checks pass on a local chain: discovery, proof, simulation, a real claim sent by a third party, double-claim refusal, capsules, forged and doctored data. The gaps they found in our documents are answered one by one.</p>
        <Code>{`node --import tsx independent/merkle-distributor/src/e2e.ts   # about 7 s; starts and stops a local chain`}</Code>
        <p><a className="underline" href={`${REPO}/blob/main/independent/merkle-distributor/REPORT.md`} target="_blank" rel="noopener noreferrer">The implementer&apos;s report</a> · <a className="underline" href={`${REPO}/blob/main/independent/merkle-distributor/RESPONSE.md`} target="_blank" rel="noopener noreferrer">our responses</a> · <a className="underline" href={`${REPO}/tree/main/independent/merkle-distributor/src`} target="_blank" rel="noopener noreferrer">its adapter</a>. This is a demonstration on a local chain, not a published package.</p>
      </Section>

      <Section title="Polygon zkEVM: a second, harder case" kicker="Partial">
        <p className="max-w-[780px]">Polygon zkEVM shut down with two kinds of exits, and they need different things:</p>
        <ul className="list-disc pl-6">
          <li><b>Ordinary withdrawals made before the shutdown certificate: rebuilt completely.</b> One paced pass over public bridge logs (3,340 requests, 68 minutes, no chain replay) rebuilt all 62,258 exits, and the result reproduces exactly the exit root Ethereum recorded. 13,271 of them, bound for Ethereum, are still unclaimed, including 29.6 ETH in native withdrawals; a claim from one simulates successfully. Looking them up in this app is not built yet. <a className="underline" href="#/docs/polygon-zkevm">Details</a>.</li>
          <li><b>Shutdown-certificate payouts</b> (balances at shutdown) need the full list of addresses that held funds. That list is not public: building it means replaying the chain (about 70 hours of download plus execution) or Polygon publishing it. Until then, each user can preserve their own exits as a capsule while Polygon&apos;s claim API answers (<a className="underline" href="#/recover">Recover → Polygon zkEVM</a>).</li>
        </ul>
        <p className="text-sm text-muted">Polygon&apos;s bridge contracts are upgradeable by its governance; recovery holds while they stay as they are.</p>
      </Section>
    </>
  );
}
