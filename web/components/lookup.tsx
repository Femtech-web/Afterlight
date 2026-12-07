"use client";
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import type { ClaimSet } from "@afterlight/core";
import { accountsRedeemableBy, findClaims, type Claim, type Loaded } from "../lib/data.ts";
import { short } from "../lib/app.ts";
import { ClaimCard } from "./claim-card.tsx";

interface Found { claims: Claim[]; groups: { set: ClaimSet; accounts: Hex[]; claims: Claim[] }[]; took: string }

function AddressResult({ addr, loaded, start, onDone, title }: { addr: Hex; loaded: Loaded; start: boolean; onDone: () => void; title?: string }) {
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!start) return;
    let gone = false;
    (async () => {
      const t0 = performance.now();
      const [claims, redeemable] = await Promise.all([findClaims(loaded, addr), accountsRedeemableBy(loaded, addr)]);
      const groups: Found["groups"] = [];
      for (const r of redeemable) {
        const cs: Claim[] = [];
        for (const acc of r.accounts) cs.push(...(await findClaims(loaded, acc)).filter((c) => c.set.id === r.set.id));
        groups.push({ ...r, claims: cs });
      }
      if (!gone) setFound({ claims, groups, took: ((performance.now() - t0) / 1000).toFixed(1) });
    })().catch((e) => !gone && setError((e as Error).message)).finally(() => !gone && onDone());
    return () => { gone = true; };
  }, [start, addr, loaded, onDone]);

  return (
    <>
      {title ? <h3 className="mt-6 text-[17px] font-semibold">{title}</h3> : null}
      {error ? <p className="bad text-bad">{error}</p>
        : !found ? <p className="text-muted">{start ? "Fetching this address's tree from the archive (about 0.9 MB) and rebuilding it on your device…" : "Waiting for the address before it…"}</p>
        : !found.claims.length && !found.groups.length ? <p>No recovery entry for {short(addr)} in Blast&apos;s archive, and it is not an approved redeemer for any account. ({found.took} s)</p>
        : (
          <>
            {found.claims.map((c) => <ClaimCard key={`${c.set.id}:${c.leaf}`} c={c} owner={addr} loaded={loaded} />)}
            {found.groups.map((g) => (
              <div key={g.set.id}>
                <h3 className="mt-6 text-[17px] font-semibold">{short(addr)} is approved to claim for {g.accounts.length} account{g.accounts.length > 1 ? "s" : ""} ({g.set.label})</h3>
                {g.claims.map((c) => <ClaimCard key={`${c.set.id}:${c.leaf}`} c={c} owner={addr} loaded={loaded} />)}
              </div>
            ))}
            <p className="text-muted">Rebuilt and checked in {found.took} s.</p>
          </>
        )}
    </>
  );
}

export function Results({ addresses, loaded, onChange }: { addresses: string[]; loaded: Loaded; onChange: () => void }) {
  const [done, setDone] = useState(0);
  const [next] = useState(() => () => { setDone((d) => d + 1); onChange(); });
  if (addresses.length === 1) return <AddressResult addr={addresses[0] as Hex} loaded={loaded} start onDone={next} />;
  return (
    <>
      {addresses.map((a, i) => (
        <section key={a} className="multi">
          <AddressResult addr={a as Hex} loaded={loaded} start={i <= done} onDone={next} title={`${i + 1}/${addresses.length} · ${short(a)}`} />
        </section>
      ))}
    </>
  );
}
