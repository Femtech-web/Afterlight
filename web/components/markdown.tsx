"use client";
import type { ReactNode } from "react";
import { REPO } from "./ui.tsx";

// A small Markdown renderer for the docs shipped in the package: headings, paragraphs, lists, tables, code blocks,
// quotes, links, bold and inline code. It builds React elements only (no HTML injection). Links between docs stay in
// the app; links to evidence and source open the public repository.
function href(target: string): { url: string; external: boolean } {
  if (/^https?:\/\//.test(target)) return { url: target, external: true };
  const doc = target.match(/^(?:\.\/)?([A-Z0-9-]+)\.md(#.*)?$/);
  if (doc) return { url: `#/docs/${doc[1]!.toLowerCase()}`, external: false };
  const path = target.replace(/^\.\//, "");
  return { url: `${REPO}/blob/main/${path.startsWith("../") ? path.slice(3) : `docs/${path}`}`, external: true };
}

function inline(text: string, key = 0): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)]+\))/g;
  let last = 0, m: RegExpExecArray | null, k = key;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("`")) out.push(<code key={k++} className="rounded bg-bg px-1 font-mono text-[0.9em]">{t.slice(1, -1)}</code>);
    else if (t.startsWith("**")) out.push(<b key={k++}>{inline(t.slice(2, -2), k * 100)}</b>);
    else {
      const [, label, target] = t.match(/^\[([^\]]+)\]\(([^)]+)\)$/)!;
      const h = href(target!);
      out.push(<a key={k++} className="underline" href={h.url} {...(h.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{inline(label!, k * 100)}</a>);
    }
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));

export function Markdown({ source }: { source: string }) {
  const lines = source.replace(/\r/g, "").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0, k = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) { i++; continue; }
    if (line.startsWith("```")) {
      const lang = line.slice(3).trim();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i]!.startsWith("```"); i++) body.push(lines[i]!);
      i++;
      blocks.push(<pre key={k++} className="my-3 overflow-x-auto rounded-card border border-line bg-bg p-3 font-mono text-[13px]" aria-label={lang || "code"}><code>{body.join("\n")}</code></pre>);
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const level = h[1]!.length;
      const cls = ["", "mt-2 mb-4 text-[30px] font-bold leading-tight", "mt-8 mb-3 text-[22px] font-semibold", "mt-6 mb-2 text-[18px] font-semibold", "mt-4 mb-2 font-semibold"][level]!;
      const Tag = (`h${level}`) as "h2";
      blocks.push(<Tag key={k++} className={cls}>{inline(h[2]!)}</Tag>);
      i++;
      continue;
    }
    if (line.trim().startsWith("|") && lines[i + 1]?.match(/^\s*\|?\s*:?-{3,}/)) {
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.trim().startsWith("|"); i++) rows.push(cells(lines[i]!));
      blocks.push(
        <div key={k++} className="my-4 overflow-x-auto">
          <table className="w-full border-collapse text-[14px]">
            <thead><tr>{head.map((c, j) => <th key={j} className="border-b border-line px-2 py-1.5 text-left align-bottom font-semibold">{inline(c)}</th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j} className="border-b border-line px-2 py-1.5 align-top">{inline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      for (; i < lines.length && (/^\s*([-*]|\d+\.)\s+/.test(lines[i]!) || /^\s{2,}\S/.test(lines[i]!)); i++) {
        if (/^\s*([-*]|\d+\.)\s+/.test(lines[i]!)) items.push(lines[i]!.replace(/^\s*([-*]|\d+\.)\s+/, ""));
        else items[items.length - 1] += ` ${lines[i]!.trim()}`;
      }
      const List = ordered ? "ol" : "ul";
      blocks.push(<List key={k++} className={`my-3 pl-6 ${ordered ? "list-decimal" : "list-disc"}`}>{items.map((t, j) => <li key={j} className="my-1">{inline(t)}</li>)}</List>);
      continue;
    }
    if (line.startsWith(">")) {
      const q: string[] = [];
      for (; i < lines.length && lines[i]!.startsWith(">"); i++) q.push(lines[i]!.replace(/^>\s?/, ""));
      blocks.push(<blockquote key={k++} className="my-3 border-l-2 border-accent pl-3 text-muted">{inline(q.join(" "))}</blockquote>);
      continue;
    }
    const para: string[] = [line.trim()];
    for (i++; i < lines.length && lines[i]!.trim() && !/^(#{1,4}\s|```|\s*\||>|\s*([-*]|\d+\.)\s+)/.test(lines[i]!); i++) para.push(lines[i]!.trim());
    blocks.push(<p key={k++} className="my-3">{inline(para.join(" "))}</p>);
  }
  return <div className="max-w-[820px]">{blocks}</div>;
}
