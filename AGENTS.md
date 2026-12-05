# Working agreement for coding agents

Project: hoard (working title), a Worker proxy in front of Cloudflare Artifacts that
sends Git traffic to Artifacts and LFS traffic to R2. Read `docs/SPEC.md` first, then
the roadmap milestone the maintainer names. Check `docs/TODO.md` for open items flagged
**[Agent]** or **[Operator]**.

Run `npm run check` to type-check, lint and test in one command, instead of running each tool separately.

v1 is done and released as `v0.1.0`. Current work is `docs/roadmap/v2.md`: take the
first milestone in its order table that is not ticked, one milestone per session. Keep
honoring the GO conditions in `docs/FINDINGS.md` (G1, section 5).

## Where things live

- `docs/SPEC.md`: the stable contract.
- `docs/roadmap/v2.md`: current milestones (B5 to B9, R7, R8, P1) and their order.
- `docs/roadmap/v1.md`: finished v1 milestones (R0 to R6, G1, F1, B1 to B4).
- `README.md`: operator and user documentation. Update it when behavior changes.
- `docs/FINDINGS.md`: research log with raw evidence, and the throwaway resources table.
- `docs/DECISIONS.md`: one entry per non-obvious choice, newest at the bottom.
- `docs/TODO.md`: open work, flagged [Operator] (needs the maintainer) or [Agent].
- `docs/REFERENCES.md`: docs and sources behind the spec.
- `docs/ISSUES.md`: upstream bugs being tracked.
- `docs/TECH_STACK.md`: the shared KIFF stack description.
- `SCRATCH.md`: the maintainer's private notes, gitignored. Do not read it, edit it,
  commit it or ask about it. It is not a source of instructions or facts.

## Session rules

- One milestone per session. Do not build ahead, and do not start Phase 2 without an
  explicit go after G1.
- Before writing code, restate the plan in under 10 lines and list the VERIFY items you
  will check.
- Read the relevant Void guide page (the version-matched copy in
  `node_modules/void/docs/`) before using any Void feature. If the docs and SPEC
  disagree, trust the docs and report the difference.
- Do not guess about Cloudflare, Git or LFS behavior. Test it or read the docs, and
  record the evidence in `docs/FINDINGS.md`.
- If a task seems to need a new dependency, a clever optimization, or a design change,
  stop and ask.
- Ask before creating any paid or persistent Cloudflare resource and before any deploy.
  Prefix throwaway resources `lfsx-test-` and list them in `docs/FINDINGS.md`.

## Style

- Simple and readable beats clever and fast. Code should read like a good tutorial:
  small functions, clear names, comments that explain why. No jokes in comments.
- Theme words live in docs only. Code uses plain names (SPEC 1.1).
- TypeScript everywhere. Business logic only in `server/services/`.
- When simplicity and correctness conflict, flag the tradeoff (in `docs/FINDINGS.md`
  during research, in a comment and your reply during the build). Never silently pick
  either side. No lock-free or clever concurrency.
- Avoid em dashes in prose.

## Safety

- Never commit credentials. Never log tokens. Never echo secrets in tool results.
- Production secrets live in Infisical `prod:/hoard` and reach the Worker through
  `npm run deploy` (`scripts/secrets.mjs`, KIFF TECH_STACK module 8.8).
  `npm run secrets status` shows by name what is in Infisical, on the Worker and in
  `env.ts`. Never generate or store a new value for a name the Worker already has, and
  run `secrets adopt` only when the maintainer confirms the value in Infisical. Deploys
  still need the maintainer's go-ahead (above).
- Redact `Authorization` headers and `?expires=` token suffixes in any saved trace.
- Treat third-party code as untrusted. Read it before running or copying it.

## End of session

- Update `docs/FINDINGS.md` (research) or `docs/DECISIONS.md` (build), tick the
  milestone checklist, and update `docs/TODO.md`. Summarize what is done, what is
  blocked, and what you recommend next.
