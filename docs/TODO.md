# TODO

Open work. **[Agent]** items can be done by a coding agent. **[Operator]** items need a
person (accounts, money, decisions).

## Before R3

- **[Operator] Confirm SPEC 7, last principle.** The sentence about third-party code
  was cut off in the source draft and completed on 2026-11-06. Check the wording.
- **[Operator] Artifacts write token.** A valid token is in `.env` (gitignored) as of
  2026-11-06, with `ACCOUNT_ID`, `ARTIFACTS_NAMESPACE`, `ARTIFACTS_REPO` and
  `ARTIFACTS_REMOTE`. Tokens look short lived (SPEC 5.1), so refresh it if R3 starts
  more than a day later.
- **[Agent] Finish R0** (roadmap): token minting, naming rules, Basic auth.

## Later

- **[Agent] Recheck `Temporal` on the deployed Worker** at the first deploy (R3).
  `GET /api/health` reports it missing in local dev. hoard only needs plain seconds for
  `expires_in`, so this blocks nothing.
- **[Operator] Update the master TECH_STACK.md** with the new pins (Void 1.6.2, Vite+
  1.5.0, hono 4.13.17), the `.cloudflare/` build output, and the esbuild override (see
  DECISIONS 2026-11-06), then pull it into this project. The local copy still says
  Void 1.4.0.
- **[Agent] Drop the `@esbuild-kit/core-utils` esbuild override** once drizzle-kit
  stops depending on `@esbuild-kit/esm-loader`. Check at each Void upgrade with
  `npm ls esbuild`.

- **[Operator] Create a throwaway R2 bucket and R2 API token** for R4 (ask the agent to
  name it `lfsx-test-...`).
- **[Operator] Decide on LICENSE.md.** TECH_STACK lists it in the repo layout but the
  project has none yet.
- **[Agent] README.md** at the root, in B3 (only after a GO). Until then the root has
  only `AGENTS.md`.
- **[Agent] Delete the `test/test` Artifacts repo** once Phase 1 no longer needs it, and
  log it in the FINDINGS resources table.
