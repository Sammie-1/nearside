// Loads node-sql-parser for one dialect on demand (FR-TB-10). Each dialect build is
// 200–300 KB, so apps import this only where SQL is used, and only the chosen dialect loads
// (bundle with code splitting). The builds contain no eval and make no network requests, so
// they run under the extension's and web app's strict CSP.

import type { SqlDialect, SqlParser } from "./sql.js";

type ParserCtor = new () => SqlParser;
type Module = { readonly Parser?: ParserCtor; readonly default?: { readonly Parser?: ParserCtor } };

// The builds are CommonJS: Node exposes module.exports as the default export, esbuild may
// expose Parser directly. Accept either.
const LOADERS: Readonly<Record<SqlDialect, () => Promise<unknown>>> = {
  postgresql: () => import("node-sql-parser/build/postgresql.js"),
  mysql: () => import("node-sql-parser/build/mysql.js"),
  sqlite: () => import("node-sql-parser/build/sqlite.js"),
  bigquery: () => import("node-sql-parser/build/bigquery.js"),
  transactsql: () => import("node-sql-parser/build/transactsql.js"),
};

const cache = new Map<SqlDialect, Promise<SqlParser>>();

export function loadSqlParser(dialect: SqlDialect): Promise<SqlParser> {
  let p = cache.get(dialect);
  if (!p) {
    p = LOADERS[dialect]().then((m) => {
      const mod = m as Module;
      const Parser = mod.Parser ?? mod.default?.Parser;
      if (!Parser) throw new Error(`no parser for ${dialect}`);
      return new Parser();
    });
    cache.set(dialect, p);
  }
  return p;
}
