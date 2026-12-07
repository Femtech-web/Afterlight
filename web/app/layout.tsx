import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Afterlight · Blast recovery",
  description: "Recover funds from Blast's L2 after its website is gone. Every proof is rebuilt on your device from data stored on X Layer through TapeOut, and checked against Blast's own contract on Ethereum.",
};

// The stylesheet is compiled by web/build.mjs and inlined with everything else.
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-bg font-sans text-ink antialiased">{children}</body>
    </html>
  );
}
