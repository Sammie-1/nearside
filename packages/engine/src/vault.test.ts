import { beforeEach, describe, expect, it } from "vitest";
import { compileRules } from "./rule-engine.js";
import { BUILTIN_RULES } from "./rules/index.js";
import { DEFAULT_TTL_MS, MemoryVaultStore, Vault, VaultError } from "./vault.js";
import type { ScopeRecord, VaultCrypto } from "./vault.js";

// Node provides WebCrypto at runtime; the engine has no host typings.
const crypto = (globalThis as unknown as { crypto: VaultCrypto }).crypto;
const rules = compileRules(BUILTIN_RULES);

// Fake values only (CLAUDE.md): invented names and domains.
const EMAIL_A = "mei.kowalski@tidewater-systems.co";
const EMAIL_B = "farid.ferreira@oakmere-works.app";
const SCOPE = "claude.ai:conv_test1";
const HOUR = 60 * 60 * 1000;

let store: MemoryVaultStore;
let clock: number;
const now = (): number => clock;
const open = (ttlMs?: number): Promise<Vault> =>
  Vault.open({ store, crypto, now, ...(ttlMs === undefined ? {} : { ttlMs }) });
const record = async (scope = SCOPE): Promise<ScopeRecord> => {
  const r = await store.getScope(scope);
  if (!r) throw new Error("no record");
  return r;
};

beforeEach(() => {
  store = new MemoryVaultStore();
  clock = Date.UTC(2026, 9, 14, 9, 0, 0);
});

describe("Vault (FR-RH-2)", () => {
  it("keeps one placeholder per value and continues counters across pastes", async () => {
    const v = await open();
    const r1 = await v.redact(SCOPE, `mail ${EMAIL_A} please`, rules);
    expect(r1.sanitized).toBe("mail <EMAIL_1> please");
    const r2 = await v.redact(SCOPE, `${EMAIL_B} and ${EMAIL_A}`, rules);
    expect(r2.sanitized).toBe("<EMAIL_2> and <EMAIL_1>");
    expect(await v.originals(SCOPE)).toEqual(
      new Map([
        ["<EMAIL_1>", EMAIL_A],
        ["<EMAIL_2>", EMAIL_B],
      ]),
    );
  });

  it("survives reopening with the same store", async () => {
    await (await open()).redact(SCOPE, EMAIL_A, rules);
    const v2 = await open();
    expect((await v2.redact(SCOPE, `again ${EMAIL_A}`, rules)).sanitized).toBe("again <EMAIL_1>");
    expect((await v2.originals(SCOPE)).get("<EMAIL_1>")).toBe(EMAIL_A);
  });

  it("stores no plaintext value and creates non-extractable keys (NFR-10)", async () => {
    const v = await open();
    const r = await v.redact(SCOPE, `x ${EMAIL_A}`, rules);
    const json = JSON.stringify(await record());
    expect(json).not.toContain(EMAIL_A);
    expect(json).not.toContain("tidewater");
    expect([...r.scope.byKey.keys()].join()).not.toContain(EMAIL_A);
    const keys = await store.getKeys();
    expect((keys?.enc as { extractable: boolean } | undefined)?.extractable).toBe(false);
    expect((keys?.mac as { extractable: boolean } | undefined)?.extractable).toBe(false);
  });

  it("gives equal values in different scopes different hashes", async () => {
    const v = await open();
    await v.redact(SCOPE, EMAIL_A, rules);
    await v.redact("chatgpt.com:conv_test2", EMAIL_A, rules);
    const a = (await record()).entries[0];
    const b = (await record("chatgpt.com:conv_test2")).entries[0];
    expect(a?.ph).toBe("<EMAIL_1>");
    expect(b?.ph).toBe("<EMAIL_1>");
    expect(a?.hash).not.toBe(b?.hash);
  });

  it("detects swapped ciphertexts (AES-GCM additional data)", async () => {
    const v = await open();
    await v.redact(SCOPE, `${EMAIL_A} ${EMAIL_B}`, rules);
    const r = await record();
    const [e1, e2] = r.entries;
    if (!e1 || !e2) throw new Error("expected two entries");
    await store.putScope({ ...r, entries: [{ ...e1, iv: e2.iv, ct: e2.ct }, e2] });
    await expect(v.originals(SCOPE)).rejects.toBeInstanceOf(VaultError);
  });

  it("serialises concurrent pastes in one scope", async () => {
    const v = await open();
    const [r1, r2] = await Promise.all([v.redact(SCOPE, EMAIL_A, rules), v.redact(SCOPE, EMAIL_B, rules)]);
    expect([r1.sanitized, r2.sanitized]).toEqual(["<EMAIL_1>", "<EMAIL_2>"]);
    expect((await record()).entries).toHaveLength(2);
  });

  it("passes live placeholders through and escapes foreign ones (FR-DET-5)", async () => {
    const v = await open();
    await v.redact(SCOPE, EMAIL_A, rules);
    const r = await v.redact(SCOPE, "reply about <EMAIL_1> and <EMAIL_9>", rules);
    expect(r.sanitized).toBe("reply about <EMAIL_1> and <​EMAIL_9>");
    expect(r.findings).toHaveLength(0);
    // <EMAIL_9> in user text reserves 9: the next new email is 10 (FR-RH-6).
    expect((await v.redact(SCOPE, EMAIL_B, rules)).sanitized).toBe("<EMAIL_10>");
  });
});

