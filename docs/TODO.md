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
- **[Operator] npm audit reports 15 vulnerabilities** (9 moderate, 6 high) in the pinned
  toolchain as of 2026-11-06. Not fixed, because `npm audit fix` would move pinned
  versions. Review at the next deliberate upgrade.

- **[Operator] Create a throwaway R2 bucket and R2 API token** for R4 (ask the agent to
  name it `lfsx-test-...`).
- **[Operator] Decide on LICENSE.md.** TECH_STACK lists it in the repo layout but the
  project has none yet.
- **[Agent] README.md** at the root, in B3 (only after a GO). Until then the root has
  only `AGENTS.md`.
- **[Agent] Delete the `test/test` Artifacts repo** once Phase 1 no longer needs it, and
  log it in the FINDINGS resources table.
