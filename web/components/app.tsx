"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Loaded } from "../lib/data.ts";
import { applyOwnNodes, load, networkHosts, totals, trustLines, type TrustLine } from "../lib/app.ts";
import { REPO } from "./ui.tsx";
import { Home } from "./views/home.tsx";
import { Recover } from "./views/recover.tsx";
import { Developers } from "./views/developers.tsx";
import { Protocols } from "./views/protocols.tsx";
import { LifeboatView } from "./views/lifeboat.tsx";
import { Docs } from "./views/docs.tsx";
import { Proof } from "./views/proof.tsx";

export interface Live {
  loaded: Loaded | null;
  loadError: string | null;
  money: Awaited<ReturnType<typeof totals>> | null;
  trust: TrustLine[];
  net: ReturnType<typeof networkHosts>;
  refreshNetwork: () => void;
}
const LiveContext = createContext<Live>({ loaded: null, loadError: null, money: null, trust: [], net: { hosts: [], blast: false }, refreshNetwork: () => {} });
export const useLive = () => useContext(LiveContext);

const NAV = [["recover", "Recover"], ["developers", "Developers"], ["protocols", "Protocols"], ["lifeboat", "Lifeboat"], ["docs", "Docs"]] as const;
type View = "home" | (typeof NAV)[number][0] | "proof";

// One self-contained page (it must work from a saved file, a TapeKit gateway and the Lifeboat), so views are routed
// by the URL fragment: #/recover, #/docs/lifeboat, … A plain ?address= link opens Recover.
function route(): { view: View; rest: string } {
  const [view = "", ...rest] = location.hash.replace(/^#\/?/, "").split("/");
  if (["recover", "developers", "protocols", "lifeboat", "docs", "proof"].includes(view)) return { view: view as View, rest: rest.join("/") };
  return { view: new URLSearchParams(location.search).has("address") ? "recover" : "home", rest: "" };
}

export function App() {
  const [{ view, rest }, setRoute] = useState<{ view: View; rest: string }>({ view: "home", rest: "" });
  const [live, setLive] = useState<Omit<Live, "refreshNetwork">>({ loaded: null, loadError: null, money: null, trust: [], net: { hosts: [], blast: false } });
  const started = useRef(false);
  const refreshNetwork = useCallback(() => setLive((l) => ({ ...l, net: networkHosts() })), []);

  useEffect(() => {
    const onHash = () => { setRoute(route()); window.scrollTo(0, 0); };
    setRoute(route());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    applyOwnNodes();
    load().then((l) => {
      setLive((s) => ({ ...s, loaded: l }));
      totals(l).then((money) => setLive((s) => ({ ...s, money })), () => {});
      trustLines(l).then((trust) => setLive((s) => ({ ...s, trust })));
    }, (e) => setLive((s) => ({ ...s, loadError: (e as Error).message })));
  }, []);

  useEffect(() => {
    refreshNetwork();
    const t = setInterval(refreshNetwork, 2_000);
    return () => clearInterval(t);
  }, [refreshNetwork]);

  return (
    <LiveContext.Provider value={{ ...live, refreshNetwork }}>
      <a href="#main" className="sr-only focus:not-sr-only">Skip to content</a>
      <header className="mx-auto flex max-w-[1040px] flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-[18px]">
        <a href="#/" className="inline-flex items-center gap-2.5 font-bold tracking-[.02em] no-underline">
          <span className="size-3.5 rounded-full bg-[radial-gradient(circle_at_35%_35%,#ffd39a,var(--accent)_60%,transparent_70%)] shadow-[0_0_18px_var(--accent)]" aria-hidden="true" />
          Afterlight
        </a>
        <nav aria-label="Main" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[15px]">
          {NAV.map(([id, label]) => (
            <a key={id} href={`#/${id}`} aria-current={view === id ? "page" : undefined} className={view === id ? "font-semibold text-ink underline decoration-accent decoration-2 underline-offset-8" : "text-muted no-underline hover:text-ink"}>{label}</a>
          ))}
          <a href={REPO} target="_blank" rel="noopener noreferrer" className="text-muted no-underline hover:text-ink">GitHub ↗</a>
          <a href="#/proof" aria-current={view === "proof" ? "page" : undefined} className="rounded-full border border-accent px-3 py-1 font-semibold text-accent no-underline">Check our claims</a>
        </nav>
      </header>
      <main id="main" className="mx-auto max-w-[1040px] px-4">
        {view === "home" ? <Home />
          : view === "recover" ? <Recover example={rest === "example"} />
          : view === "developers" ? <Developers />
          : view === "protocols" ? <Protocols />
          : view === "lifeboat" ? <LifeboatView />
          : view === "docs" ? <Docs slug={rest} />
          : <Proof />}
      </main>
      <footer className="mx-auto mt-16 max-w-[1040px] border-t border-line px-4 pt-6 pb-10 text-sm text-muted">
        <p>Afterlight is open source (MIT) and independent: not affiliated with Blast, Polygon, TapeOut or X Layer. It never asks for a seed phrase or private key, never holds funds and charges nothing; claims go straight to each protocol&apos;s own contract. <a className="underline" href="recover.html">Lightweight version</a> · <a className="underline" href={REPO} target="_blank" rel="noopener noreferrer">Source</a> · Release 1.0.1</p>
      </footer>
    </LiveContext.Provider>
  );
}
