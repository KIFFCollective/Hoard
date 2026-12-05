---
name: stack-note
description: Record a finding that applies to every project on the KIFF stack (a trap, a fix, a version fact) in docs/STACK_NOTES.md. Use when you hit a framework bug, find a workaround, or learn something that contradicts docs/TECH_STACK.md.
---

# Record a stack note

`docs/TECH_STACK.md` is managed by `pancakes update`; edits there are overwritten. Findings
that every project should know go to `docs/STACK_NOTES.md`, which the stack maintainer
collects into the master copy.

Add one line at the bottom:

```
- YYYY-MM-DD: what happened, what fixed it, versions involved (void 1.12.2, vite-plus 1.8.0).
```

Write it so someone in another project can act on it: the error message as printed, the
cause if known, and the fix. Mark anything not yet proven with VERIFY. Project-only
facts go in `docs/SPEC.md` section 12 instead.