describe("Vault TTL and wipe (FR-RH-8)", () => {
  it("expires a scope 24 h after creation, not after last use", async () => {
    const v = await open();
    await v.redact(SCOPE, EMAIL_A, rules);
    clock += 23 * HOUR;
    await v.redact(SCOPE, EMAIL_B, rules);
    expect((await v.originals(SCOPE)).size).toBe(2);
    clock += HOUR;
    expect((await v.originals(SCOPE)).size).toBe(0);
    expect(await store.getScope(SCOPE)).toBeUndefined();
    // A new paste starts a fresh scope with fresh counters.
    expect((await v.redact(SCOPE, EMAIL_B, rules)).sanitized).toBe("<EMAIL_1>");
  });

  it("applies a shorter TTL to existing records and purges on open", async () => {
    const v = await open();
    await v.redact(SCOPE, EMAIL_A, rules);
    clock += 2 * HOUR;
    v.setTtl(HOUR);
    expect(await v.scopes()).toEqual([]);
    await v.redact(SCOPE, EMAIL_A, rules);
    clock += 2 * HOUR;
    await open(HOUR);
    expect(await store.listScopes()).toEqual([]);
  });

  it("clamps the TTL to [1 min, 30 days]", () => {
    expect(Vault.clampTtl(1)).toBe(60_000);
    expect(Vault.clampTtl(365 * 24 * HOUR)).toBe(30 * 24 * HOUR);
    expect(Vault.clampTtl(Number.NaN)).toBe(DEFAULT_TTL_MS);
  });

  it("wipes one scope, or all scopes and rotates the keys", async () => {
    const v = await open();
    await v.redact(SCOPE, EMAIL_A, rules);
    await v.redact("gemini.google.com:c1", EMAIL_B, rules);
    await v.wipe(SCOPE);
    expect(await store.listScopes()).toEqual(["gemini.google.com:c1"]);
    const before = await store.getKeys();
    await v.wipe();
    expect(await store.listScopes()).toEqual([]);
    const after = await store.getKeys();
    expect(after?.enc).not.toBe(before?.enc);
    expect(after?.mac).not.toBe(before?.mac);
  });

  it("re-keys a tab-session scope to a conversation scope", async () => {
    const v = await open();
    await v.redact("claude.ai:tab-7-epoch-1", EMAIL_A, rules);
    await v.rekey("claude.ai:tab-7-epoch-1", SCOPE);
    expect((await v.originals(SCOPE)).get("<EMAIL_1>")).toBe(EMAIL_A);
    expect(await store.getScope("claude.ai:tab-7-epoch-1")).toBeUndefined();
    await v.redact("claude.ai:tab-8-epoch-1", EMAIL_B, rules);
    await expect(v.rekey("claude.ai:tab-8-epoch-1", SCOPE)).rejects.toBeInstanceOf(VaultError);
  });

  it("lists scopes with counts and no values", async () => {
    const v = await open();
    await v.redact(SCOPE, `${EMAIL_A} ${EMAIL_B}`, rules);
    expect(await v.scopes()).toEqual([
      { scope: SCOPE, createdAt: clock, expiresAt: clock + DEFAULT_TTL_MS, countsByType: { EMAIL: 2 } },
    ]);
  });
});
