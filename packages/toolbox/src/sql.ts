// SQL tool core (FR-TB-10): parse with the dialect's parser, then explain and flag risks from
// the AST alone, so explanations are facts the parser established (PRD: deterministic first).
// The parser is injected (see sql-load.ts) so this module stays light and testable.

export type SqlDialect = "postgresql" | "mysql" | "sqlite" | "bigquery" | "transactsql";

export const SQL_DIALECTS: readonly SqlDialect[] = ["postgresql", "mysql", "sqlite", "bigquery", "transactsql"];

export const SQL_DIALECT_NAMES: Readonly<Record<SqlDialect, string>> = {
  postgresql: "PostgreSQL",
  mysql: "MySQL",
  sqlite: "SQLite",
  bigquery: "BigQuery",
  transactsql: "T-SQL (SQL Server)",
};

/** The slice of node-sql-parser's Parser this module uses. */
export interface SqlParser {
  astify(sql: string, opt?: { database?: string }): unknown;
  exprToSQL(expr: unknown, opt?: { database?: string }): string;
}

export type SqlParseResult =
  | { readonly ok: true; readonly statements: readonly unknown[] }
  | { readonly ok: false; readonly error: string; readonly line?: number; readonly column?: number };

export type SqlRiskCode =
  | "update-without-where"
  | "delete-without-where"
  | "cartesian-join"
  | "select-star"
  | "drop"
  | "truncate";

export interface SqlRisk {
  readonly code: SqlRiskCode;
  readonly severity: "high" | "medium" | "info";
  readonly message: string;
}

export interface StatementSummary {
  /** Lower-case statement type from the parser: select, update, insert, … */
  readonly kind: string;
  readonly tables: readonly string[];
  /** Step-by-step explanation, one fact per line. */
  readonly lines: readonly string[];
  readonly risks: readonly SqlRisk[];
}

type Obj = Readonly<Record<string, unknown>>;
const obj = (x: unknown): Obj | undefined => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Obj) : undefined);
const arr = (x: unknown): readonly unknown[] => (Array.isArray(x) ? x : []);
const str = (x: unknown): string | undefined => (typeof x === "string" ? x : undefined);

/** Names come as "x", { type: "default", value: "x" } or { expr: { value: "x" } }. */
function nameOf(x: unknown): string | undefined {
  const s = str(x);
  if (s !== undefined) return s;
  const o = obj(x);
  if (!o) return undefined;
  return str(o.value) ?? nameOf(o.expr) ?? nameOf(o.name);
}

const MAX_SHOWN = 8;
const MAX_EXPR = 160;

function list(items: readonly string[]): string {
  const shown = items.slice(0, MAX_SHOWN).join(", ");
  return items.length > MAX_SHOWN ? `${shown}, … (${String(items.length)} in all)` : shown;
}

/** A literal from the AST (LIMIT/OFFSET values) as text. */
function scalar(x: unknown): string {
  return typeof x === "number" || typeof x === "string" ? String(x) : "?";
}

function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

/** Parses one or more statements. Errors carry the parser's line and column when known. */
export function parseSql(sql: string, dialect: SqlDialect, parser: SqlParser): SqlParseResult {
  if (sql.trim() === "") return { ok: false, error: "Enter a SQL statement." };
  try {
    const ast = parser.astify(sql, { database: dialect });
    return { ok: true, statements: Array.isArray(ast) ? ast : [ast] };
  } catch (e) {
    const start = obj(obj(obj(e)?.location)?.start);
    const line = typeof start?.line === "number" ? start.line : undefined;
    const column = typeof start?.column === "number" ? start.column : undefined;
    const raw = e instanceof Error ? e.message : "Could not parse this statement.";
    // Parser messages list every expected token; keep them readable.
    const message = raw.length > 200 ? `${raw.slice(0, 200)}…` : raw;
    return { ok: false, error: message, ...(line === undefined ? {} : { line }), ...(column === undefined ? {} : { column }) };
  }
}

class Explainer {
  constructor(
    private readonly parser: SqlParser,
    private readonly dialect: SqlDialect,
  ) {}

