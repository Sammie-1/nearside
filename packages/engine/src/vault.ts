// Vault (FR-RH-2, FR-RH-8, NFR-10; PRD § Vault data model): a local, encrypted,
// per-conversation map from placeholder to original value.
//
// - Values are encrypted with AES-GCM-256 under a non-extractable WebCrypto key generated per
//   install. The additional data binds each ciphertext to its record and placeholder, so
//   entries cannot be swapped between placeholders or conversations.
// - "Same value, same placeholder" uses an HMAC-SHA-256 of (record id, value) under a second
//   non-extractable key: no decryption on the paste path, and equal values in different
//   conversations do not share a hash.
// - TTL is fixed from creation (default 24 h, max 30 days); a shorter TTL setting applies to
//   existing records too. Expired records are deleted on open and on every access.
// - Wiping everything also rotates both keys (crypto-shredding whatever the storage layer
//   may leave on disk).
//
// Storage and crypto are injected: the engine stays free of host typings, and IndexedDB (the
// store used by the extension and the web app) lives at the edges. Nothing here logs.

import { base64UrlDecode, base64UrlEncode } from "./base64url.js";
import { assignPlaceholders, planRedaction, valuesToKey } from "./redact.js";
import type { ExtraSpan, RedactResult, ScopeState } from "./redact.js";
import type { CompiledRule } from "./rule-engine.js";
import type { EntityType } from "./types.js";
import { utf8Decode, utf8Encode } from "./utf8.js";

type Bytes = Uint8Array<ArrayBuffer>;

/** An opaque WebCrypto key; never extractable. */
export type VaultKey = object;

/** The subset of WebCrypto the vault uses (`globalThis.crypto` satisfies it). */
export interface VaultCrypto {
  getRandomValues(array: Bytes): Bytes;
  readonly subtle: {
    generateKey(
      algorithm: { name: "AES-GCM"; length: 256 } | { name: "HMAC"; hash: "SHA-256" },
      extractable: false,
      usages: ("encrypt" | "decrypt" | "sign")[],
    ): Promise<unknown>;
    encrypt(algorithm: { name: "AES-GCM"; iv: Bytes; additionalData: Bytes }, key: VaultKey, data: Bytes): Promise<ArrayBuffer>;
    decrypt(algorithm: { name: "AES-GCM"; iv: Bytes; additionalData: Bytes }, key: VaultKey, data: Bytes): Promise<ArrayBuffer>;
    sign(algorithm: { name: "HMAC" }, key: VaultKey, data: Bytes): Promise<ArrayBuffer>;
  };
}

export interface VaultKeys {
  readonly enc: VaultKey;
  readonly mac: VaultKey;
}

export interface VaultEntry {
  /** Placeholder, e.g. `<EMAIL_1>`. */
  readonly ph: string;
  readonly type: EntityType;
  readonly subtype?: string;
  /** base64url HMAC-SHA-256(record id ‖ value). */
  readonly hash: string;
  /** base64url AES-GCM IV (12 bytes) and ciphertext. */
  readonly iv: string;
  readonly ct: string;
}

export interface ScopeRecord {
  readonly v: 1;
  /** Random per record; bound into every MAC and ciphertext, kept across re-keying. */
  readonly id: string;
  /** Site + conversation ID, or a tab-session scope (PRD open question 6). */
  readonly scope: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly counters: Readonly<Record<string, number>>;
  readonly entries: readonly VaultEntry[];
}

/** Persistence for the vault. Implementations must keep keys as non-extractable objects. */
export interface VaultStore {
  getKeys(): Promise<VaultKeys | undefined>;
  putKeys(keys: VaultKeys): Promise<void>;
  getScope(scope: string): Promise<ScopeRecord | undefined>;
  putScope(record: ScopeRecord): Promise<void>;
  deleteScope(scope: string): Promise<void>;
  listScopes(): Promise<string[]>;
  clearScopes(): Promise<void>;
}

/** Scope metadata for the popup / vault viewer (FR-WEB-6). Never contains values. */
export interface ScopeInfo {
  readonly scope: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly countsByType: Readonly<Record<string, number>>;
}

export const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_TTL_MS = 60 * 1000;

export interface VaultOptions {
  readonly store: VaultStore;
  readonly crypto: VaultCrypto;
  /** Clamped to [1 min, 30 days]. Policy may force a shorter value. */
  readonly ttlMs?: number;
  readonly now?: () => number;
}

export class VaultError extends Error {
  override readonly name = "VaultError";
}

const SEP = 0x00;

