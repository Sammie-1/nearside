// Adapters compiled into this build. Product builds ship exactly SITE_ADAPTERS; the harness
// build (build.ts --test) adds loopback adapters for the mock AI sites, matching its own
// test-only manifest. Nothing outside the package can add adapters (NFR-8).

import { assertAdapter, SITE_ADAPTERS } from "@nearside/adapters";
import type { SiteAdapter } from "@nearside/adapters";

declare const __NEARSIDE_TEST_ADAPTERS__: readonly unknown[] | undefined;

const extra: readonly unknown[] = typeof __NEARSIDE_TEST_ADAPTERS__ === "undefined" ? [] : __NEARSIDE_TEST_ADAPTERS__;

export const ADAPTERS: readonly SiteAdapter[] = [...SITE_ADAPTERS, ...extra.map(assertAdapter)];
