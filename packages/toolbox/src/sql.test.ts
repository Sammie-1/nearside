import { describe, expect, it } from "vitest";
import { analyzeSql, detectSqlDialect, formatSql, looksLikeSql, parseSql, tokenizeSql } from "./sql.js";
import type { SqlDialect, StatementSummary } from "./sql.js";
import { loadSqlParser } from "./sql-load.js";

async function explain(sql: string, dialect: SqlDialect = "postgresql"): Promise<StatementSummary[]> {
  const parser = await loadSqlParser(dialect);
  const r = parseSql(sql, dialect, parser);
  if (!r.ok) throw new Error(r.error);
  return analyzeSql(r.statements, parser, dialect);
}

describe("analyzeSql: explanations from the AST (FR-TB-10)", () => {
  it("walks a SELECT clause by clause", async () => {
    const [s] = await explain(
      "SELECT o.id, SUM(o.total) AS total FROM orders o JOIN customers c ON c.id = o.customer_id " +
        "LEFT JOIN items i USING (order_id) WHERE o.status = 'paid' GROUP BY o.id HAVING SUM(o.total) > 100 " +
        "ORDER BY total DESC LIMIT 10 OFFSET 20",
    );
    expect(s?.kind).toBe("select");
    expect(s?.tables).toEqual(["orders", "customers", "items"]);
    expect(s?.lines).toEqual([
      "Reads from orders (as o).",
      "Inner join customers (as c) on c.id = o.customer_id.",
      "Left join items (as i) using (order_id).",
      "Keeps only rows where o.status = 'paid'.",
      "Groups rows by o.id.",
      "Keeps only groups where SUM(o.total) > 100.",
      "Returns 2 columns: o.id, SUM(o.total) as total.",
      "Sorts by total descending.",
      "Returns at most 10 rows, skipping the first 20.",
    ]);
    expect(s?.risks).toEqual([]);
  });

  it("describes CTEs and counts subqueries", async () => {
    const [s] = await explain("WITH recent AS (SELECT id FROM orders) SELECT id FROM recent WHERE id IN (SELECT order_id FROM refunds)");
    expect(s?.lines[0]).toBe("Defines 1 named subquery (CTE): recent.");
    expect(s?.lines).toContain("Contains 1 subquery.");
  });

  it("explains INSERT, UPDATE and DELETE", async () => {
    const [ins] = await explain("INSERT INTO users (id, email) VALUES (1, 'a@b.io'), (2, 'c@d.io')");
    expect(ins?.lines).toEqual(["Inserts 2 rows into users (id, email)."]);
    const [upd] = await explain("UPDATE accounts SET balance = 0 WHERE id = 7");
    expect(upd?.lines).toEqual(["Updates rows in accounts.", "Sets balance = 0.", "Only rows where id = 7."]);
    expect(upd?.risks).toEqual([]);
    const [del] = await explain("DELETE FROM sessions WHERE expires_at < now()");
    expect(del?.lines[0]).toBe("Deletes rows from sessions.");
    expect(del?.risks).toEqual([]);
  });

  it("explains each statement of a script", async () => {
    const all = await explain("SELECT 1; UPDATE t SET a = 1 WHERE b = 2;");
    expect(all.map((s) => s.kind)).toEqual(["select", "update"]);
  });
});

describe("risk flags come from rules, not a model (FR-TB-10)", () => {
  const codes = async (sql: string, d: SqlDialect = "postgresql"): Promise<string[]> =>
    (await explain(sql, d)).flatMap((s) => s.risks.map((r) => `${r.code}:${r.severity}`));

  it.each([
    ["UPDATE accounts SET balance = 0", ["update-without-where:high"]],
    ["DELETE FROM sessions", ["delete-without-where:high"]],
    ["SELECT a.x FROM a JOIN b ON true CROSS JOIN c", ["cartesian-join:medium"]],
    ["SELECT a.x FROM a, b", ["cartesian-join:medium"]],
    ["SELECT * FROM users WHERE id = 1", ["select-star:info"]],
    ["DROP TABLE users", ["drop:high"]],
    ["TRUNCATE TABLE logs", ["truncate:high"]],
  ])("%s", async (sql, expected) => {
    expect(await codes(sql)).toEqual(expected);
  });

  it.each([
    "SELECT a.x FROM a, b WHERE a.id = b.a_id", // comma join with a condition
    "SELECT a.x FROM a JOIN b ON a.id = b.a_id",
    "UPDATE accounts SET balance = 0 WHERE id = 1",
    "SELECT id, name FROM users",
  ])("no flag: %s", async (sql) => {
    expect(await codes(sql)).toEqual([]);
  });
});