function concat(...parts: Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const fromB64 = (s: string): Bytes => {
  const b = base64UrlDecode(s);
  if (b === undefined) throw new VaultError("corrupt vault record");
  return Uint8Array.from(b);
};

const isKey = (k: unknown): k is VaultKey => typeof k === "object" && k !== null;

export class Vault {
  private readonly store: VaultStore;
  private readonly crypto: VaultCrypto;
  private readonly now: () => number;
  private ttlMs: number;
  private keys: VaultKeys;
  /** Per-scope promise chains: pastes in one conversation are applied one at a time. */
  private readonly locks = new Map<string, Promise<unknown>>();

  private constructor(options: VaultOptions, keys: VaultKeys) {
    this.store = options.store;
    this.crypto = options.crypto;
    this.now = options.now ?? (() => Date.now());
    this.ttlMs = Vault.clampTtl(options.ttlMs ?? DEFAULT_TTL_MS);
    this.keys = keys;
  }

  static clampTtl(ms: number): number {
    if (!Number.isFinite(ms)) return DEFAULT_TTL_MS;
    return Math.min(MAX_TTL_MS, Math.max(MIN_TTL_MS, Math.floor(ms)));
  }

  /** Opens the vault, creating install keys on first use, and purges expired records. */
  static async open(options: VaultOptions): Promise<Vault> {
    const keys = (await options.store.getKeys()) ?? (await Vault.newKeys(options.crypto, options.store));
    const vault = new Vault(options, keys);
    await vault.purgeExpired();
    return vault;
  }

  private static async newKeys(crypto: VaultCrypto, store: VaultStore): Promise<VaultKeys> {
    const enc = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const mac = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    if (!isKey(enc) || !isKey(mac)) throw new VaultError("key generation failed");
    const keys = { enc, mac };
    await store.putKeys(keys);
    return keys;
  }

  /** Applies a new TTL (FR-RH-8); records older than it expire on next access. */
  setTtl(ms: number): void {
    this.ttlMs = Vault.clampTtl(ms);
  }

  private expired(r: ScopeRecord): boolean {
    return this.now() >= Math.min(r.expiresAt, r.createdAt + this.ttlMs);
  }

  private withLock<T>(scope: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(scope) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.locks.set(scope, tail);
    void tail.then(() => {
      if (this.locks.get(scope) === tail) this.locks.delete(scope);
    });
    return next;
  }

  /** Live record for a scope, deleting it when expired. */
  private async live(scope: string): Promise<ScopeRecord | undefined> {
    const r = await this.store.getScope(scope);
    if (r === undefined) return undefined;
    if (this.expired(r)) {
      await this.store.deleteScope(scope);
      return undefined;
    }
    return r;
  }

  private randomId(): string {
    return base64UrlEncode(this.crypto.getRandomValues(new Uint8Array(16)));
  }

  private async hash(recordId: string, value: string): Promise<string> {
    const data = concat(utf8Encode(recordId), Uint8Array.of(SEP), utf8Encode(value));
    return base64UrlEncode(new Uint8Array(await this.crypto.subtle.sign({ name: "HMAC" }, this.keys.mac, data)));
  }

  private aad(recordId: string, ph: string): Bytes {
    return concat(utf8Encode("nearside-vault-v1"), Uint8Array.of(SEP), utf8Encode(recordId), Uint8Array.of(SEP), utf8Encode(ph));
  }

  /**
   * Redacts `text` in `scope` and persists new mappings (FR-RH-1, FR-RH-2). Counters and
   * placeholders continue across pastes in the scope. Returns findings and sanitized text;
   * the returned scope state holds hashes only. `extra`: spans the user marked (FR-UI-3).
   */
  redact(scope: string, text: string, rules: readonly CompiledRule[], extra: readonly ExtraSpan[] = []): Promise<RedactResult> {
    return this.withLock(scope, async () => {
      const now = this.now();
      const record: ScopeRecord = (await this.live(scope)) ?? {
        v: 1,
        id: this.randomId(),
        scope,
        createdAt: now,
        expiresAt: now + this.ttlMs,
        counters: {},
        entries: [],
      };
      const state: ScopeState = {
        counters: record.counters,
        byKey: new Map(record.entries.map((e) => [e.hash, e.ph])),
      };
      const plan = planRedaction(text, rules, state, extra);
      const hashes = new Map<string, string>();
      for (const value of valuesToKey(plan)) hashes.set(value, await this.hash(record.id, value));
      const result = assignPlaceholders(plan, state, (_type, value) => {
        const h = hashes.get(value);
        if (h === undefined) throw new VaultError("missing value key");
        return h;
      });

      const known = new Set(record.entries.map((e) => e.ph));
      const added: VaultEntry[] = [];
      for (const f of result.findings) {
        if (f.placeholder === undefined || known.has(f.placeholder)) continue;
        known.add(f.placeholder);
        const value = text.slice(f.start, f.end);
        const iv = this.crypto.getRandomValues(new Uint8Array(12));
        const ct = await this.crypto.subtle.encrypt(
          { name: "AES-GCM", iv, additionalData: this.aad(record.id, f.placeholder) },
          this.keys.enc,
          utf8Encode(value),
        );
        added.push({
          ph: f.placeholder,
          type: f.type,
          ...(f.subtype === undefined ? {} : { subtype: f.subtype }),
          hash: hashes.get(value) ?? "",
          iv: base64UrlEncode(iv),
          ct: base64UrlEncode(new Uint8Array(ct)),
        });
      }
      await this.store.putScope({ ...record, counters: result.scope.counters, entries: [...record.entries, ...added] });
      return result;
    });
  }

  /**
   * Placeholder → original for a scope, for rehydration (FR-RH-3/4). Decrypts in memory only;
   * the caller must keep the map inside extension contexts. Empty when expired or unknown.
   */
  originals(scope: string): Promise<Map<string, string>> {
    return this.withLock(scope, async () => {
      const r = await this.live(scope);
      const out = new Map<string, string>();
      if (r === undefined) return out;
      for (const e of r.entries) {
        let plain: ArrayBuffer;
        try {
          plain = await this.crypto.subtle.decrypt(
            { name: "AES-GCM", iv: fromB64(e.iv), additionalData: this.aad(r.id, e.ph) },
            this.keys.enc,
            fromB64(e.ct),
          );
        } catch {
          throw new VaultError("vault entry failed authentication");
        }
        const value = utf8Decode(new Uint8Array(plain));
        if (value === undefined) throw new VaultError("corrupt vault entry");
        out.set(e.ph, value);
      }
      return out;
    });
  }

  /**
   * Moves a scope to a new key, e.g. a tab-session scope once the URL gains a conversation
   * ID (PRD open question 6). Fails if the target already exists.
   */
  async rekey(from: string, to: string): Promise<void> {
    if (from === to) return;
    // Fixed lock order, so two opposite re-keys cannot deadlock.
    const [first, second] = from < to ? [from, to] : [to, from];
    await this.withLock(first, () =>
      this.withLock(second, async () => {
        const r = await this.live(from);
        if (r === undefined) return;
        if ((await this.live(to)) !== undefined) throw new VaultError("target scope exists");
        await this.store.putScope({ ...r, scope: to });
        await this.store.deleteScope(from);
      }),
    );
  }

  /** Wipes one scope, or everything (and rotates the keys) when `scope` is omitted. */
  async wipe(scope?: string): Promise<void> {
    if (scope !== undefined) {
      await this.withLock(scope, () => this.store.deleteScope(scope));
      return;
    }
    await this.store.clearScopes();
    this.keys = await Vault.newKeys(this.crypto, this.store);
  }

  /** Deletes expired records; returns how many. */
  async purgeExpired(): Promise<number> {
    let n = 0;
    for (const scope of await this.store.listScopes()) {
      const r = await this.store.getScope(scope);
      if (r !== undefined && this.expired(r)) {
        await this.store.deleteScope(scope);
        n++;
      }
    }
    return n;
  }

  /** Live scopes with counts by type; no values, hashes or ciphertext. */
  async scopes(): Promise<ScopeInfo[]> {
    const out: ScopeInfo[] = [];
    for (const scope of await this.store.listScopes()) {
      const r = await this.live(scope);
      if (r === undefined) continue;
      const countsByType: Record<string, number> = {};
      for (const e of r.entries) countsByType[e.type] = (countsByType[e.type] ?? 0) + 1;
      out.push({ scope, createdAt: r.createdAt, expiresAt: Math.min(r.expiresAt, r.createdAt + this.ttlMs), countsByType });
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }
}

/** In-memory store: tests, and contexts where persistence is not wanted. */
export class MemoryVaultStore implements VaultStore {
  private keys: VaultKeys | undefined;
  private readonly records = new Map<string, ScopeRecord>();

  getKeys(): Promise<VaultKeys | undefined> {
    return Promise.resolve(this.keys);
  }
  putKeys(keys: VaultKeys): Promise<void> {
    this.keys = keys;
    return Promise.resolve();
  }
  getScope(scope: string): Promise<ScopeRecord | undefined> {
    return Promise.resolve(this.records.get(scope));
  }
  putScope(record: ScopeRecord): Promise<void> {
    this.records.set(record.scope, record);
    return Promise.resolve();
  }
  deleteScope(scope: string): Promise<void> {
    this.records.delete(scope);
    return Promise.resolve();
  }
  listScopes(): Promise<string[]> {
    return Promise.resolve([...this.records.keys()]);
  }
  clearScopes(): Promise<void> {
    this.records.clear();
    return Promise.resolve();
  }
}
