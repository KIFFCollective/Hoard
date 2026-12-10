---
name: upgrade-deps
description: Move every dependency to its latest release that works, following the stack's version policy. Use when asked to upgrade, update packages, check for outdated dependencies, or after a stack update.
---

# Upgrade dependencies

The stack's rule: stay on the newest release that works, with caret ranges plus the
lockfile. Pin an exact version only for a hold recorded in `docs/DECISIONS.md`: a new
release breaks the project, or (Executor apps) `apps` must match the version the
Executor host runs. Background:
`docs/TECH_STACK.md` section 3 (version policy) and section 7 (upgrade policy).

1. Start from a clean git tree.
2. `pnpm outdated` to see what moved. Read the release notes of anything with a new
   major or minor version, and of Void, Vite+ and Better Auth on every release. Look
   for "breaking", "action required" and removed options.
3. `pnpm update --latest` (`-r` in a multi-package repo).
4. Run `pnpm run check`, `pnpm run build`. If `vp check` reports new
   errors after a Vite+ upgrade, try `pnpm exec vp check --fix --continue-on-error`
   first (TECH_STACK trap 9.34).
5. If something breaks and the fix is not quick, hold only that package: give it an
   exact version, add a dated line to `docs/DECISIONS.md` saying why, and add an
   [Agent] TODO to lift the hold.
6. Remove workarounds the upgrade made unnecessary (search `docs/TECH_STACK.md` traps
   for "recheck on upgrades").
7. Add a DECISIONS line listing what moved and what was checked. Add anything other
   projects should know to `docs/STACK_NOTES.md`.
