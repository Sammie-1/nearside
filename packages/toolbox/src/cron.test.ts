import { describe, expect, it } from "vitest";
import { detectDialect, explainCron, nextRuns, parseCron } from "./cron.js";
import type { CronSpec } from "./cron.js";

const spec = (expr: string, dialect?: Parameters<typeof parseCron>[1]): CronSpec => {
  const r = parseCron(expr, dialect);
  if (!r.ok) throw new Error(r.error);
  return r.spec;
};
const runs = (expr: string, from: string, n = 3, dialect?: Parameters<typeof parseCron>[1]): string[] =>
  nextRuns(spec(expr, dialect), new Date(from), n).map((d) => d.toISOString().replace(".000Z", "Z"));

// 2026-11-17 is a Tuesday.
describe("nextRuns, Unix (FR-TB-5)", () => {
  it.each([
    ["*/15 * * * *", "2026-11-17T10:07:30Z", ["2026-11-17T10:15:00Z", "2026-11-17T10:30:00Z", "2026-11-17T10:45:00Z"]],
    ["0 9 * * 1-5", "2026-11-20T18:00:00Z", ["2026-11-23T09:00:00Z", "2026-11-24T09:00:00Z", "2026-11-25T09:00:00Z"]],
    ["0 9 * * MON-FRI", "2026-11-20T18:00:00Z", ["2026-11-23T09:00:00Z", "2026-11-24T09:00:00Z", "2026-11-25T09:00:00Z"]],
    ["0 0 * * 7", "2026-11-17T00:00:00Z", ["2026-11-22T00:00:00Z", "2026-11-29T00:00:00Z", "2026-12-06T00:00:00Z"]],
    ["@monthly", "2026-11-17T00:00:00Z", ["2026-12-01T00:00:00Z", "2027-01-01T00:00:00Z", "2027-02-01T00:00:00Z"]],
    ["0 12 29 2 *", "2026-11-17T00:00:00Z", ["2028-02-29T12:00:00Z", "2032-02-29T12:00:00Z", "2036-02-29T12:00:00Z"]],
    ["5,35 */6 1 JAN,JUL *", "2026-11-17T00:00:00Z", ["2027-01-01T00:05:00Z", "2027-01-01T00:35:00Z", "2027-01-01T06:05:00Z"]],
  ])("%s", (expr, from, expected) => {
    expect(runs(expr, from)).toEqual(expected);
  });

  it("runs on either day when both day-of-month and day-of-week are restricted (Vixie cron)", () => {
    // 13th of the month OR any Friday.
    expect(runs("0 0 13 * 5", "2026-11-12T00:00:00Z", 4)).toEqual([
      "2026-11-13T00:00:00Z", // a Friday the 13th
      "2026-11-20T00:00:00Z",
      "2026-11-27T00:00:00Z",
      "2026-12-04T00:00:00Z",
    ]);
  });

  it("returns no runs for a date that never exists", () => {
    expect(runs("30 2 31 2 *", "2026-11-17T00:00:00Z")).toEqual([]);
  });

  it("computes in local time when asked", () => {
    const r = nextRuns(spec("0 9 * * *"), new Date("2026-11-17T00:00:00Z"), 2, "local");
    for (const d of r) expect([d.getHours(), d.getMinutes()]).toEqual([9, 0]);
  });
});

