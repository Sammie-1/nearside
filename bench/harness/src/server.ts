// Local stand-in for an AI site: serves the mock pages and a /api/chat endpoint that answers
// with the placeholders it received, like a model echoing them. Binds to 127.0.0.1 only.

import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { DIST, MODEL_ARTIFACTS, ORT_DIST, PORT } from "./paths.js";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".map": "application/json",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".onnx": "application/octet-stream",
};

/**
 * Cross-origin isolation (COOP + COEP) on every response, so ONNX Runtime Web can use
 * SharedArrayBuffer for WASM threads. Everything served is same-origin, so nothing breaks.
 */
const ISOLATION = {
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-embedder-policy": "require-corp",
  "cross-origin-resource-policy": "same-origin",
};

/** URL prefix → directory. Model artifacts and ORT's WASM files are served read-only. */
const MOUNTS: readonly (readonly [string, string])[] = [
  ["/models/", MODEL_ARTIFACTS],
  ["/ort/", ORT_DIST],
  ["/", DIST],
];

function resolveFile(pathname: string): string | undefined {
  const path = pathname === "/" ? "/textarea.html" : pathname;
  for (const [prefix, dir] of MOUNTS) {
    if (!path.startsWith(prefix)) continue;
    const file = normalize(join(dir, decodeURIComponent(path.slice(prefix.length))));
    return file.startsWith(normalize(dir)) ? file : undefined;
  }
  return undefined;
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  for (const [k, v] of Object.entries(ISOLATION)) res.setHeader(k, v);
  if (url.pathname === "/healthz") {
    res.end("ok");
    return;
  }
  if (url.pathname === "/api/chat" && req.method === "POST") {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    req.on("end", () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        res.writeHead(400).end();
        return;
      }
      const prompt =
        typeof parsed === "object" && parsed !== null && "prompt" in parsed && typeof parsed.prompt === "string"
          ? parsed.prompt
          : undefined;
      if (prompt === undefined) {
        res.writeHead(400).end();
        return;
      }
      const placeholders = [...new Set(prompt.match(/<[A-Z][A-Z0-9_]*_[0-9]+>/g) ?? [])];
      const reply = placeholders.length
        ? `Looks like ${placeholders.join(", ")} ${placeholders.length > 1 ? "are" : "is"} the problem. Try rotating ${placeholders[0] ?? ""}.`
        : "I don't see anything sensitive in that.";
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ reply }));
    });
    return;
  }
  const file = resolveFile(url.pathname);
  if (file === undefined) {
    res.writeHead(403).end();
    return;
  }
  readFile(file).then(
    (data) => res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(data),
    () => res.writeHead(404).end(),
  );
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`harness server on http://127.0.0.1:${String(PORT)}`);
});
