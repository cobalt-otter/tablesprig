# TableSprig

**用数据库结构和种子生成可复现的关联测试数据。** 为集成测试准备多表数据，在浏览器里验证边界场景，再把同一批数据写入本地 SQLite 数据库。

[打开工作台](https://cobalt-otter.github.io/tablesprig/) · [看分段演示](https://cobalt-otter.github.io/tablesprig/tour/zh.html) · [离线单文件](https://github.com/cobalt-otter/tablesprig/releases/latest/download/tablesprig.html) · [命令行安装包](https://github.com/cobalt-otter/tablesprig/releases/latest/download/tablesprig-0.1.0.tgz) · [English](README.md) · [API 与结构参考](docs/api.md) · [贡献指南](CONTRIBUTING.md)

[![TableSprig 工作台展示网店的数据表、关联关系、大客户与多语言场景，以及生成的客户记录](docs/workbench.png)](https://cobalt-otter.github.io/tablesprig/)

## 试试容易出问题的订单

[网店示例](examples/shop.json)包含 48 位客户、128 笔订单、360 条订单明细和 24 种商品。开启 **Power buyer** 和 **No orders**，点开第 2 位客户，可以看到恰好 32 笔订单，第 1 位客户则没有订单。开启 **Late delivery**，查看订单 1001，其实际到货日期晚于承诺日期。修改商品价格规则，明细金额和订单总额会一起更新。

[客服示例](examples/support.json)用可空的双列外键分配客服。点击工单外键的任一列就能找到对应的客服人员。可以测试无人接手的工单、收到 20 条回复的升级工单，也可以测试零回复工单。

- **Schema map** 显示表间关系。点击表头浏览数据，点击列修改生成规则，点击行号查看上下游关联。
- **Rules** 可调整行数、选项权重、空值比例、分布和跨表计算。**Edit schema** 支持 JSON 和受限的 SQL 语法。
- **Compare** 按表名和行位置与基准数据对比，显示前 100 个变化的单元格。换种子之前可先设置新基准。
- **Export** 可下载 JSON、SQL 脚本、INSERT 语句、CSV 压缩包或当前配置。配置会保存种子和场景定义。要在命令行复现，还需记下已启用的场景 ID。

在种子输入框中按 **Enter** 重新生成，按 **Shift+Enter** 换行。种子和模板会保留首尾空白。导入的值若包含回车符，工作台会显示带引号的 JSON 字符串，以区分 `\r\n` 和 `\n`。直接应用未修改的规则会保留原有配置，包括省略的默认选项。只要结构编辑器仍然打开，在 JSON 和 SQL 之间切换就会保留两个标签页的草稿。

工作台在单个标签页中运行，构建后可以直接用 `file://` 打开。无需服务端、遥测、CDN 或浏览器存储。刷新会重置当前会话。内置示例均为合成数据，邮箱使用 `example.test` 域名。

## 从源码运行

需要内置 `node:sqlite` 的 **Node.js 22.18 或更高版本**，推荐 Node 24 LTS。SQLite 可能向标准错误输出实验性功能提示。首次安装开发依赖和 Chromium 需要联网或预先准备好缓存。

```sh
npm ci --ignore-scripts
npm run build
node dist/cli.js validate --example shop
node dist/cli.js generate --example shop -s checkout-12 \
  -c no-orders -c whale -c late -c cancelled -c unicode -c boundary \
  -f sqlite -o checkout.db
```

直接打开 `site/index.html` 即可。整个 `site/` 目录就是可部署至 `/tablesprig/` 的 Pages 静态文件，所有资源均使用相对路径。验证工作流不会发布网站。

### 离线安装命令行工具

```sh
npm pack
# 将压缩包复制到已安装兼容版本 Node.js 的目标机器。
npm install --offline --ignore-scripts ./tablesprig-0.1.0.tgz
./node_modules/.bin/tablesprig validate --example support -c escalation
```

运行时没有 npm 依赖。压缩包包含 `dist/`、两个示例配置、文档和 `site/`。Windows 用户可使用对应的 `.cmd` 启动文件。

## 命令行

在源码目录使用 `node dist/cli.js`，也可以使用安装后的 `tablesprig` 命令。

```sh
tablesprig schema app.sql --rows 20 -o app.json
tablesprig schema closed.sqlite -o inspected.json
tablesprig validate app.json --seed ci-5
tablesprig generate --example shop --size customers=80 -c whale -f csv -o shop.zip
tablesprig generate --example support -c unassigned -f sql -o demo.sql
tablesprig generate --example shop -f inserts -o rows.sql
tablesprig generate app.json -f json -o fixtures.json
```

| 命令 | 作用 |
| --- | --- |
| `schema INPUT` | 将 `.sql`、`.db`、`.sqlite` 或 `.sqlite3` 转成 JSON 配置，也可检查并输出已有的 `.json` 配置 |
| `validate INPUT` | 使用指定行数、种子和场景完整试运行生成器 |
| `generate INPUT` | 输出 `json`（默认）、`sql`、`inserts`、`csv`（ZIP）或 `sqlite` |
| `--example shop` / `--example support` | 使用内置示例代替输入路径 |
| `--rows N` / `--size TABLE=N` | 指定 SQL 或 SQLite 导入时每表的默认行数（默认 10），或多次指定各表行数 |
| `-s TEXT` / `-c ID` | 覆盖种子或启用命名场景。重复 `-c` 可组合多个场景 |
| `-o PATH` | 创建新文件。二进制格式必须指定路径，文本默认输出到标准输出 |

不会覆盖已有的输出文件或符号链接。父目录必须存在，且文件系统须支持硬链接。TableSprig 在同级私有临时目录完成写入，再通过硬链接创建目标文件。请使用 `-o` 获得此保护。Shell 重定向可能在工具启动前就清空已有文件。

## 作为库使用

```ts
import { generate, parseDDL, toJSON } from "tablesprig";
import { writeSQLite } from "tablesprig/node";

const schema = parseDDL(`
  CREATE TABLE teams(id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE members(
    id INTEGER PRIMARY KEY,
    team_id INTEGER NOT NULL REFERENCES teams(id),
    email TEXT NOT NULL UNIQUE
  );
`, 8);
schema.tables.members.rows = 64;
const run = generate(schema, { seed: "team-demo" });
console.log(toJSON(run));
writeSQLite("teams.db", run);
```

浏览器和命令行共用纯 ESM 核心。独立的 Node 入口负责 SQLite 和文件写入。所有生成器、约束、场景和错误说明见[参考文档](docs/api.md)。

## 支持范围

- 整数、实数、布尔值、文本、日期和 UTC 时间戳均可设为必填或可空。支持单列或复合主键、唯一键和外键。关联目标必须是完整的非空主键或唯一键。
- 支持场景精确计数、指定关联、按父行设置权重或偏斜、以整数分计算金额及汇总、跨表取值、条件字段和日期偏移。拓扑排序会拒绝循环依赖和自引用。不支持多个外键共用一列。
- DDL 和 SQLite 结构导入共用受限的 `CREATE TABLE` 解析器。绝不执行输入的 SQL。检查 SQLite 时，通过只读且不可变的 URI 打开文件，仅查询 `main.sqlite_schema`。请使用已关闭、完成检查点且没有附属文件的独立数据库。工具不采样业务数据，也不连接网络数据库。
- 视图、显式索引、触发器、任意 `CHECK` 表达式、默认值、生成列和级联操作等不支持的对象或子句会导致验证失败。导入只还原支持的约束，不包含原始生成规则或实际行数。详见[语法与限制](docs/api.md#sql-input)。
- 新建 SQLite 文件使用 STRICT 表、参数绑定、外键约束和事务，并运行 `foreign_key_check` 和 `integrity_check`。`sql` 格式生成对应的建表和插入语句。CSV 保留原始文本，请将电子表格公式视为不可信内容，并按文本导入。
- 生成过程在内存中完成，最多 100 万行、800 万个单元格。浏览器限制为 2.5 万行、20 万个单元格。唯一值搜索有次数上限，即使存在可行解，也可能需要扩大取值范围或更换种子。出错时会提示位置，命令行以非零状态退出。

当整数或时间戳范围内的可选值超过 2³² 个时，生成器会使用第二条带种子的随机序列来保留低位。如果之前使用过开发版，请重新生成这些字段。自定义场景开关直接显示配置中的 ID。

要复现同一批数据，需要相同的 TableSprig 版本、配置、种子、各表行数和场景 ID。默认种子为 `sprig`。导入配置未指定种子且未修改时，导出配置仍会省略该字段。`when` 规则的每个分支都使用独立、可复现的随机序列。如曾使用修复前的开发版本，请重新生成在条件分支内进行随机抽样的数据。序列计算使用精确整数运算，每个结果都必须是安全整数。整数求和仅对实际选择该分支的行检查各项输入和中间总和。

合成数据可能与现实信息巧合重合，请只使用合成的字面值和表结构。

## 验证

```sh
./node_modules/.bin/playwright install --only-shell chromium
npm run check
```

测试覆盖 105,000 行数据生成、种子复现、关联金额与日期、复合关系、错误场景、临时数据库中的 SQL 执行、SQLite 完整性、命令行输出安全、离线安装，以及五种视口下的 Chromium 离线交互。网站和离线单文件版都经过了编辑前后配置及生成记录的一致性验证。ZIP 测试需要 `unzip` 工具。

[MIT 许可证](LICENSE) © 2026 cobalt-otter · [第三方声明](THIRD_PARTY_NOTICES.md)

完成构建后，可单独复制 `portable/tablesprig.html`，用浏览器打开即可离线编辑和导出。写入 SQLite 文件需要命令行版本。
