// SQL worker (FR-TB-10): parse, explain and format off the main thread. Only the dialect in
// use is loaded (code-split chunks). No network, no storage, no logging.

import { analyzeSql, detectSqlDialect, formatSql, parseSql } from "@nearside/toolbox";
import { loadSqlParser } from "@nearside/toolbox/sql-load";
import type { SqlRequest, SqlResponse } from "./protocol.js";

interface WorkerScope {
  onmessage: ((e: MessageEvent<SqlRequest>) => void) | null;
  postMessage(message: SqlResponse): void;
}
const ctx = self as unknown as WorkerScope;

async function handle(req: SqlRequest): Promise<SqlResponse> {
  const dialect = req.dialect === "auto" ? detectSqlDialect(req.sql) : req.dialect;
  const parser = await loadSqlParser(dialect);
  const parsed = parseSql(req.sql, dialect, parser);
  return {
    id: req.id,
    dialect,
    formatted: formatSql(req.sql, dialect),
    parse: parsed.ok ? { ok: true, statements: analyzeSql(parsed.statements, parser, dialect) } : parsed,
  };
}

ctx.onmessage = (e) => {
  handle(e.data).then(
    (r) => {
      ctx.postMessage(r);
    },
    () => {
      ctx.postMessage({ id: e.data.id, failed: true });
    },
  );
};
