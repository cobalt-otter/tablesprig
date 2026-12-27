import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, existsSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "tablesprig-pack-"));
const npm = (args, cwd) =>
  execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, encoding: "utf8" });
try {
  const [tar] = JSON.parse(
    npm(["pack", "--offline", "--ignore-scripts", "--json", "--pack-destination", dir]),
  );
  assert.equal(tar.filename, "tablesprig-0.1.0.tgz");
  const paths = tar.files.map((f) => f.path);
  for (const f of [
    "dist/index.js",
    "dist/cli.js",
    "dist/index.d.ts",
    "dist/node.js",
    "site/index.html",
    "site/app.js",
    "site/app.css",
    "site/mark.svg",
    "examples/support.json",
    "examples/shop.json",
    "README.md",
    "README.zh-CN.md",
    "CONTRIBUTING.md",
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "docs/workbench.png",
  ])
    assert.ok(paths.includes(f), f);
  assert.ok(!paths.some((p) => /^(web|test|src|node_modules)\//.test(p)));
  npm(
    [
      "install",
      "--prefix",
      dir,
      "--offline",
      "--no-fund",
      "--no-audit",
      "--ignore-scripts",
      join(dir, tar.filename),
    ],
    dir,
  );
  const bin = join(dir, "node_modules", ".bin", "tablesprig");
  const cli = (...args) => execFileSync(bin, args, { cwd: dir, encoding: "utf8" });
  assert.ok(existsSync(bin));
  assert.match(cli("validate", "--example", "shop"), /560 rows/);
  cli("generate", "--example", "support", "-c", "quiet", "-f", "sqlite", "-o", "sample.db");
  assert.equal(readFileSync(join(dir, "sample.db")).subarray(0, 15).toString(), "SQLite format 3");
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'import { generate } from "tablesprig"; import { writeSQLite } from "tablesprig/node"; if (!generate || !writeSQLite) process.exit(1);',
    ],
    { cwd: dir },
  );
  console.log(
    "Offline tarball installed, bin, SQLite, ESM exports and static assets verified · " + tar.size + " bytes",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
