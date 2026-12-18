// Regex worker: runs user patterns, which can backtrack catastrophically. Its own thread, so
// the page terminates and recreates it on timeout without losing anything else.

import { findMatches } from "@nearside/toolbox";
import type { RegexRequest, RegexResponse } from "./protocol.js";

interface WorkerScope {
  onmessage: ((e: MessageEvent<RegexRequest>) => void) | null;
  postMessage(message: RegexResponse): void;
}
const ctx = self as unknown as WorkerScope;

ctx.onmessage = (e) => {
  const { id, source, flags, text, replacement } = e.data;
  ctx.postMessage({ id, result: findMatches(source, flags, text, 1000, replacement) });
};
