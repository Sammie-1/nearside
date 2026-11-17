// JWT page (FR-TB-4): decode as you type, verify on request with the user's key. The token is
// held only in the input element: no storage, no network (the page CSP forbids connections).

import { decodeJwt, detectKey, verifyJwt } from "@nearside/toolbox";
import type { JwtCrypto, KeyInput } from "@nearside/toolbox";
import { $, debounce, registerServiceWorker } from "./common.js";

const token = $("token", HTMLTextAreaElement);
const key = $("key", HTMLTextAreaElement);
const b64 = $("b64", HTMLInputElement);
const verify = $("verify", HTMLButtonElement);
const verdict = $("verdict", HTMLParagraphElement);
const status = $("status", HTMLParagraphElement);
const warnings = $("warnings", HTMLUListElement);
const header = $("header", HTMLPreElement);
const payload = $("payload", HTMLPreElement);
const claims = $("claims", HTMLTableElement);

const pretty = (v: unknown): string => JSON.stringify(v, null, 2);

const run = debounce(() => {
  verdict.textContent = "";
  warnings.replaceChildren();
  claims.replaceChildren();
  header.textContent = payload.textContent = "";
  const t = token.value.trim();
  if (t === "") {
    status.textContent = "";
    return;
  }
  const r = decodeJwt(t);
  for (const w of r.warnings) {
    const li = document.createElement("li");
    li.className = w.severity;
    li.textContent = w.message;
    warnings.append(li);
  }
  if (!r.ok) {
    status.className = "error";
    status.textContent = r.error;
    return;
  }
  status.className = "muted";
  status.textContent = `Signed with ${r.alg || "no algorithm"}. Decoding does not prove it is genuine: verify the signature.`;
  header.textContent = pretty(r.header);
  payload.textContent = pretty(r.payload);
  const head = claims.createTHead().insertRow();
  for (const h of ["Claim", "Value", "Meaning"]) head.insertCell().textContent = h;
  const body = claims.createTBody();
  for (const c of r.claims) {
    const row = body.insertRow();
    row.insertCell().textContent = c.name;
    row.insertCell().textContent = c.date ? `${c.date.iso} (${c.date.relative})` : typeof c.value === "string" ? c.value : JSON.stringify(c.value);
    // Registered claims: fixed RFC 7519 text. Custom claims have no meaning until the
    // optional model explains them, marked as "likely meaning" (PRD § Toolbox).
    row.insertCell().textContent = c.meaning ?? "Custom claim";
  }
});

verify.addEventListener("click", () => {
  const k = key.value;
  if (k.trim() === "") {
    verdict.className = "error";
    verdict.textContent = "Paste the secret or public key first.";
    return;
  }
  const detected = detectKey(k);
  const input: KeyInput = detected.kind === "secret" && b64.checked ? { kind: "secret", value: k, encoding: "base64" } : detected;
  const crypto = (globalThis as unknown as { crypto: JwtCrypto }).crypto;
  void verifyJwt(token.value, input, crypto).then((r) => {
    if (!r.ok) {
      verdict.className = "error";
      verdict.textContent = r.error;
    } else if (r.valid) {
      verdict.className = "ok";
      verdict.textContent = `Signature valid (${r.alg}).`;
    } else {
      verdict.className = "error";
      verdict.textContent = `Signature does not match this key (${r.alg}).`;
    }
  });
});

token.addEventListener("input", run);
registerServiceWorker();
