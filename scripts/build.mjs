import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFileSync, chmodSync, mkdirSync, copyFileSync, writeFileSync } from "node:fs";

chmodSync("dist/cli.js", 0o755);
mkdirSync("site", { recursive: true });
for (const name of ["index.html", "app.css", "mark.svg"]) copyFileSync("web/" + name, "site/" + name);
writeFileSync("site/.nojekyll", "");
await build({
  entryPoints: ["web/app.ts"],
  bundle: true,
  minify: true,
  target: "es2022",
  outfile: "site/app.js",
  legalComments: "none",
});

// Build one portable file from exactly the same browser entry as the site.
// The CSP admits only the script embedded at build time.
const read = (path) => readFileSync(path, "utf8");
const logo = "data:image/svg+xml;base64," + readFileSync("site/mark.svg").toString("base64");
const script = read("site/app.js")
  .replace(/<\/script/gi, "<\\/script")
  .replace(/\r\n?/g, "\n");
const digest = createHash("sha256").update(script).digest("base64");
const html = read("site/index.html")
  .replaceAll("./mark.svg", logo)
  .replace('href="./index.html"', 'href=""')
  .replace("script-src 'self'", "script-src 'sha256-" + digest + "'")
  .replace('<link rel="stylesheet" href="./app.css" />', () => "<style>" + read("site/app.css") + "</style>")
  .replace('<script defer src="./app.js"></script>', "")
  .replace("</body>", () => "<script>" + script + "</script>\n</body>");
if (!html.includes("sha256-" + digest) || /<(script|link|img)\b[^>]+(?:src|href)="\.\//i.test(html))
  throw new Error("Portable build contains an unresolved asset or lacks a script hash");
mkdirSync("portable", { recursive: true });
writeFileSync(
  "portable/tablesprig.html",
  html.replace("</head>", () => "<!--\n" + read("LICENSE") + "-->\n</head>"),
);
copyFileSync("LICENSE", "site/LICENSE.txt");
