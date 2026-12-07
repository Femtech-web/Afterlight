"use client";
import { useState, type ReactNode } from "react";

export const REPO = "https://github.com/Femtech-web/Afterlight";
export const EXAMPLE = "0x007fee34d1095c8b6be44a9030bf6305ea366848";
export const XLAYER_EXPLORER = (a: string) => `https://web3.okx.com/explorer/x-layer/address/${a}`;

export function Section({ title, kicker, children, id }: { title?: ReactNode; kicker?: string; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="my-10">
      {kicker ? <p className="mb-1 text-sm font-semibold tracking-wide text-accent uppercase">{kicker}</p> : null}
      {title ? <h2 className="mb-3 text-[24px] leading-tight font-semibold">{title}</h2> : null}
      {children}
    </section>
  );
}

// How a result was obtained; every demonstration says which of these it is.
const BADGE = {
  live: ["Live mainnet", "border-ok text-ok"],
  browser: ["Simulated in this browser", "border-warn text-warn"],
  fork: ["Recorded · fork-based fault injection", "border-line text-muted"],
  sim: ["Recorded · simulated providers", "border-line text-muted"],
  observed: ["Recorded · observed on mainnet", "border-line text-muted"],
  modeled: ["Modeled", "border-line text-muted"],
} as const;
export type Evidence = keyof typeof BADGE;
export function Badge({ kind }: { kind: Evidence }) {
  const [label, cls] = BADGE[kind];
  return <span className={`inline-block rounded-full border px-2 py-0.5 text-[12px] font-semibold whitespace-nowrap ${cls}`}>{label}</span>;
}

export function Disclosure({ summary, children, open }: { summary: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="my-3 rounded-card border border-line bg-panel px-4 py-3" open={open}>
      <summary className="cursor-pointer font-semibold">{summary}</summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

export function Code({ children, label }: { children: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="my-3 rounded-card border border-line bg-bg">
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5 text-[12px] text-muted">
        <span>{label ?? "shell"}</span>
        <button className="cursor-pointer underline" onClick={() => navigator.clipboard?.writeText(children).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</button>
      </div>
      <pre className="m-0 overflow-x-auto p-3 font-mono text-[13px] leading-relaxed"><code>{children}</code></pre>
    </div>
  );
}

export const btn = "inline-block rounded-full border px-[18px] py-[11px] cursor-pointer no-underline disabled:cursor-not-allowed disabled:opacity-45";
export const primaryBtn = `${btn} border-accent bg-accent font-semibold text-accent-ink`;
export const ghostBtn = `${btn} border-line bg-transparent text-ink hover:border-muted`;
export const field = "min-w-0 flex-[1_1_320px] rounded-card border border-line bg-panel px-4 py-3 font-mono text-[14px] text-ink placeholder:text-muted";

export function Ext({ href, children }: { href: string; children: ReactNode }) {
  return <a className="underline" href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}
