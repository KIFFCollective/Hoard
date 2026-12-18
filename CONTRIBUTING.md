# Contributing to hoard

Thanks for helping. hoard is a small volunteer project and may change direction or stop,
so please open an issue before starting anything larger than a bug fix. Replies can be
slow and nothing here is a promise of a fix, a review or a release date.

## Setup

You need Node.js (an LTS release) and pnpm. See "Requirements" in the
[README](README.md).

```sh
pnpm install
pnpm run dev     # local Worker
pnpm run check   # format, lint, type check and unit tests
```

The unit tests mock `fetch`, so no Cloudflare account or secret store is needed to
develop or to run them. The scripts in `scripts/` talk to a real deployment and are for
the maintainer.

## Before you open a pull request

- `pnpm run check` passes. `pnpm run fix` fixes formatting.
- `pnpm run build` passes.
- New behaviour has a test.
- A non-obvious choice gets one entry at the bottom of `docs/DECISIONS.md`.
- Behaviour changes are reflected in `README.md`.
- Never include real tokens, passwords, signed URLs or account details in code, tests,
  docs or issues.

## Style

- Simple and readable beats clever and fast: small functions, clear names, comments that
  explain why. No clever concurrency.
- Business logic lives in `server/services/`. Routes stay thin.
- Cheese theming belongs in docs only. Code uses plain names.
- TypeScript everywhere. Please ask before adding a dependency, and check that its
  license is compatible with the AGPL.
- Do not guess about Cloudflare, Git or LFS behaviour. Test it or read the docs, and
  record the evidence in `docs/archive/FINDINGS.md`.
- Avoid em dashes in prose.

## AI coding agents

`AGENTS.md` holds the working rules for AI coding agents, and the maintainer uses them
for much of the work. In plain words: one milestone per session, state a plan before
writing code, read the docs before using a feature, record evidence for any claim about
Cloudflare, Git or LFS, ask before adding a dependency or changing the design, and never
commit or print secrets. The parts about production secrets, deploys and Cloudflare
resources only apply to the maintainer.

Some files come from a shared project template and are overwritten on update, so please
do not edit them here: `docs/TECH_STACK.md`, and the task guides in `.agents/skills/` and
`.claude/skills/`.

## License of contributions

By contributing you agree that your contribution is licensed under
AGPL-3.0-or-later, like the rest of the project.
