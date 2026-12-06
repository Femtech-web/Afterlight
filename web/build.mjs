// Bundle the recovery app into one self-contained index.html (no external scripts, styles or fonts).
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const [out = "build/package/index.html", homePath] = process.argv.slice(2);
const home = homePath ? readFileSync(homePath, "utf8") : "null";
const res = await build({
  entryPoints: ["web/src/main.ts"], bundle: true, minify: true, format: "iife", target: "es2022", write: false,
  define: { __HOME__: home }, legalComments: "none",
});
const js = res.outputFiles[0].text;
const css = readFileSync("web/styles.css", "utf8");
const html = readFileSync("web/index.html", "utf8").replace("/*CSS*/", () => css).replace("/*JS*/", () => js.replace(/<\/script/gi, "<\\/script"));
mkdirSync(out.replace(/\/[^/]+$/, ""), { recursive: true });
writeFileSync(out, html);
console.log(`${out}: ${html.length} bytes`);
