# Decisions

One short entry per non-obvious choice. Newest at the bottom.

- 2026-11-06: Project name is hoard (working title). Code uses plain names (SPEC 1.1).
- 2026-11-06: Design is a Worker proxy in front of Artifacts that serves Git and LFS
  from one host. It replaces the earlier "lfs-for-artifacts" design, a standalone LFS
  server reached through a committed `.lfsconfig`. Reason: git-lfs derives the LFS URL
  from the Git remote, so a proxy remote needs no `.lfsconfig` and gives the user one
  URL and one credential. The `.lfsconfig` design is kept as fallback milestone F1.
- 2026-11-06: R3 is the proxy passthrough spike, because it is the unknown most likely
  to kill the design. The old R3 (`.lfsconfig` redirect) moved to F1.
- 2026-11-06: Stack is KIFF Full Stack Cloudflare (`docs/TECH_STACK.md`) with Void in
  native app mode, `routes/` only. No pages, no Svelte, and no D1 unless the R5 auth
  decision needs it.
- 2026-11-06: Workers Paid plan, because Artifacts requires it. This breaks TECH_STACK
  principle 8 (free tier). Accepted as the cost of the experiment.
- 2026-11-06: LFS bytes move through R2 presigned URLs signed with `aws4fetch`, which
  departs from TECH_STACK 8.3 (R2 through `void/storage`). Presigned URLs keep file
  bytes out of the Worker, which a binding cannot do.
- 2026-11-06: Git pack data does pass through the Worker in the passthrough, which
  departs from TECH_STACK 8.3. Bounded by the 64 MiB Artifacts push limit (SPEC 3.1).
- 2026-11-06: `docs/FINDINGS.md` is kept alongside the TECH_STACK doc set, because the
  research phase needs a raw evidence log separate from decisions.
- 2026-11-06: Throwaway Cloudflare resources use the prefix `lfsx-test-`, kept from the
  earlier design so names stay stable.
- 2026-11-06: Config files copied from Paparazzi were trimmed for hoard. Removed the
  sandbox block, the Paparazzi R2 buckets, the `cloudflare` block (nothing is deployed,
  so Void has no live routes or visibility to match), Drizzle migration rules, and the
  test fixtures ignore. `tsconfig.json` includes only `routes`, `server`, `test` and
  `scripts`. No `global_fetch_strictly_public` flag, because the proxy fetches the
  Artifacts host, not its own URL (TECH_STACK trap 9.1).
- 2026-11-06: Scaffold uses Void 1.4.0, Vite+ 1.4.0, TypeScript 7.0.2 and hono 4.13.13,
  pinned exactly. zod is left out until B1 needs body validation. Checked: `vp check`,
  `vp test` (3 tests), `vp build`, and `GET /api/health` on `vp dev`.
- 2026-11-06: `Temporal` is missing in local dev (workerd, compatibility date
  2026-11-01). Accepted for now, since hoard has no date logic. Recheck when deployed.
- 2026-11-06: The local `.env` holds the client-side Artifacts token, and Void copies
  `.env` into the local Worker's dev vars. That is acceptable locally; `void deploy`
  never uploads `.env` (Void env-vars guide). `env.ts` declares no server values yet.
- 2026-11-06: Upgraded to the latest stable releases, still pinned exactly: Void 1.4.0
  to 1.6.2, Vite+ and vite-plus-core 1.4.0 to 1.5.0, hono 4.13.13 to 4.13.17 (Void
  1.6.2 needs `^4.13.16`). TypeScript 7.0.2 was already latest. Versions were taken
  from npm dist-tags, because `npm outdated` showed stale "latest" values. This fixed 10
  of the 15 audit findings (undici, minimatch and others inside Void's Cloudflare
  dependencies). The local TECH_STACK.md is behind; see TODO.
- 2026-11-06: The remaining 5 moderate findings were one advisory (GHSA-67mh-4wv8-2f99,
  esbuild dev server) reached through Void, then drizzle-kit, then the deprecated
  `@esbuild-kit/core-utils`, which pins esbuild 0.18. An `overrides` entry moves that
  one package to esbuild 0.28.2. The loader only runs for `void db generate`, which hoard
  does not use, so the risk of the override is low. `npm audit` now reports 0.
- 2026-11-06: Void 1.6 writes build output to `.cloudflare/output/v0` instead of
  `dist/`, and no longer copies `.env` into it. `.cloudflare/` is gitignored, as the Void
  setup guide says. Checked after the upgrade: `vp check`, `vp test` (3 tests),
  `vp build`, and `GET /api/health` on `vp dev`.
