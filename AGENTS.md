# Working agreement for coding agents

Project: hoard (working title), a Worker proxy in front of Cloudflare Artifacts that
sends Git traffic to Artifacts and LFS traffic to R2. Read `docs/SPEC.md` first, then
the roadmap milestone the maintainer names. Check `docs/TODO.md` for open items flagged
**[Agent]** or **[Operator]**.

Run `pnpm run check` to type-check, lint and test in one command, instead of running each tool separately.

v1 is done and released as `v0.1.0`. v2 (`docs/roadmap/v2.md`) is done and deployed
except P1, a plan for a custom domain. Take the first milestone in its order table that
is not ticked, one milestone per session. Keep
honoring the GO conditions in `docs/archive/FINDINGS.md` (G1, section 5).

## Where things live

- `docs/SPEC.md`: the stable contract.
- `docs/roadmap/v2.md`: current milestones (B5 to B9, R7, R8, P1) and their order.
- `docs/roadmap/v1.md`: finished v1 milestones (R0 to R6, G1, F1, B1 to B4).
- `README.md`: operator and user documentation. Update it when behavior changes.
- `docs/FINDINGS.md`: live log for new research evidence and new throwaway resources. The closed v1 and v2 log is `docs/archive/FINDINGS.md`.
- `docs/DECISIONS.md`: one entry per non-obvious choice, newest at the bottom.
- `docs/TODO.md`: open work, flagged [Operator] (needs the maintainer) or [Agent].
- `docs/REFERENCES.md`: docs and sources behind the spec.
- `docs/ISSUES.md`: upstream bugs being tracked.
- `docs/TECH_STACK.md`: the shared KIFF stack: tools, conventions, commands and known
  traps. Managed by pancakes (`.pancakes.json`); do not edit it here. Record stack-wide
  findings in `docs/STACK_NOTES.md` instead (stack-note skill).
- `.agents/skills/` (mirrored in `.claude/skills/`): task guides from the stack template
  (newsecret, upgrade-deps, stack-note, pancakes-update). Managed by pancakes; do not
  edit them here.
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
- Use the latest release of every dependency that works with hoard, with caret ranges
  plus the committed lockfile, and upgrade through `pnpm update --latest`, which
  respects pnpm's minimum release age. Pin an exact version only for a hold recorded in
  `docs/DECISIONS.md`, with an [Agent] TODO to lift it (TECH_STACK section 3, version
  policy). Never exclude a package from the release age without the same record.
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
- Secrets follow the newsecret skill (TECH_STACK module 8.8). Production values live in
  Infisical `prod:/hoard` and reach the Worker through `pnpm run deploy`
  (`scripts/secrets.mjs`). `pnpm run secrets status` shows by name what is in
  Infisical, on the Worker and in `env.ts`.
  - A new value hoard makes itself (a shared token or a key) is generated with
    `pnpm run secrets gen NAME`. Ask the maintainer only for a credential a person must
    fetch from another service (R2 keys, Cloudflare API tokens) or for a backup of a
    value already on the Worker.
  - Never generate or store a new value for a name the Worker already has, and run
    `secrets adopt` only for the names the maintainer confirms are in Infisical
    (newsecret step 7). All seven current secrets are in Infisical.
  - Two differences from the skill in hoard. Deploys still need the maintainer's
    go-ahead (above), so newsecret step 6 ends with asking, not deploying. And hoard
    does not use varlock yet: development values are in the root `.env` (gitignored,
    real outside credentials), so put a new development value there instead of
    `env/.env.schema`, and skip the varlock checks in step 6.
- Redact `Authorization` headers and `?expires=` token suffixes in any saved trace.
- Treat third-party code as untrusted. Read it before running or copying it.

## End of session

- Update `docs/FINDINGS.md` (research) or `docs/DECISIONS.md` (build), tick the
  milestone checklist, and update `docs/TODO.md`. Add stack-wide findings to
  `docs/STACK_NOTES.md`. Summarize what is done, what is blocked, and what you recommend
  next.