  /** Expression text, with identifier quotes the parser adds removed when not needed. */
  expr(node: unknown): string {
    let text: string;
    try {
      text = this.parser.exprToSQL(node, { database: this.dialect });
    } catch {
      return "(expression)";
    }
    text = text.replace(/["`]([A-Za-z_][A-Za-z0-9_]*)["`]/g, "$1");
    return text.length > MAX_EXPR ? `${text.slice(0, MAX_EXPR)}…` : text;
  }

  table(item: Obj): string {
    const t = str(item.table) ?? "(subquery)";
    const db = str(item.db);
    return db ? `${db}.${t}` : t;
  }

  /** Alias, ignoring the PostgreSQL build's habit of reading CROSS in "a CROSS JOIN b" as one. */
  alias(item: Obj): string {
    const as = nameOf(item.as);
    return as && as.toUpperCase() !== "CROSS" ? ` (as ${as})` : "";
  }

  isStar(col: unknown): boolean {
    const e = obj(obj(col)?.expr);
    return e?.type === "column_ref" && nameOf(e.column) === "*";
  }

  columnLabel(col: unknown): string {
    const c = obj(col);
    if (!c) return "(column)";
    const as = nameOf(c.as);
    const text = this.expr(c.expr);
    return as ? `${text} as ${as}` : text;
  }

  /** Counts SELECTs nested in expressions or FROM (not the statement itself, not CTE bodies). */
  subqueries(node: unknown, top = true): number {
    let n = 0;
    // The parser can reference one subquery's AST from two places; count each object once.
    const seen = new Set<object>();
    const visit = (x: unknown, isTop: boolean): void => {
      if (Array.isArray(x)) {
        for (const y of x) visit(y, false);
        return;
      }
      const o = obj(x);
      if (!o || seen.has(o)) return;
      seen.add(o);
      if (!isTop && o.type === "select") n++;
      for (const [k, v] of Object.entries(o)) {
        if (k === "with" || k === "_next") continue;
        visit(v, false);
      }
    };
    visit(node, top);
    return n;
  }

  fromLines(from: readonly unknown[], hasWhere: boolean, risks: SqlRisk[]): { tables: string[]; lines: string[] } {
    const tables: string[] = [];
    const lines: string[] = [];
    from.forEach((f, i) => {
      const item = obj(f);
      if (!item) return;
      const name = this.table(item);
      tables.push(name);
      const join = str(item.join);
      if (i === 0) {
        lines.push(`Reads from ${name}${this.alias(item)}.`);
      } else if (join) {
        const using = arr(item.using).map(nameOf).filter((u): u is string => u !== undefined);
        if (item.on) {
          lines.push(`${join.charAt(0)}${join.slice(1).toLowerCase()} ${name}${this.alias(item)} on ${this.expr(item.on)}.`);
        } else if (using.length) {
          lines.push(`${join.charAt(0)}${join.slice(1).toLowerCase()} ${name}${this.alias(item)} using (${using.join(", ")}).`);
        } else {
          lines.push(`Joins ${name}${this.alias(item)} with no join condition: every row pairs with every row.`);
          risks.push({
            code: "cartesian-join",
            severity: "medium",
            message: `The join with ${name} has no condition, so it returns every combination of rows.`,
          });
        }
      } else {
        lines.push(`Also reads ${name}${this.alias(item)} (comma join; any condition is in the WHERE clause).`);
        if (!hasWhere) {
          risks.push({
            code: "cartesian-join",
            severity: "medium",
            message: `${name} is listed in FROM with no WHERE condition, so every combination of rows is returned.`,
          });
        }
      }
    });
    return { tables, lines };
  }

  select(s: Obj): { tables: string[]; lines: string[]; risks: SqlRisk[] } {
    // Count before rendering: the parser's exprToSQL adds nodes to the AST it is given.
    const subs = this.subqueries(s);
    const lines: string[] = [];
    const risks: SqlRisk[] = [];
    const ctes = arr(s.with).map((w) => nameOf(obj(w)?.name)).filter((n): n is string => n !== undefined);
    if (ctes.length) lines.push(`Defines ${plural(ctes.length, "named subquery (CTE)", "named subqueries (CTEs)")}: ${list(ctes)}.`);

    const from = Array.isArray(s.from) ? s.from : s.from ? [s.from] : [];
    const { tables, lines: fromLines } = this.fromLines(from, Boolean(s.where), risks);
    lines.push(...fromLines);

    if (s.where) lines.push(`Keeps only rows where ${this.expr(s.where)}.`);
    const groupCols = Array.isArray(s.groupby) ? s.groupby : arr(obj(s.groupby)?.columns);
    if (groupCols.length) lines.push(`Groups rows by ${list(groupCols.map((g) => this.expr(g)))}.`);
    if (s.having) lines.push(`Keeps only groups where ${this.expr(Array.isArray(s.having) ? s.having[0] : s.having)}.`);

    const columns = arr(s.columns);
    if (columns.some((c) => this.isStar(c)) || s.columns === "*") {
      lines.push("Returns every column (*).");
      risks.push({
        code: "select-star",
        severity: "info",
        message: "SELECT * returns every column; on wide tables, list only the columns you need.",
      });
    } else if (columns.length) {
      lines.push(`Returns ${plural(columns.length, "column", "columns")}: ${list(columns.map((c) => this.columnLabel(c)))}.`);
    }
    const distinct = obj(s.distinct)?.type ?? s.distinct;
    if (typeof distinct === "string" && distinct.toUpperCase() === "DISTINCT") lines.push("Removes duplicate rows (DISTINCT).");

    const order = arr(s.orderby).map((o) => {
      const ob = obj(o);
      const dir = str(ob?.type);
      return `${this.expr(ob?.expr)}${dir && dir.toUpperCase() === "DESC" ? " descending" : ""}`;
    });
    if (order.length) lines.push(`Sorts by ${list(order)}.`);

    const limitValues = arr(obj(s.limit)?.value).map((v) => obj(v)?.value);
    const [first, second] = limitValues;
    if (first !== undefined) {
      const sep = str(obj(s.limit)?.seperator);
      // "LIMIT a, b" (MySQL) is offset a, count b; "LIMIT a OFFSET b" is count a, offset b.
      const count = sep === "," ? second : first;
      const offset = sep === "," ? first : second;
      lines.push(`Returns at most ${scalar(count)} rows${offset !== undefined ? `, skipping the first ${scalar(offset)}` : ""}.`);
    }
    if (subs) lines.push(`Contains ${plural(subs, "subquery", "subqueries")}.`);
    const next = obj(s._next);
    if (next) lines.push(`Then combines the result with another query using ${str(s.set_op)?.toUpperCase() ?? "a set operation"}.`);
    return { tables, lines, risks };
  }

  statement(st: unknown): StatementSummary {
    const s = obj(st) ?? {};
    const kind = (str(s.type) ?? "unknown").toLowerCase();
    if (kind === "select") return { kind, ...this.select(s) };

    const subs = this.subqueries(s); // before rendering: exprToSQL adds nodes to the AST
    const lines: string[] = [];
    const risks: SqlRisk[] = [];
    const targets = arr(s.table).length ? arr(s.table) : arr(s.name);
    const tables = targets.map((t) => (obj(t) ? this.table(obj(t) ?? {}) : (nameOf(t) ?? "(table)")));
    const target = list(tables) || "(table)";

    if (kind === "update") {
      lines.push(`Updates rows in ${target}.`);
      const sets = arr(s.set).map((x) => {
        const o = obj(x);
        return `${nameOf(o?.column) ?? "(column)"} = ${this.expr(o?.value)}`;
      });
      if (sets.length) lines.push(`Sets ${list(sets)}.`);
      if (s.where) lines.push(`Only rows where ${this.expr(s.where)}.`);
      else {
        lines.push("Has no WHERE clause: every row in the table is changed.");
        risks.push({ code: "update-without-where", severity: "high", message: `UPDATE without WHERE changes every row in ${target}.` });
      }
    } else if (kind === "delete") {
      const from = arr(s.from).map((f) => this.table(obj(f) ?? {}));
      const what = list(from.length ? from : tables) || "(table)";
      lines.push(`Deletes rows from ${what}.`);
      if (s.where) lines.push(`Only rows where ${this.expr(s.where)}.`);
      else {
        lines.push("Has no WHERE clause: every row is deleted.");
        risks.push({ code: "delete-without-where", severity: "high", message: `DELETE without WHERE removes every row from ${what}.` });
      }
    } else if (kind === "insert" || kind === "replace") {
      const cols = arr(s.columns).map(nameOf).filter((c): c is string => c !== undefined);
      const values = obj(s.values);
      const rows = values?.type === "values" ? arr(values.values).length : undefined;
      lines.push(
        rows !== undefined
          ? `Inserts ${plural(rows, "row", "rows")} into ${target}${cols.length ? ` (${list(cols)})` : ""}.`
          : `Inserts the result of a query into ${target}${cols.length ? ` (${list(cols)})` : ""}.`,
      );
    } else if (kind === "drop") {
      lines.push(`Drops ${str(s.keyword) ?? "object"} ${target}.`);
      risks.push({ code: "drop", severity: "high", message: `DROP permanently removes ${target} and its data.` });
    } else if (kind === "truncate") {
      lines.push(`Empties ${target}.`);
      risks.push({ code: "truncate", severity: "high", message: `TRUNCATE removes every row from ${target}, usually without a way to roll back.` });
    } else if (kind === "create") {
      lines.push(`Creates ${str(s.keyword) ?? "an object"} ${target}.`);
    } else if (kind === "alter") {
      lines.push(`Alters ${target}.`);
    } else {
      lines.push(`Runs a ${kind.toUpperCase()} statement.`);
    }
    if (subs) lines.push(`Contains ${plural(subs, "subquery", "subqueries")}.`);
    return { kind, tables, lines, risks };
  }
}

/** Explains each parsed statement and flags risks, from the AST only (FR-TB-10). */
export function analyzeSql(statements: readonly unknown[], parser: SqlParser, dialect: SqlDialect): StatementSummary[] {
  const ex = new Explainer(parser, dialect);
  return statements.map((s) => ex.statement(s));
}

/** Best guess at the dialect from syntax only dialects share rarely; PostgreSQL otherwise. */
export function detectSqlDialect(sql: string): SqlDialect {
  const s = sql.replace(/'(?:[^']|'')*'/g, "''"); // ignore string contents
  if (/\[[A-Za-z_][\w ]*\]|\bTOP\s*\(?\d|\bGETDATE\s*\(|\bNVARCHAR\b|\bISNULL\s*\(|^\s*GO\s*$/im.test(s)) return "transactsql";
  if (/`[\w-]+\.[\w-]+(?:\.[\w-]+)?`|\bSTRUCT\s*</i.test(s) || /\bSAFE_CAST\s*\(|\bARRAY\s*</i.test(s)) return "bigquery";
  if (/`|\bAUTO_INCREMENT\b|\bENGINE\s*=|\bLIMIT\s+\d+\s*,\s*\d+/i.test(s)) return "mysql";
  if (/\bPRAGMA\b|\bAUTOINCREMENT\b|\bWITHOUT\s+ROWID\b/i.test(s)) return "sqlite";
  return "postgresql";
}

/** Cheap check for "this selection is probably SQL" (before loading a parser). */
export function looksLikeSql(text: string): boolean {
  // SELECT needs query shape after it ("select a book" is prose): *, DISTINCT/TOP, or a first
  // expression followed by a comma, FROM, AS, "(" or the end.
  const select = /^\s*(?:\(\s*)?SELECT\s+(?:\*|DISTINCT\b|TOP\b|[\w."`[\]]+\s*(?:,|\(|$|;|\bFROM\b|\bAS\b))/i;
  const other = /^\s*(?:WITH\s+(?:RECURSIVE\s+)?\w+\s+AS\s*\(|INSERT\s+INTO\b|UPDATE\s+\S+\s+SET\b|DELETE\s+FROM\b|CREATE\s+(?:TABLE|VIEW|INDEX)\b|DROP\s+TABLE\b|ALTER\s+TABLE\b|TRUNCATE\b)/i;
  return select.test(text) || other.test(text);
}

// ── Formatter ─────────────────────────────────────────────────────────────────────────────
// Token-based, so it never needs a successful parse and never changes literals, quoted
// identifiers or comments: only whitespace and keyword case change.

type TokKind = "ws" | "comment" | "line-comment" | "string" | "ident" | "number" | "word" | "punct";
interface Tok {
  readonly kind: TokKind;
  readonly text: string;
}

const MULTI_PUNCT = ["->>", "::", "<=", ">=", "<>", "!=", "||", "->", "=>"];

function readQuoted(sql: string, i: number, close: string, backslashEscapes: boolean): number {
  let j = i + 1;
  while (j < sql.length) {
    const c = sql[j];
    if (backslashEscapes && c === "\\") {
      j += 2;
      continue;
    }
    if (c === close) {
      if (sql[j + 1] === close && close !== "]") {
        j += 2; // doubled quote escapes itself
        continue;
      }
      return j + 1;
    }
    j++;
  }
  return sql.length; // unterminated: keep the rest as one token
}

export function tokenizeSql(sql: string, dialect: SqlDialect = "postgresql"): Tok[] {
  const toks: Tok[] = [];
  const backslash = dialect === "mysql" || dialect === "bigquery";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i] ?? "";
    const rest = sql.slice(i, i + 3);
    let end = i + 1;
    let kind: TokKind;
    if (/\s/.test(c)) {
      while (end < sql.length && /\s/.test(sql[end] ?? "")) end++;
      kind = "ws";
    } else if (rest.startsWith("--") || (c === "#" && dialect === "mysql")) {
      const nl = sql.indexOf("\n", i);
      end = nl === -1 ? sql.length : nl;
      kind = "line-comment";
    } else if (rest.startsWith("/*")) {
      const close = sql.indexOf("*/", i + 2);
      end = close === -1 ? sql.length : close + 2;
      kind = "comment";
    } else if (c === "'") {
      end = readQuoted(sql, i, "'", backslash);
      kind = "string";
    } else if (c === '"') {
      end = readQuoted(sql, i, '"', backslash);
      kind = dialect === "mysql" || dialect === "bigquery" ? "string" : "ident";
    } else if (c === "`") {
      end = readQuoted(sql, i, "`", false);
      kind = "ident";
    } else if (c === "[" && dialect === "transactsql") {
      end = readQuoted(sql, i, "]", false);
      kind = "ident";
    } else if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(sql[i + 1] ?? ""))) {
      while (end < sql.length && /[0-9.eE_]/.test(sql[end] ?? "")) end++;
      kind = "number";
    } else if (/[\p{L}_@#$]/u.test(c)) {
      while (end < sql.length && /[\p{L}\p{N}_$@#]/u.test(sql[end] ?? "")) end++;
      // N'…', E'…', X'…', B'…': a prefixed string stays one token.
      if (sql[end] === "'" && /^(?:N|E|X|B|U&|R|BR|RB)$/i.test(sql.slice(i, end))) {
        end = readQuoted(sql, end, "'", backslash);
        kind = "string";
      } else {
        kind = "word";
      }
    } else {
      const multi = MULTI_PUNCT.find((m) => sql.startsWith(m, i));
      end = i + (multi?.length ?? 1);
      kind = "punct";
    }
    toks.push({ kind, text: sql.slice(i, end) });
    i = end;
  }
  return toks;
}

const KEYWORDS = new Set(
  (
    "SELECT FROM WHERE AND OR NOT GROUP BY ORDER HAVING LIMIT OFFSET JOIN INNER LEFT RIGHT FULL OUTER CROSS " +
    "ON USING AS INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE VIEW INDEX DROP ALTER ADD COLUMN UNION ALL " +
    "INTERSECT EXCEPT DISTINCT CASE WHEN THEN ELSE END IN IS NULL LIKE ILIKE BETWEEN EXISTS WITH RECURSIVE " +
    "RETURNING ASC DESC TOP TRUNCATE PRIMARY KEY FOREIGN REFERENCES DEFAULT UNIQUE CONSTRAINT IF OVER " +
    "PARTITION WINDOW FETCH NEXT ROWS ONLY INTERVAL CAST TRUE FALSE"
  ).split(" "),
);
/** Start a new line at the current block's indentation. */
const CLAUSES = new Set([
  "SELECT", "FROM", "WHERE", "GROUP", "ORDER", "HAVING", "LIMIT", "OFFSET", "UNION", "INTERSECT", "EXCEPT",
  "VALUES", "SET", "RETURNING", "INSERT", "UPDATE", "DELETE", "WITH", "WINDOW", "FETCH",
]);
const JOIN_STARTERS = new Set(["JOIN", "INNER", "LEFT", "RIGHT", "FULL", "CROSS"]);
/** Clauses whose comma-separated items go one per line. */
const LIST_CLAUSES = new Set(["SELECT", "GROUP", "ORDER", "SET", "RETURNING"]);
/** No space before these… */
const NO_SPACE_BEFORE = new Set([",", ")", ";", ".", "::", "]"]);
/** …and none after these. */
const NO_SPACE_AFTER = new Set(["(", ".", "::", "["]);
const INDENT = "  ";

/**
 * Formats SQL: one clause per line, list items one per line, AND/OR on their own lines,
 * subqueries indented, keywords upper-cased. Literals, identifiers and comments are untouched.
 */
export function formatSql(sql: string, dialect: SqlDialect = "postgresql"): string {
  const toks = tokenizeSql(sql, dialect).filter((t) => t.kind !== "ws");
  let out = "";
  // Each "(" pushes whether it opened an indented block (a subquery) or an inline group.
  const parens: boolean[] = [];
  // The current clause of each enclosing block, so a subquery does not lose the outer one.
  const clauses: string[] = [];
  let blockDepth = 0;
  let clause = "";
  let betweenOpen = false; // "BETWEEN a AND b": that AND is not a condition boundary
  let atLineStart = true;
  const newline = (extra = 0): void => {
    out = out.replace(/[ \t]+$/, "");
    if (out !== "") out += "\n";
    out += INDENT.repeat(blockDepth + extra);
    atLineStart = true;
  };
  const inlineDepth = (): number => parens.filter((b) => !b).length;
  const nextWord = (k: number): string | undefined => {
    for (let j = k + 1; j < toks.length; j++) {
      const t = toks[j];
      if (t && t.kind === "word") return t.text.toUpperCase();
      if (t && t.kind !== "comment") return undefined;
    }
    return undefined;
  };

  toks.forEach((t, k) => {
    const upper = t.text.toUpperCase();
    const isKeyword = t.kind === "word" && KEYWORDS.has(upper);
    const text = isKeyword ? upper : t.text;
    const prev = toks[k - 1];

    if (t.kind === "word" && upper === "BETWEEN") betweenOpen = true;
    if (t.kind === "word" && isKeyword && inlineDepth() === 0) {
      const prevUpper = prev?.text.toUpperCase();
      const joinStart = JOIN_STARTERS.has(upper) && (upper === "JOIN" || nextWord(k) === "JOIN" || nextWord(k) === "OUTER");
      const continuesJoin = (upper === "JOIN" || upper === "OUTER") && prevUpper !== undefined && (JOIN_STARTERS.has(prevUpper) || prevUpper === "OUTER");
      if (CLAUSES.has(upper) || (joinStart && !continuesJoin)) {
        newline();
        clause = upper;
      } else if (upper === "AND" && betweenOpen) {
        betweenOpen = false;
      } else if (upper === "AND" || upper === "OR") {
        newline(1);
      }
    }

    if (t.kind === "punct" && t.text === ")") {
      const wasBlock = parens.pop() ?? false;
      if (wasBlock) {
        blockDepth = Math.max(0, blockDepth - 1);
        clause = clauses.pop() ?? "";
        newline();
      }
    }

    const space =
      !atLineStart &&
      out !== "" &&
      !NO_SPACE_BEFORE.has(t.text) &&
      !(prev && NO_SPACE_AFTER.has(prev.text)) &&
      // f(x): no space between a function name and "(", but keep "IN (", "AS (", "VALUES (".
      !(t.text === "(" && prev?.kind === "word" && !KEYWORDS.has(prev.text.toUpperCase()));
    if (space) out += " ";
    out += text;
    atLineStart = false;

    if (t.kind === "line-comment") newline();
    if (t.kind === "punct" && t.text === "(") {
      // A subquery opens an indented block; its SELECT starts its own line.
      const block = nextWord(k) === "SELECT" || nextWord(k) === "WITH";
      parens.push(block);
      if (block) {
        blockDepth++;
        clauses.push(clause);
      }
    } else if (t.kind === "punct" && t.text === "," && inlineDepth() === 0 && LIST_CLAUSES.has(clause)) {
      newline(1);
    } else if (t.kind === "punct" && t.text === ";") {
      out += "\n";
      clause = "";
      newline();
    } else if (t.kind === "word" && LIST_CLAUSES.has(upper) && clause === upper && inlineDepth() === 0) {
      if (upper === "SELECT" || upper === "SET" || upper === "RETURNING") newline(1);
    } else if (t.kind === "word" && upper === "BY" && (clause === "GROUP" || clause === "ORDER") && inlineDepth() === 0) {
      newline(1);
    }
  });
  return out.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}