describe("nextRuns, Quartz and EventBridge", () => {
  it.each([
    ["0 0 12 ? * MON-FRI", "2026-11-20T13:00:00Z", ["2026-11-23T12:00:00Z", "2026-11-24T12:00:00Z", "2026-11-25T12:00:00Z"]],
    ["*/20 * * * * ?", "2026-11-17T10:00:05Z", ["2026-11-17T10:00:20Z", "2026-11-17T10:00:40Z", "2026-11-17T10:01:00Z"]],
    ["0 0 10 L * ?", "2026-11-17T00:00:00Z", ["2026-11-30T10:00:00Z", "2026-12-31T10:00:00Z", "2027-01-31T10:00:00Z"]],
    ["0 0 10 L-2 * ?", "2026-11-17T00:00:00Z", ["2026-11-28T10:00:00Z", "2026-12-29T10:00:00Z", "2027-01-29T10:00:00Z"]],
    ["0 0 10 LW * ?", "2026-11-17T00:00:00Z", ["2026-11-30T10:00:00Z", "2026-12-31T10:00:00Z", "2027-01-29T10:00:00Z"]],
    // 15 Nov 2026 is a Sunday → Monday 16th; 15 Dec is Tuesday; 15 May 2027 Saturday → Friday 14th.
    ["0 0 10 15W * ?", "2026-11-01T00:00:00Z", ["2026-11-16T10:00:00Z", "2026-12-15T10:00:00Z", "2027-01-15T10:00:00Z"]],
    ["0 0 10 ? * 6#3", "2026-11-17T00:00:00Z", ["2026-11-20T10:00:00Z", "2026-12-18T10:00:00Z", "2027-01-15T10:00:00Z"]],
    ["0 0 10 ? * 6L", "2026-11-17T00:00:00Z", ["2026-11-27T10:00:00Z", "2026-12-25T10:00:00Z", "2027-01-29T10:00:00Z"]],
    ["0 30 8 1 1 ? 2027-2028", "2026-11-17T00:00:00Z", ["2027-01-01T08:30:00Z", "2028-01-01T08:30:00Z"]],
  ])("Quartz %s", (expr, from, expected) => {
    expect(runs(expr, from, 3, "quartz")).toEqual(expected);
  });

  it.each([
    ["cron(0 18 ? * MON-FRI *)", "2026-11-20T19:00:00Z", ["2026-11-23T18:00:00Z", "2026-11-24T18:00:00Z", "2026-11-25T18:00:00Z"]],
    ["cron(0 10 1 * ? 2027)", "2026-11-17T00:00:00Z", ["2027-01-01T10:00:00Z", "2027-02-01T10:00:00Z", "2027-03-01T10:00:00Z"]],
  ])("EventBridge %s", (expr, from, expected) => {
    expect(runs(expr, from)).toEqual(expected);
  });
});

describe("parseCron", () => {
  it.each([
    ["0 9 * * *", "unix"],
    ["CRON_TZ=Europe/Berlin 0 6 * * *", "k8s"],
    ["0 0 12 ? * MON", "quartz"],
    ["cron(0 12 * * ? *)", "aws"],
  ] as const)("detects %s as %s", (expr, dialect) => {
    expect(detectDialect(expr)).toBe(dialect);
  });

  it("reports a Kubernetes time zone", () => {
    expect(spec("CRON_TZ=Europe/Berlin 0 6 * * *").timeZone).toBe("Europe/Berlin");
  });

  it.each([
    ["0 9 * *", /5 fields/],
    ["61 * * * *", /minute: 61/],
    ["0 9 * * 8", /day of week: 8/],
    ["0 5-2 * * *", /backwards/],
    ["*/0 * * * *", /bad step/],
    ["0 0 12 * * MON", /exactly one/],
    ["@reboot", /startup/],
    ["cron(0 12 * * * *)", /exactly one/],
  ])("rejects %s", (expr, msg) => {
    const r = parseCron(expr);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(msg);
  });
});

describe("explainCron (ground truth for the model)", () => {
  it.each([
    ["0 9 * * 1-5", "At 09:00, on Monday through Friday."],
    ["*/15 * * * *", "Every 15 minutes."],
    ["30 8,17 * * *", "At 08:30 and 17:30."],
    ["0 */2 * * *", "At minute 0, every 2 hours."],
    ["@monthly", "At 00:00, on day 1 of the month."],
    ["0 0 13 * 5", "At 00:00, on day 13 of the month or on Friday."],
    ["0 12 * JAN,JUL *", "At 12:00, in January and July."],
    ["CRON_TZ=Europe/Berlin 0 6 * * *", "At 06:00 (time zone Europe/Berlin)."],
  ])("unix %s", (expr, text) => {
    expect(explainCron(spec(expr))).toBe(text);
  });

  it.each([
    ["0 0 10 ? * 6L", "At 10:00, on the last Friday of the month."],
    ["0 0 10 ? * 6#3", "At 10:00, on the third Friday of the month."],
    ["0 0 10 L * ?", "At 10:00, on the last day of the month."],
    ["0 0 10 15W * ?", "At 10:00, on the weekday nearest day 15 of the month."],
    ["*/20 * * * * ?", "Every 20 seconds."],
  ])("quartz %s", (expr, text) => {
    expect(explainCron(spec(expr, "quartz"))).toBe(text);
  });
});

describe("regressions", () => {
  it('Quartz "*" day-of-month with "?" day-of-week runs every day', () => {
    expect(runs("0 0 12 * * ?", "2026-11-17T13:00:00Z", 2, "quartz")).toEqual(["2026-11-18T12:00:00Z", "2026-11-19T12:00:00Z"]);
  });
});
