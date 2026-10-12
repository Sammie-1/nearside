import type { PositiveCase } from "./types.js";

/**
 * Five positives for a self-delimiting token: bare, env assignment, JSON, YAML and an HTTP
 * header. `make(seed)` returns a distinct valid token per seed.
 */
export function inContexts(make: (seed: number) => string): PositiveCase[] {
  const t = (seed: number): string => make(seed);
  const [a, b, c, d, e] = [t(1), t(2), t(3), t(4), t(5)];
  return [
    { text: a, match: a },
    { text: `API_TOKEN=${b}`, match: b },
    { text: `{"token": "${c}", "scope": "ci"}`, match: c },
    { text: `deploy:\n  token: ${d}\n  user: ci-bot`, match: d },
    { text: `curl -H "X-Api-Key: ${e}" https://api.acme.test/v1/items`, match: e },
  ];
}
