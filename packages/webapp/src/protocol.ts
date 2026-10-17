// Page ↔ engine worker messages. Everything stays inside this page (FR-WEB-1).

import type { Rehydration } from "@nearside/engine";
import type { ScrubResult } from "./session.js";

export type WorkerRequest =
  | { readonly id: number; readonly kind: "preview" | "commit"; readonly text: string }
  | { readonly id: number; readonly kind: "restore"; readonly text: string }
  | { readonly id: number; readonly kind: "clear" };

export type WorkerResponse =
  | { readonly id: number; readonly kind: "scrub"; readonly result: ScrubResult; readonly size: number }
  | { readonly id: number; readonly kind: "restore"; readonly result: Rehydration }
  | { readonly id: number; readonly kind: "cleared" }
  | { readonly id: number; readonly kind: "error" };
