import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Afterlight · recovery that outlives the app",
  description: "Reusable blockchain recovery infrastructure, preserved on X Layer through TapeOut. First complete case: every Blast L2 claim record, with proofs rebuilt on your device and checked against Ethereum.",
};

// The stylesheet is compiled by web/build.mjs and inlined with everything else.
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* TapeKit's gateway boots a site only from its root on a first visit; /?lite forwards to the emergency page. */}
        <script dangerouslySetInnerHTML={{ __html: `if(/[?&]lite(=|&|$)/.test(location.search))location.replace("recover.html"+location.search.replace(/[?&]lite(=[^&]*)?/,"").replace(/^&/,"?"))` }} />
      </head>
      <body className="bg-bg font-sans text-ink antialiased">{children}</body>
    </html>
  );
}
