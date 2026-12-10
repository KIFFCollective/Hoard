---
name: newsecret
description: Add a secret or config value (session key, signing or encryption key, shared token, API key) for development and production, and deploy it, without asking the maintainer. Also moves a project whose Worker already has hand-set secrets to Infisical. Use when code needs a new environment variable, a secret is missing, varlock reports invalid env vars, `void deploy` or `secrets push` reports a missing or refused key, or a project is being onboarded to Infisical.
---

# Add a secret

You make, store and deploy secrets yourself. Ask the maintainer only for a value a person
has to fetch from another service (OAuth client credentials, a provider API key), or for
a backup of a value already on the Worker. Never print a secret value. Background:
`docs/TECH_STACK.md` module 8.8.

Infisical (project and folder in `package.json` under `"secrets"`) holds every
production value: this app's folder is `"path"`, values shared between apps are in
`/shared`. `pnpm run secrets status` shows, by name only, what is in Infisical, on the
Worker and in `env.ts`, and what a push would do.

## 1. Decide which kind it is

- **The project makes it** (session secret, signing key, encryption key, webhook secret):
  steps 2 and 3.
- **A token two KIFF apps share**: steps 2 and 4.
- **A credential from an outside service** (OAuth client, provider API key): step 5.
- **A plain setting, not secret** (port, flag, email address): a literal with
  `@sensitive=false` in `env/.env.schema`, and a default in `env.ts` or a value in
  Infisical for production.
- **The Worker already has it** (status says "NOT BACKED UP", or `gen` refuses): step 7.

## 2. Development value

Add to `env/.env.schema`, with a comment saying what it is for:

```env
# Signs session cookies in local development.
APP_SESSION_SECRET=cache(randomHex(32, bytes=true))
```

`randomHex(n)` counts characters unless you pass `bytes=true`; `randomHex(32, bytes=true)`
is 32 bytes (256 bits), right for any key. `cache(...)` keeps it stable on this machine.

## 3. Production value

```sh
pnpm run secrets gen APP_SESSION_SECRET      # 32 bytes; pass a second number for more
```

It is stored in Infisical (that is the backup) and kept if it already exists, so an
encryption key is never replaced by accident. For an ES256 private key (a JWK, for
example an OAuth client key) use `pnpm run secrets gen-jwk NAME`. `gen` refuses a name the Worker already
has: go to step 7 then. Otherwise go to step 6.

## 4. Token shared with another KIFF app

- If `pnpm run secrets link NAME` succeeds, it is linked. Go to step 6.
- If it says the name is not in `/shared`, nobody has made it yet: run
  `pnpm run secrets gen NAME --shared`, which stores it in `/shared` and links it here.
  The other app then runs `secrets link NAME`.
- If it says the name is this app's own value, stop and ask the maintainer: linking
  would change the value this app uses.
- For development, read it from Infisical `dev:/shared` with
  `NAME=infisical(shared, NAME)` (module 8.8, "Reading Infisical values in
  development"), or generate a dev value as in step 2 if the other app is not running
  locally.

## 5. Outside credential

1. `pnpm run secrets list` shows what is stored for production. For development values,
   see module 8.8, "Reading Infisical values in development".
2. If it is missing, ask the maintainer in one line, naming the key, where to get it, and
   where to put it: Infisical `prod:<path>/NAME` (and `dev:<path>/NAME` for a test key),
   or `/shared` if other apps use it too. Carry on with other work meanwhile. Push skips
   a stored name until `env.ts` declares it, so the order does not matter.

## 6. Wire it up and deploy

1. Add the variable to `env.ts` (`defineEnv`) so the server sees it with a type. Push
   only sends names declared there.
2. Check it resolves: `pnpm exec varlock load --agent` shows which item is wrong, if any.
   It shows each secret's first two characters, so do not paste its output elsewhere.
3. Restart `pnpm run dev` (`varlock run -- vp dev`); values are read at start.
4. Deploy with `pnpm run deploy`, which pushes the Infisical values to the Worker and
   then runs `void deploy`. A new required key in `env.ts` blocks `void deploy` until it
   is pushed, so never deploy with plain `void deploy` after adding one.

## 7. A value already on the Worker (onboarding)

The Worker holds a value someone set by hand. Infisical must get that same value from
the maintainer's backup. Never `gen` a replacement: a new encryption key makes stored
data unreadable, and a new `BETTER_AUTH_SECRET` signs every user out and, with the
`jwt()` plugin, breaks token signing for MCP clients (module 8.8, "Better Auth's
secret").

1. Run `pnpm run secrets status`. Collect every name marked "NOT BACKED UP" or
   "REFUSES".
2. Ask the maintainer once, listing those names: "Please copy each from your backup into
   Infisical `prod:<path>/NAME` and tell me which are in."
3. When they confirm, run `pnpm run secrets adopt NAME...` for exactly the names they
   confirmed, then `pnpm run deploy`. Adopt only on their word.

Module 8.8, "Moving an existing project to this flow", has the full steps, including the
`package.json` lines an older project needs.

## If something is missing

- `INFISICAL_CLIENT_ID is not set`, or `push skipped` during a deploy: the machine has
  no Infisical credentials. On the maintainer's machine, ask them to follow module 8.8,
  "Per machine, once". Anyone else deploys their own copy with `void secret put`
  (module 8.8, "Deploying without Infisical").
- Adding auth to a project: make `BETTER_AUTH_SECRET` with `secrets gen` before the
  first deploy, so it is backed up (module 8.8, "Better Auth's secret").
- `Not logged in` from Void, or push "could not list the Worker's secrets": the project
  is not connected to Cloudflare on this machine. Ask the maintainer to run
  `npx void connect --platform cloudflare` once.
- `folder belongs to Worker ...`: two apps use the same Infisical folder. Give this app
  its own `"path"` in `package.json` and ask the maintainer whether anything in the old
  folder belongs to it.
- Rotating a key is not built yet (module 8.8, "Rotation"). An encryption key needs a
  re-encryption plan before it changes; mention that in the change that adds it.
