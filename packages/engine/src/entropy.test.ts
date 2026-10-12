import { describe, expect, it } from "vitest";
import { charClassCount, looksRandom, shannonEntropy } from "./entropy.js";

describe("shannonEntropy", () => {
  it("is 0 for empty and single-symbol strings", () => {
    expect(shannonEntropy("")).toBe(0);
    expect(shannonEntropy("aaaa")).toBe(0);
  });

  it("is log2(k) for k equally frequent symbols", () => {
    expect(shannonEntropy("ab")).toBeCloseTo(1);
    expect(shannonEntropy("abcd")).toBeCloseTo(2);
    expect(shannonEntropy("0123456789abcdef")).toBeCloseTo(4);
  });
});

describe("charClassCount", () => {
  it.each([
    ["abc", 1],
    ["abcDEF", 2],
    ["abc123", 2],
    ["aB3", 3],
    ["aB3+", 4],
  ] as const)("%s has %i classes", (v, n) => {
    expect(charClassCount(v)).toBe(n);
  });
});

describe("looksRandom", () => {
  it("requires the minimum length", () => {
    expect(looksRandom("aB3xQ9zK2mP7")).toBe(false); // 12 < 20
  });

  it("accepts random-looking base64 and rejects repetitive text", () => {
    expect(looksRandom("Zk3pQ9vX2mL7nB4wR8tY")).toBe(true);
    expect(looksRandom("abababababababababab")).toBe(false);
  });

  it("uses the lower floor for pure hex", () => {
    // 3.46 bits/char: below the general 3.5 floor, above the hex floor.
    expect(looksRandom("fe0fc77f96fe9fc2163e3f665fbea96b6190eca1")).toBe(true);
    expect(looksRandom("fe0fc77f96fe9fc2163e3f665fbea96b6190eca1", 3.5, 20)).toBe(true);
    expect(looksRandom("0000000000aaaaaaaaaa1111111111")).toBe(false);
  });
});