describe("dialects", () => {
  it.each([
    ["postgresql", "SELECT id::text FROM users WHERE name ILIKE 'a%' RETURNING id"],
    ["mysql", "SELECT `id` FROM `users` LIMIT 5, 10"],
    ["sqlite", "SELECT id FROM users LIMIT 10"],
    ["bigquery", "SELECT id FROM `proj.dataset.users` LIMIT 10"],
    ["transactsql", "SELECT TOP 10 [id] FROM [dbo].[users]"],
  ] as const)("%s parses", async (dialect, sql) => {
    const parser = await loadSqlParser(dialect);
    if (dialect === "postgresql") {
      // RETURNING belongs to DML; check a plain SELECT for this dialect instead.
      expect(parseSql("SELECT id::text FROM users WHERE name ILIKE 'a%'", dialect, parser).ok).toBe(true);
      return;
    }
    expect(parseSql(sql, dialect, parser).ok).toBe(true);
  });

  it("reads MySQL's LIMIT offset, count", async () => {
    const [s] = await explain("SELECT id FROM users LIMIT 5, 10", "mysql");
    expect(s?.lines).toContain("Returns at most 10 rows, skipping the first 5.");
  });

  it.each([
    ["SELECT TOP 5 [id] FROM [users]", "transactsql"],
    ["SELECT id FROM `proj.dataset.t`", "bigquery"],
    ["SELECT `id` FROM `users`", "mysql"],
    ["PRAGMA table_info(users)", "sqlite"],
    ["SELECT id::text FROM users", "postgresql"],
    ["SELECT '[not]' FROM t", "postgresql"], // brackets inside a string do not count
  ] as const)("detects %s as %s", (sql, dialect) => {
    expect(detectSqlDialect(sql)).toBe(dialect);
  });
});

describe("parse errors", () => {
  it("reports line and column", async () => {
    const parser = await loadSqlParser("postgresql");
    const r = parseSql("SELECT id\nFROM WHERE x = 1", "postgresql", parser);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.line).toBe(2);
    expect(r.column).toBeGreaterThan(0);
  });

  it("asks for input when empty", async () => {
    const r = parseSql("   ", "postgresql", await loadSqlParser("postgresql"));
    expect(r).toEqual({ ok: false, error: "Enter a SQL statement." });
  });
});

describe("looksLikeSql", () => {
  it.each(["SELECT 1", "  with x as (select 1) select * from x", "UPDATE t SET a = 1", "delete from t", "INSERT INTO t VALUES (1)"])(
    "yes: %s",
    (s) => {
      expect(looksLikeSql(s)).toBe(true);
    },
  );
  it.each(["select a book", "update me later", "I will delete it", '{"select": 1}'])("no: %s", (s) => {
    expect(looksLikeSql(s)).toBe(false);
  });
});

describe("formatSql", () => {
  const nonWs = (sql: string, d?: SqlDialect): string[] =>
    tokenizeSql(sql, d)
      .filter((t) => t.kind !== "ws")
      .map((t) => (t.kind === "word" ? t.text.toUpperCase() : t.text));

  const SAMPLES: readonly [string, SqlDialect][] = [
    ["select o.id, sum(o.total) as total from orders o left join items i on i.order_id = o.id and i.qty > 0 where o.created_at between '2024-01-01' and '2024-12-31' group by o.id order by total desc limit 10", "postgresql"],
    ["with r as (select id from orders where note = 'it''s -- not a comment') select * from r where id in (select order_id from refunds)", "postgresql"],
    ["UPDATE `users` SET `name` = 'O\\'Brien', age = 3 WHERE id = 1; DELETE FROM t", "mysql"],
    ["select top 5 [first name] from [dbo].[people] -- trailing comment\nwhere x = N'é'", "transactsql"],
    ["insert into t (a, b) values (1, 'x'), (2, 'y')", "sqlite"],
  ];

  it.each(SAMPLES)("changes only whitespace and keyword case: %s", (sql, d) => {
    expect(nonWs(formatSql(sql, d), d)).toEqual(nonWs(sql, d));
  });

  it.each(SAMPLES)("is idempotent: %s", (sql, d) => {
    const once = formatSql(sql, d);
    expect(formatSql(once, d)).toBe(once);
  });

  it("lays out clauses, lists, joins, conditions and subqueries", () => {
    expect(
      formatSql("select a, b from t join u on t.id = u.id and u.x > 1 where t.y between 1 and 5 or t.z in (select q from w) order by a desc"),
    ).toBe(
      [
        "SELECT",
        "  a,",
        "  b",
        "FROM t",
        "JOIN u ON t.id = u.id",
        "  AND u.x > 1",
        "WHERE t.y BETWEEN 1 AND 5",
        "  OR t.z IN (",
        "  SELECT",
        "    q",
        "  FROM w",
        ")",
        "ORDER BY",
        "  a DESC",
      ].join("\n"),
    );
  });

  it("keeps string literals byte for byte", () => {
    const sql = "select 'select  from  where' as s";
    expect(formatSql(sql)).toContain("'select  from  where'");
  });
});
