**Build reproducible relational test data without copying a production database.**

[Try the workbench](https://cobalt-otter.github.io/tablesprig/) · [简体中文](https://github.com/cobalt-otter/tablesprig/blob/v0.1.0/README.zh-CN.md) · [API and limits](https://github.com/cobalt-otter/tablesprig/blob/v0.1.0/docs/api.md)

Open `tablesprig.html` offline, start with the store, switch on **Power buyer** and **No orders**, and compare customers 1 and 2. Inspect the relationships, edit a rule or export the fixtures.

- `tablesprig-0.1.0.tgz` contains the CLI, TypeScript declarations, library, examples and workbench. Install with `npm install --offline --ignore-scripts ./tablesprig-0.1.0.tgz` on Node.js 22.18+ with built-in SQLite.
- `checkout-12-sample.zip` contains the 560-row shop dataset from the README with all six shop scenarios, in SQLite, SQL, JSON and zipped CSV.
- `tablesprig-0.1.0-site.zip` is a static site for self-hosting.

The SQL importer accepts a limited schema grammar. Workbench changes stay in memory until exported. Treat untrusted CSV fields as text and check `SHA256SUMS.txt` before use.
