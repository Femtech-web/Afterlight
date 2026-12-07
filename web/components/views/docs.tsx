"use client";
import { useEffect, useState } from "react";
import { Markdown } from "../markdown.tsx";
import { REPO } from "../ui.tsx";

export const DOCS: [string, [string, string][]][] = [
  ["Getting started", [["What Afterlight is, and quick starts", "GETTING-STARTED"], ["How recovery works", "HOW-IT-WORKS"]]],
  ["Recover your assets", [["Recovering without any website", "RECOVER"], ["Polygon zkEVM recovery", "POLYGON-ZKEVM"]]],
  ["Developers", [["SDK installation and integration", "SDK"], ["Recovery adapters", "ADAPTERS"], ["Package format specification", "FORMAT"]]],
  ["Protocols", [["Protocol onboarding", "PROTOCOLS"], ["Mainnet deployment runbook", "RUNBOOK"], ["Independent copies and mirrors", "PRESERVATION"]]],
  ["Lifeboat", [["Lifeboat guide", "LIFEBOAT"], ["Sealing, upgradeability and versions", "UPGRADEABILITY"]]],
  ["Architecture and security", [["Guarantees, evidence and limits", "GUARANTEES"], ["Transaction security", "TX-SECURITY"], ["Engineering decisions", "DECISIONS"], ["Technology choices", "TECH-SELECTION"]]],
  ["Verification and evidence", [["The Walkaway Test", "WALKAWAY"], ["Benchmarks and mass recovery", "BENCHMARKS"], ["Engineering review", "ENGINEERING-REVIEW"], ["Discovery and outreach research", "OUTREACH"]]],
];
const FILES = new Map(DOCS.flatMap(([, items]) => items.map(([title, file]) => [file.toLowerCase(), { title, file }] as const)));

function Reader({ slug }: { slug: string }) {
  const doc = FILES.get(slug.split("#")[0]!) ?? { title: slug, file: slug.toUpperCase() };
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setText(null);
    setFailed(false);
    fetch(`docs/${doc.file}.md`).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status))))).then(setText, () => setFailed(true));
  }, [doc.file]);
  const github = `${REPO}/blob/main/docs/${doc.file}.md`;
  return (
    <section className="pt-6">
      <p className="text-sm"><a className="underline" href="#/docs">← All docs</a> · <a className="underline" href={github} target="_blank" rel="noopener noreferrer">View on GitHub</a></p>
      {text ? <Markdown source={text} />
        : failed ? <p>This copy of the page has no docs next to it (for example, a saved file). Read <a className="underline" href={github} target="_blank" rel="noopener noreferrer">{doc.title} on GitHub</a>; the same file is in the package on X Layer as <code>docs/{doc.file}.md</code>.</p>
        : <p className="text-muted">Loading {doc.title}…</p>}
    </section>
  );
}

export function Docs({ slug }: { slug: string }) {
  if (slug) return <Reader slug={slug} />;
  return (
    <>
      <section className="pt-8">
        <h1 className="mb-3 text-[clamp(30px,5vw,44px)] leading-tight font-bold">Documentation</h1>
        <p className="max-w-[780px] text-[18px]">Every document is part of the published package, stored on X Layer with the app, so it outlives this page&apos;s host too. Start with what you came to do.</p>
      </section>
      <div className="mt-8 grid gap-x-10 gap-y-8 md:grid-cols-2">
        {DOCS.map(([group, items]) => (
          <section key={group}>
            <h2 className="mb-2 text-[18px] font-semibold">{group}</h2>
            <ul className="m-0 list-none p-0">
              {items.map(([title, file]) => <li key={file} className="border-b border-line py-2"><a className="no-underline hover:underline" href={`#/docs/${file.toLowerCase()}`}>{title}</a></li>)}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
