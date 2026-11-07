# TODO

Open work. **[Agent]** items can be done by a coding agent. **[Operator]** items need a
person (accounts, money, decisions).

## Open now

- **[Operator] G1 decision:** read FINDINGS G1 and give an explicit GO or NO-GO for
  Phase 2 (B1 to B3). Recommendation: GO, scoped to small teams with operator-managed
  repos.

- **[Operator] Replace the 24 hour initial token** with a long-lived one before the
  current token expires (about 2026-11-07, late), for example
  `npx wrangler artifacts repos issue-token test --namespace test --scope write --ttl 2592000`
  (30 days). Put it in `.env` as `ARTIFACTS_TOKEN`.
- **[Operator] Remove `R2_TOKEN` from `.env`** if nothing else uses it. Presigning uses
  the S3 key pair; hoard never reads `R2_TOKEN`.
- **[Operator] Confirm SPEC 7, last principle.** The sentence about third-party code
  was cut off in the source draft and completed on 2026-11-06. Check the wording.
- **[Operator] File the Artifacts issue** drafted in `docs/ISSUES.md` (token status codes
  or a token check), then add its link there and in `docs/REFERENCES.md`.
- **[Operator] Review the seeded LFS pattern list** in `seed/gitattributes` (draft from
  R6): which file types should go to LFS by default.

## Later

- **[Agent] README (B3) must explain client auth:** recommend a credential helper, and
  warn that `http.extraHeader` must be scoped to the proxy URL, or uploads to R2 fail
  with a misleading `Missing x-amz-content-sha256` error (FINDINGS, R4).
- **[Agent] README (B3) must explain repo setup:** `scripts/create-repo.sh` for operators,
  and for users who start with `git init`, either copy `seed/gitattributes` first or run
  `git pull --allow-unrelated-histories` once (FINDINGS, R6).
- **[Agent] README (B3) must explain the Artifacts size errors:** show the 32 MiB and
  64 MiB messages and the vaguer `zlib member compressed data exceeds maximum`, and say
  "add the pattern to `.gitattributes` and recommit" (FINDINGS, R2).
- **[Agent] Empty the `lfsx-test` bucket** when Phase 1 ends (about 210 MB of R4 test
  objects), and log it in the FINDINGS resources table.
- B1 work from R3 to R5 (access check, content-checked uploads, dedupe, `locks/verify`)
  is tracked in the roadmap B1 checklist, not here.
- **[Operator] Update the master TECH_STACK.md** with the new pins (Void 1.6.2, Vite+
  1.5.0, hono 4.13.17), the `.cloudflare/` build output, the esbuild override, and the
  need for `cloudflare.workers_dev: true` on a first deploy (see DECISIONS 2026-11-06),
  then pull it into this project. The local copy still says Void 1.4.0.
- **[Agent] Drop the `@esbuild-kit/core-utils` esbuild override** once drizzle-kit
  stops depending on `@esbuild-kit/esm-loader`. Check at each Void upgrade with
  `npm ls esbuild`.
- **[Agent] Recheck `Temporal`** at each compatibility date bump. It is missing locally
  and deployed (2026-11-06). hoard only needs plain seconds for `expires_in`, so this
  blocks nothing.
- **[Operator] Decide on LICENSE.md.** TECH_STACK lists it in the repo layout but the
  project has none yet.
- **[Agent] README.md** at the root, in B3 (only after a GO). Until then the root has
  only `AGENTS.md`.
- **[Agent] Delete the `test/test` Artifacts repo** once Phase 1 no longer needs it, and
  log it in the FINDINGS resources table. It holds about 65 MiB of R3 test data.
