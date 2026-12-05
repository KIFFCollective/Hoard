---
name: pancakes-update
description: Pull the latest KIFF tech stack template changes (config files, TECH_STACK.md, skills) into this project with the pancakes CLI. Use when asked to update the stack, sync with the template, or when docs/TECH_STACK.md looks out of date.
---

# Update from the stack template

This project was made or adopted with `pancakes`; `.pancakes.json` records which template commit it came
from. `pancakes update` merges every template change since then into the project with a
three-way merge, so local edits are kept.

1. Commit or stash all work. The update refuses to run on a dirty tree, so that
   `git diff` afterwards shows exactly what it changed.
2. `pnpm dlx github:KIFFCollective/Pancakes status` shows the template commits since
   the project's ref.
3. `pnpm dlx github:KIFFCollective/Pancakes update`.
4. Files listed under "Replaced" belong to the template (`docs/TECH_STACK.md`, skills);
   they are overwritten, not merged. Starter files (sample code, SPEC, TODO) are never
   touched.
5. Resolve any files listed under CONFLICTS (normal `<<<<<<<` markers: "project" is
   ours, the second template label is the new template). Binary files get a
   `.pancakes-new` copy instead.
6. Install anything it lists as missing template dependencies.
7. `pnpm install`, `pnpm run check`, `pnpm test`, `pnpm run build`.
8. Review `git diff`, then commit with a message naming the new template ref from
   `.pancakes.json`.

`pancakes diff <file>` shows how a project file differs from the template, which helps
when a file keeps conflicting.
