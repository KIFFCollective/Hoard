# hoard

hoard lets you keep large files in Git repos hosted on
[Cloudflare Artifacts](https://developers.cloudflare.com/artifacts/), using only the
standard `git` and `git-lfs` clients. It is a Cloudflare Worker that sits in front of
Artifacts. Git traffic passes through to Artifacts unchanged, and Git LFS traffic is
answered by hoard, which stores the file contents in R2.

```mermaid
graph LR;

subgraph Regular Git Commands;
A[Git Operations]
B[Git LFS Operations]
end;

A-->W;
B-->W;

W[Hoard Worker]

ART[Cloudflare Artifacts]
R2[Cloudflare R2]

W-->ART
W-->R2

```

## Status

> [!CAUTION]
> EXPERIMENTAL, Unfinished.

Hoard is a cool idea, but we're unsure if we're going to finish it. We're releasing it now because we're trying to build in public. Share what we're looking at etc. A full Human pass is planned before initial release.

Use at your own caution. And yes its AGPL.

## Usage

```
git clone https://<hoard-host>/git/<namespace>/cheese.git
cd cheese
cp ~/renders/wheel.psd .
git add wheel.psd
git commit -m "add the wheel"
git push
```

There is no `git lfs track` and no `.lfsconfig` in this flow. A repo created from the
namespace's template starts with a `.gitattributes` that already lists common large
file types, so git-lfs picks them up on `git add`. A blank repo has none (see "Create a
repo"). Users have one URL and one credential per repo.

The last tagged release is 0.1.0, the first build of the experiment. The `main` branch
adds admin routes for repo management, fork support, expired-token handling and garbage
collection, and that is what this README describes (evidence in `docs/FINDINGS.md`).
Artifacts itself is in open beta, so do not keep data in hoard that exists nowhere
else.

## How it works

```
git / git-lfs client
        |
        v
   hoard Worker (one hostname)
        |
        |-- .../info/lfs/objects/batch  -> checks the caller's token with Artifacts,
        |                                  answers with presigned R2 URLs
        |-- .../info/lfs/locks/verify   -> "no locks"
        |
        `-- info/refs, git-upload-pack,
            git-receive-pack            -> streamed unchanged to Artifacts

client PUT and GET of LFS file contents go straight to R2 using the presigned URLs.
File contents never pass through the Worker.
```

- Git history, including the small LFS pointer files, lives in Artifacts.
- LFS file contents live in R2 under `<namespace>/<repo>/<oid>`, so each repo's files
  are separate.
- hoard stores no credentials. To decide whether a caller may read or write a repo's
  LFS files, it sends the caller's own Artifacts token to Artifacts and asks whether
  that token could clone (for downloads) or push (for uploads).
- Every upload URL has the file's SHA-256 signed into it, so R2 only accepts bytes that
  match the file's LFS name. A file that is already stored is never offered for upload
  again.

## Requirements

- A Cloudflare account on the [Workers Paid plan](https://developers.cloudflare.com/workers/platform/pricing/),
  which Artifacts requires.
- An R2 bucket for LFS files, and an R2 API token (S3 access key ID and secret) with
  Object Read and Write on that bucket only.
- Node.js 24.22 or later 24.x, or 26.12 or later (tested with Node 26.14.0), and
  [pnpm](https://pnpm.io/installation) to build and deploy. Install pnpm with
  `npm install -g pnpm@latest`; Node 25 and later have no Corepack.
- For users: `git` and `git-lfs` (tested with git 2.53.0 and git-lfs 3.7.1), with
  `git lfs install` run once per machine.
- For operators: a Cloudflare API token with **Artifacts Edit** on this account only
  (hoard uses it to manage repos), and `curl` for the admin routes.

## Deploy hoard

1. Install dependencies.

   ```
   pnpm install
   ```

2. Before the first deploy, open `void.config.ts`. `cloudflare.routes` names the
   maintainer's hostname, `hoard.kiff.website`, which your account cannot use. Set it to
   `routes: []` to use your workers.dev address, or put a hostname from a zone in your own
   account there. The examples below use the maintainer's host; replace it with yours.

   Connect the project to your Cloudflare account. This signs you in through the
   browser and saves the account in `void.config.ts`.

   ```
   pnpm exec void connect --platform cloudflare
   ```

3. Set the seven Worker secrets. Each command asks for the value with hidden input.

   ```
   pnpm exec void secret put ACCOUNT_ID            # your Cloudflare account ID
   pnpm exec void secret put R2_LFS_BUCKET         # the R2 bucket name
   pnpm exec void secret put R2_ACCESS_KEY         # R2 API token: access key ID
   pnpm exec void secret put R2_SECRET_ACCESS_KEY  # R2 API token: secret access key
   pnpm exec void secret put ARTIFACTS_API_TOKEN   # Cloudflare API token, Artifacts Edit only
   pnpm exec void secret put ADMIN_TOKEN           # admin route secret, at least 32 characters
   pnpm exec void secret put GC_TOKEN              # garbage collection route secret, at least 32 characters
   ```

   Generate `ADMIN_TOKEN` and `GC_TOKEN` with `openssl rand -hex 32` (two different
   values) and keep them somewhere private. Anyone holding `ADMIN_TOKEN` can create and
   delete every repo. The admin routes stay disabled (`503`) while `ADMIN_TOKEN` is
   missing or shorter than 32 characters, and the garbage collection routes do the same
   for `GC_TOKEN`.

   Optional, for agents (the MCP route, still being built: `docs/roadmap/mcp.md`): two
   more values. Both default to empty, which keeps agents out.

   ```
   pnpm exec void secret put AGENT_ADMIN_TOKEN     # agent secret, at least 32 characters
   pnpm exec void secret put AGENT_NAMESPACES      # namespaces agents may use, e.g. team,lfsx-test-mcp
   ```

   `AGENT_ADMIN_TOKEN` must differ from `ADMIN_TOKEN` and `GC_TOKEN`; if it matches
   either, agents are refused. It never opens the admin or garbage collection routes.

4. Deploy.

   ```
   pnpm run deploy
   ```

   This runs `scripts/secrets.mjs push` and then `void deploy`. The push step copies the
   maintainer's values from Infisical. Without Infisical credentials it prints a warning
   and does nothing, so for your own copy it is the same as `pnpm exec void deploy`.

   The first deploy that adds or changes a Durable Object class (the garbage collection
   container adds one) is refused by the normal deploy. Run
   `pnpm exec void deploy --platform cloudflare --atomic` once in that case.

   hoard is then served at `https://hoard.<your-subdomain>.workers.dev`, and its
   landing page is the root route (`/`).
   `void.config.ts` sets `cloudflare.workers_dev: true`. Without it the workers.dev URL
   stays off and every request gets Cloudflare error 1042.

For local development, put the same seven values in a `.env` file at the project root
(it is gitignored) and run `pnpm run dev`.

## Admin routes (operators)

Operators manage repos through hoard's `/admin/` routes. Every call needs
`Authorization: Bearer <ADMIN_TOKEN>`. User tokens never work here, and `ADMIN_TOKEN`
never works on the Git and LFS routes. The examples use these shell variables:

```
HOARD=https://hoard.kiff.website
ADMIN="Authorization: Bearer <ADMIN_TOKEN>"
```

Namespace names are 2 to 63 characters. Namespace and repo names start with a letter or
digit and may contain letters, digits, `.`, `_` and `-`. hoard limits repo names to 100
characters. The name `template` is reserved (see below).

### Create a namespace

hoard creates repos only in a namespace that already exists. `POST /admin/repos` for any
other namespace answers `404` and creates nothing, so a typo cannot make a new namespace.
Create a namespace once with the Artifacts REST API, using the same Cloudflare API token
as `ARTIFACTS_API_TOKEN` (Artifacts Edit):

```
curl -X POST -H "Authorization: Bearer <ARTIFACTS_API_TOKEN>"   -H "Content-Type: application/json" -d '{"namespace":"<namespace>"}'   "https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/artifacts/namespaces"
```

The answer is `201`, or `409` if the namespace exists already. The Cloudflare dashboard
can create namespaces too (Artifacts, Namespaces). Add
`"jurisdiction":"eu"` or `"us"` to keep its repos in that region; this cannot be changed
later. `scripts/create-repo.sh` also creates the namespace when it does not exist yet,
because Artifacts creates one on demand for a direct `POST /repos`. An empty namespace
can be deleted with `DELETE` on `.../artifacts/namespaces/<namespace>`.

### Optional, once per namespace: create the template repo

When a namespace has a repo called `template`, new repos are forks of it and start with
its seeded `.gitattributes`. Without one, new repos start blank. Create it once per
namespace with the script (it needs `ACCOUNT_ID` and `ARTIFACTS_API_TOKEN` in `.env`):

```
TOKEN_FILE=~/private/template.token NAMESPACE=<namespace> TTL=3600 \
bash scripts/create-repo.sh template
```

The token it writes is only needed if you want to change the template later (for
example to edit its `.gitattributes`); delete the file otherwise. Changes to the
template only affect repos created afterwards. The admin routes refuse to create or
delete a repo called `template`. Delete it with the REST API or the dashboard if you
must.

### Create a repo

```
curl -X POST -H "$ADMIN" -H "Content-Type: application/json" \
  -d '{"namespace":"<namespace>","name":"cheese","ttl":2592000}' "$HOARD/admin/repos"
```

The answer (`201`) holds the hoard remote URL, a write token, and `created_from`, which
says how the repo was made: `"template"` or `"blank"`. The token is shown
only in this answer, never again, and hoard never logs it. Give the user the URL and
the token over a safe channel. The token is their credential for both Git and LFS.

```
{ "namespace": "<namespace>", "name": "cheese",
  "remote": "https://hoard.kiff.website/git/<namespace>/cheese.git",
  "created_from": "template",
  "token": "art_v2_...?expires=...", "token_id": "...", "scope": "write",
  "expires_at": "..." }
```

`ttl` is the token lifetime in seconds. It is optional. The default is 2,592,000
(30 days), the minimum is 60 and the maximum is 31,536,000 (one year). An existing name
gets `409`.

A namespace that does not exist gets `404` with a hint, whatever `template` says, and
nothing is created (see "Create a namespace").

`template` is optional and chooses how the repo starts:

- left out: a fork of the namespace's `template` repo if it exists, otherwise blank;
- `true`: a fork of the template. If the namespace has no template, the answer is `404`
  with a hint, and nothing is created;
- `false`: blank, even when a template exists.

A blank repo is empty: no commits and no `.gitattributes`. Until the user adds one,
git-lfs tracks nothing, so large files go into Git itself instead of R2. Tell the user
to copy `seed/gitattributes` into the repo as `.gitattributes` and commit it before
adding any large file (see "The seeded patterns").

### List repos

```
# The newest 100 repos of a namespace (limit 1 to 200, default 100):
curl -H "$ADMIN" "$HOARD/admin/repos?namespace=<namespace>&limit=100"

# The next page, while next_cursor is not null:
curl -H "$ADMIN" "$HOARD/admin/repos?namespace=<namespace>&cursor=<next_cursor>"
```

The answer lists each repo's `name`, hoard `remote`, `parent` (the repo it was forked
from, `template` for a repo made from the template, or `null`), `created_at`,
`updated_at`, `last_push_at` and `read_only`, newest first, plus `next_cursor`. Pass only
a `next_cursor` from a previous answer: Artifacts ignores a cursor it does not know and
starts again at the first page. A namespace that does not exist gets `404`; an empty one
gets an empty list.

### Mint, list and revoke tokens

```
# Another token, for rotation or a read-only user (scope "read" or "write"):
curl -X POST -H "$ADMIN" -H "Content-Type: application/json" \
  -d '{"scope":"read","ttl":2592000}' "$HOARD/admin/repos/<namespace>/cheese/tokens"

# The repo's tokens (id, scope, state, dates; never the token itself):
curl -H "$ADMIN" "$HOARD/admin/repos/<namespace>/cheese/tokens"

# Revoke one by id:
curl -X DELETE -H "$ADMIN" "$HOARD/admin/repos/<namespace>/cheese/tokens/<token id>"
```

Revocation takes effect at once. hoard first checks that the id belongs to that repo,
because Artifacts revokes ids across the whole namespace. A revoked token gets `403`,
not `401`, so the user's git does not ask for a new token by itself. They have to
remove the old one from their credential helper (see "When your token expires").

### Fork a repo

```
curl -X POST -H "$ADMIN" -H "Content-Type: application/json" \
  -d '{"name":"brie","ttl":2592000}' "$HOARD/admin/repos/<namespace>/cheese/fork"
```

This forks `cheese` into a new repo `brie` in the same namespace, copies every LFS file
of `cheese` to `brie`, and mints a write token for `brie`. The answer (`201`) looks like
the one for creating a repo, plus `parent` and the copy counts. The fork keeps its own
copies, so it keeps working if `cheese` is later deleted. Each shared LFS file is then
stored, and paid for, twice. `ttl` works as above. An existing name gets `409`.

One call copies at most 1,000 LFS files. If `more_objects_remaining` is `true`, continue
with `copy-from-parent` (below) and pass the `next_start_after` value from the answer.

### Copy LFS files into a fork made elsewhere

A fork made in the Cloudflare dashboard or with the Artifacts API has no LFS files in
hoard, so its LFS downloads fail. Copy its parent's files into it:

```
curl -X POST -H "$ADMIN" "$HOARD/admin/repos/<namespace>/brie/copy-from-parent"

# Continue a copy that stopped at the 1,000 file limit:
curl -X POST -H "$ADMIN" -H "Content-Type: application/json" \
  -d '{"start_after":"<next_start_after from the last answer>"}' \
  "$HOARD/admin/repos/<namespace>/brie/copy-from-parent"
```

hoard reads the parent from Artifacts and names it in the answer as `parent`. Check that
it is the repo you expect: if the original parent was deleted and a new repo now has its
name, hoard copies from the new repo. A repo that is not a fork (a blank repo, for
example), or that was created from the template, gets `409`. Running the copy again is safe. It copies the files again
(one R2 write operation each) but changes nothing.

### Delete a repo

```
curl -X DELETE -H "$ADMIN" "$HOARD/admin/repos/<namespace>/cheese"
```

This deletes the Artifacts repo, then moves every LFS file under the repo's R2 prefix to
`.trash/<namespace>/<repo>/` in the same bucket. An R2 lifecycle rule removes trash after
30 days (see "Garbage collection"), so until then an accidental delete can be undone on
the LFS side (the Git history is gone for good). The answer counts the moved objects
(`objects_trashed`). One call moves at most 2,000 objects; if `more_objects_remaining` is
`true`, run the same command again. Repeating it is always safe. Git access ends a few
seconds after the call. If anyone might still have been pushing, run it once more a
minute later to move any LFS files uploaded in those seconds (the weekly garbage
collection also finds them).

### Without the admin routes

`scripts/create-repo.sh` still creates a repo directly (it needs `ACCOUNT_ID` and
`ARTIFACTS_API_TOKEN` in `.env`):

```
TOKEN_FILE=~/private/cheese.token \
PROXY=https://hoard.kiff.website \
NAMESPACE=<namespace> \
bash scripts/create-repo.sh cheese
```

- `TOKEN_FILE` is where the new token is written. It is never printed, and the script
  refuses to overwrite an existing file. On Windows the file is readable by other local
  users, so keep it in a private folder.
- `TTL` sets the token lifetime in seconds (default 30 days, maximum one year).
- `NAMESPACE` defaults to `ARTIFACTS_NAMESPACE` from `.env`.

### The seeded patterns

`seed/gitattributes` sends these file types to LFS: `.zip`, `.7z`, `.gz`, `.tar`,
`.iso`, `.bin`, `.exe`, `.dll`, `.psd`, `.blend`, `.fbx`, `.wav`, `.mp4` and `.mov`.
Edit the file before creating repos to change the default. In an existing repo, edit
its `.gitattributes` and commit the change.

A pattern must be in `.gitattributes` before a file of that type is committed. A file
committed earlier stays a normal Git file and counts against the Artifacts limits
below. `git lfs migrate import --include="*.ext"` can convert such files, but it
rewrites history.

## Use a hoard repo (users)

1. Run `git lfs install` once per machine, if you have not already.
2. Clone the URL you were given. When git asks, enter any username and paste the token
   as the password. Your credential helper stores it, and both Git and LFS use it from
   then on.

   ```
   git clone https://<hoard-host>/git/<namespace>/cheese.git
   ```

3. Work as usual: `git add`, `git commit`, `git push`, `git pull`. Files matching the
   repo's `.gitattributes` patterns go to LFS automatically.

If you use more than one repo on the same hoard host, tell your credential helper to
keep one token per repo. Run this once:

```
git config --global credential.https://<hoard-host>.useHttpPath true
```

### Passing the token as a header instead

If you prefer `http.extraHeader` over a credential helper, scope it to the hoard URL:

```
git -c "http.https://<hoard-host>/.extraHeader=Authorization: Bearer <token>" clone https://<hoard-host>/git/<namespace>/cheese.git
```

Do not use an unscoped `-c http.extraHeader=...`. git-lfs would also send the header to
R2, which then rejects every upload with `400 InvalidRequest: Missing x-amz-content-sha256`,
and the token would reach R2.

### Starting from an existing local repo

A blank repo (`"created_from": "blank"`) is empty, so you can add the hoard remote and
push straight away; copy `seed/gitattributes` in as `.gitattributes` and commit it
before your first commit with large files. A repo created from the template already
has a first commit. If you started with `git init` and push to it, git answers
`rejected (fetch first)`. Either:

- copy `seed/gitattributes` into your project as `.gitattributes` before your first
  commit, add the hoard remote, then run `git pull --allow-unrelated-histories` once
  and push; or
- clone the hoard repo first and move your files into it.

### When your token expires

hoard answers an expired token with `401`, so git removes it from your credential
helper. The command that hits the expired token fails once with
`fatal: Authentication failed`; ask your operator for a new token and run the command
again, and git asks you for it. LFS commands (such as `git lfs pull`) ask for the new
token straight away.

hoard knows a token has expired from the `?expires=<unix time>` part at its end, so keep
that part when you paste a token. A token without it still works, but once it expires
git reports `403` instead, and you have to remove it yourself (for example
`printf 'protocol=https\nhost=<hoard-host>\n\n' | git credential reject`) before git
asks for a new one.

## Garbage collection

LFS has no server-side delete, so hoard collects the garbage itself. An LFS file is
garbage when no ref (branch or tag) of its repo reaches it, in any commit of the history
that the refs still reach, and it was written more than 14 days ago. That covers files of
a deleted branch, of rewritten history, and uploads whose push never arrived. Old versions
of a file that is still in reachable history are never garbage.

How it works:

- The **mark** step lists the oids a repo still references: it clones the repo as a mirror
  and runs `git lfs ls-files --all` (`scripts/gc-mark.sh`).
- The **sweep** step (in the Worker) lists the repo's R2 objects and **moves** the
  unreferenced ones older than 14 days to `.trash/<namespace>/<repo>/<oid>`. It checks the
  age again just before each move, copies before it deletes, and logs every move. Nothing
  is deleted outright: an R2 lifecycle rule on the `.trash/` prefix removes trash after 30
  days.
- Prefixes of repos that no longer exist (uploads that landed just after a repo delete)
  are found and swept the same way, with no references.
- The upload batch uploads a file again if the stored copy is 13 days old or older. That
  resets its age, so a file a new push relies on can never be swept before the push lands.

**Dry run first.** Every mode defaults to a report that moves nothing.

### The weekly run

`crons/gc.ts` runs Sundays at 03:00 UTC and only plans. It finds the repos with LFS files
in R2, checks them against Artifacts' repo list (a repo in R2 that the list does not have
is an orphan; if the list fails, that namespace is skipped this week), and starts one
Cloudflare Workflow instance per repo (`workflows/gc-repo.ts`), due repos first, except
repos another run started under an hour ago. At most 10 instances run at once
(`void.config.ts`, `cloudflare.workflows`). One instance does this:

```mermaid
flowchart TD
  start([Instance for one repo]) --> orphan{Orphan?}
  orphan -- no --> check{Due by state,<br/>or ref hash changed?}
  check -- no --> skip([Report unchanged,<br/>no container])
  check -- yes --> mark[Mark in a fresh sandbox,<br/>then report or sweep]
  orphan -- yes --> gone{Artifacts still<br/>answers 404?}
  gone -- yes --> empty[Sweep with no references]
  gone -- no --> mark
  mark --> save([Save state and report])
  empty --> save
```

A repo is due when it was never marked in sweep mode, when its last attempt failed or
never finished, when an upload's grace has passed, when a young unreferenced file comes of
age, or after 30 days without a mark. Otherwise the instance reads the repo's ref
advertisement with a read token (a free request) and compares its hash with the one stored
at the last sweep-fed mark. A push, a deleted branch or a force push changes it. The repo
is skipped only when the hashes match. A failed read, or a reply that lists no refs, means
a mark, and no hash is stored.

The mark step runs in a fresh Cloudflare Sandbox (a container built from
`sandbox/Dockerfile`, with git and git-lfs), destroyed afterwards, with a read token that
lives 10 minutes and is passed in the environment only. Mark and sweep are one step,
retried twice, 5 minutes apart. The sweep refuses a reference list more than 1 hour old.
A repo whose mark step fails is never swept, and neither is a repo Artifacts still has
whose mark step found no LFS references at all: that looks like a broken mark, so the
instance ends as errored for an operator to check.

State is one row per repo in the `gc_repo_state` table of hoard's D1 database
(`db/schema.ts`; `void deploy` creates the database and applies `db/migrations/`). If D1
cannot be read, the repo counts as due; a failed write is logged and the run goes on. A
report-mode run records no mark and no ref hash, so in report mode every repo is marked
every week.

The LFS batch route sets the upload signal. When it hands out an upload URL it records the
upload time plus 14 days for the repo, keeping the earliest value, so uploads whose push
never arrives are collected once their grace has passed. The write runs beside the
response and can never fail an upload: an error is logged as `gc-upload-marker failed` and
the 30 day pass covers the repo.

`GC_MODE` decides what a run does with the garbage: `report` (the default) writes one
`gc-candidate` log line per file it would move, `sweep` moves them. To turn sweeping on,
set `GC_MODE` to `sweep` (a Worker variable or secret:
`pnpm exec void secret put GC_MODE`) and deploy, after reading a report in
`void project logs`.

The run saves its report in the LFS bucket: the planner writes `.gc/last-run.json` (and
`.gc/runs/<date>/plan.json`) with what it started and left out, and each instance writes
`.gc/runs/<date>/<namespace>/<repo>.json` with its result and counts (files listed,
referenced, too young, candidates, bytes, moved). They hold no file ids and no error text;
those are in the log lines. Agents read them with `gc_last_report`. A failed save is
logged and does not fail the run. The Cloudflare dashboard shows each instance's status.

Setting it up (once, by the operator; none of it happens by itself):

1. Containers need the Workers Paid plan and a deploy credential with Containers: Edit and
   Cloudchamber: Edit. If the deploy of the Workflow is refused, add Account Settings: Read.
2. Build and push the image (needs Docker once per change):
   `docker build -f sandbox/Dockerfile -t hoard-gc:<tag> .` then
   `wrangler containers push hoard-gc:<tag>`. Put the digest it prints into
   `sandbox.image` in `void.config.ts`
   (`registry.cloudflare.com/<account>/hoard-gc@sha256:<digest>`). A normal
   `pnpm run deploy` then builds nothing.
3. Add the lifecycle rule **before the first real sweep**, and check the prefix is exactly
   `.trash/` (a rule with no prefix would expire every LFS file):

   ```
   wrangler r2 bucket lifecycle add <bucket> trash-expiry ".trash/" --expire-days 30
   wrangler r2 bucket lifecycle list <bucket>
   ```

4. Set `GC_TOKEN` (`pnpm run secrets gen GC_TOKEN` for the maintainer's copy), deploy, and
   read the first report in the logs.

`pnpm run dev` leaves the container out (Cloudflare's dev server cannot run containers on
Windows). Schedules do not fire in dev; the planner's and the Workflow's logic are covered
by unit tests.

### Running it by hand

`scripts/gc.ts` does the same from an operator's machine (needs git, git-lfs and bash, and
`GC_TOKEN`, `ADMIN_TOKEN` and `ACCOUNT_ID` in `.env`):

```
PROXY=$HOARD node --env-file=.env scripts/gc.ts                       # dry run, every repo
PROXY=$HOARD node --env-file=.env scripts/gc.ts --repo team/cheese    # dry run, one repo
PROXY=$HOARD node --env-file=.env scripts/gc.ts --repo team/cheese --sweep
PROXY=$HOARD node --env-file=.env scripts/gc.ts --repo team/cheese --restore <oid> <oid>
```

`--sweep` also refuses a live repo whose mark found no references. If such a repo really
has only garbage (for example uploads whose push never arrived), check it, then call the
sweep route yourself with `{"referenced": []}`.

### Routes (`Authorization: Bearer <GC_TOKEN>`)

`GC_TOKEN` opens only these routes, and `ADMIN_TOKEN` does not open them.

| Route                                | What it does                                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `GET /gc/repos`                      | Repos with objects in R2, and whether Artifacts still has each one (`exists: false` is an orphan prefix).    |
| `GET /gc/repos/<ns>/<name>/objects`  | A page of the repo's objects with size and last-modified time (`start_after` is an oid cursor).              |
| `POST /gc/repos/<ns>/<name>/report`  | Body `{"referenced": [oids]}`. Lists what a sweep would move. Changes nothing.                               |
| `POST /gc/repos/<ns>/<name>/sweep`   | Same body. Moves the garbage to `.trash/`. At most 1,000 per call; repeat while `more_candidates_remaining`. |
| `POST /gc/repos/<ns>/<name>/restore` | Body `{"oids": [oids]}`. Copies files back from `.trash/`. A restored file counts as new for 14 days.        |

`referenced` must always be present, even when empty; a missing list is refused. The
grace (`grace_seconds`) can be longer than 14 days or shorter, but never below one day
(86400), on every route. There is no override. Tests that need a grace of seconds run the
sweep on their own machine with `scripts/gc.ts --local`, straight against R2, and only
for repos named `lfsx-test-*` (`scripts/b9-integration.sh`).

### Restoring

Within 30 days of a move, `restore` brings a file back (or `git lfs push --all origin`
from any clone that has the file uploads it again).

## Agents (MCP)

Coding agents can manage hoard repos through an MCP server at `POST /mcp`, with their
own secret, `AGENT_ADMIN_TOKEN`. Agents never get `ADMIN_TOKEN` or `GC_TOKEN`: the agent
token opens only `/mcp`, and the other two do not open it. The plan is
`docs/roadmap/mcp.md`.

What the operator sets (see "Deploy hoard"):

- `AGENT_ADMIN_TOKEN`: at least 32 characters, different from `ADMIN_TOKEN` and
  `GC_TOKEN`. Unset, `/mcp` answers `503`.
- `AGENT_NAMESPACES`: the namespaces agents may use, comma separated. Every tool refuses
  any other namespace before it calls Artifacts. Unset, agents can use none.

Tools:

| Tool               | What it does                                                                                  | Hint        |
| ------------------ | --------------------------------------------------------------------------------------------- | ----------- |
| `list_repos`       | One page (up to 100) of a namespace's repos, newest first, with clone URLs and `next_cursor`. | read-only   |
| `list_tokens`      | A repo's tokens in every state, with id, scope and dates; never a token's value.              | read-only   |
| `gc_status`        | The namespace's repos that have LFS files in storage, and whether each repo still exists.     | read-only   |
| `gc_last_report`   | The last weekly garbage collection run's counts for the namespace's repos.                    | read-only   |
| `create_repo`      | Creates a repo (from the template or blank) and returns its clone URL and a write token.      |             |
| `mint_token`       | Mints a `read` or `write` token for a repo.                                                   |             |
| `revoke_token`     | Revokes one of a repo's tokens by id.                                                         | destructive |
| `fork_repo`        | Forks a repo in the same namespace, copies its LFS files, and returns a write token.          |             |
| `copy_from_parent` | Continues copying a fork's LFS files from its parent, 1,000 per call.                         | idempotent  |

There is no tool to delete a repo or to sweep or restore LFS files; those stay with
`ADMIN_TOKEN` and `GC_TOKEN`. Clients such as Claude Code use the hints to decide when to
ask the developer first; the hard limits below hold whatever the client does:

- Only namespaces in `AGENT_NAMESPACES`, checked before any Artifacts call.
- Tokens from `create_repo`, `fork_repo` and `mint_token` last 1 day unless the agent
  asks for less or more, and at most 7 days.
- `create_repo` and `fork_repo` stop once a namespace has 10 repos created in the last
  24 hours (by anyone). The count comes from Artifacts, so two calls at the same moment
  can both pass: it is a brake, not an exact quota.
- `mint_token` stops once a repo has 5 active tokens. A new repo already has 2: the
  one hoard returns and a 24 hour one Artifacts makes on every create and fork.
- The `template` repo cannot be targeted by name; `create_repo` can still start from it.

A tool that returns a token shows it once, in its answer, and asks the agent to hand it
to git's credential helper rather than repeat it. Tokens are never logged.

### Connect Claude Code

Keep the token in an environment variable, never in a chat or a committed file. In the
shell or secret manager that starts Claude Code:

```
export HOARD_AGENT_TOKEN=<AGENT_ADMIN_TOKEN>
```

Then add hoard to the project's `.mcp.json`. Claude Code expands `${HOARD_AGENT_TOKEN}`
when it starts, so the file holds no secret and can be committed:

```json
{
  "mcpServers": {
    "hoard": {
      "type": "http",
      "url": "https://hoard.kiff.website/mcp",
      "headers": {
        "Authorization": "Bearer ${HOARD_AGENT_TOKEN}",
        "X-Hoard-Agent": "claude-code"
      }
    }
  }
}
```

`X-Hoard-Agent` is optional: a short label (letters, digits, `. _ @ : -`, up to 64
characters) that hoard writes into its log line for each call, so the operator can tell
agents apart. It is a label, not a permission. Claude Code asks once to approve a server
from a project's `.mcp.json`. This setup was checked with Claude Code 2.1.337
(FINDINGS M5); other clients (Cursor, VS Code, Codex) need the same three things, the
URL, the `Authorization` header and the token from an environment variable, but their
config has not been checked yet.

### Check a hoard end to end

`scripts/mcp-integration.ts` runs every tool in both protocol versions against a running
hoard, pushes and clones a real LFS file with the token `create_repo` returns, checks the
refusals and both caps, then deletes what it made. It prints PASS or FAIL per step, never
a token, and is never run in CI.

```
# Local (`pnpm run dev`), with AGENT_ADMIN_TOKEN and ADMIN_TOKEN from .env:
PROXY=http://localhost:5173 node --env-file=.env scripts/mcp-integration.ts

# Production, with both tokens read from Infisical:
PROXY=$HOARD SECRETS=infisical node --env-file=.env scripts/mcp-integration.ts
```

It works in `lfsx-test-mcp` (`NAMESPACE` to change), which must be in `AGENT_NAMESPACES`.
`CREATE_NAMESPACE=1` creates the namespace when missing, `CAPS=0` skips the cap checks
(they create up to 10 small repos), and `KEEP=1` keeps the repos.

### What the route refuses

- Any request with an `Origin` header gets `403`, so a web page cannot use a token saved
  in a browser. CLI agents send no `Origin`.
- `GET` and `DELETE` get `405`: the route is stateless and offers no stream or session.
- A body over 64 KB gets `413`.
- claude.ai and Claude Desktop connectors cannot connect: they expect OAuth, which hoard
  does not offer (plan question 9).

Each call is logged with `void project logs` as a `mcp` line (method, status, agent
label, token fingerprint) and, for a tool, a `mcp-tool` line (tool, namespace, repo,
result). Never the token.

### Repo tools for repo-token holders

A developer who holds only a repo token (the one they clone and push with) can read
metadata about that one repo through `POST /mcp/<namespace>/<repo>`. The agent token
does not open this route, and a repo token does not open `/mcp`.

| Tool           | What it does                                                                                     | Hint      |
| -------------- | ------------------------------------------------------------------------------------------------ | --------- |
| `repo_info`    | The repo's created, updated and last push times, default branch, read-only flag and fork parent. | read-only |
| `token_expiry` | The repo's active tokens (scope, created, expires; no values or ids) and the expiry on yours.    | read-only |
| `lfs_usage`    | How many LFS files the repo keeps and their total size, counting up to 10,000 files.             | read-only |

Nothing on this route changes anything. Each request costs one check against Artifacts,
the same one the LFS routes make: a read or write token for that repo is accepted. A
missing token, an expired one, or one of hoard's own tokens gets `401` without that
check. Any other token gets what Artifacts answers: `403` for a token for another repo or
an unknown token, `401` when Artifacts asks for credentials. Past 10,000 files, `lfs_usage` answers with
`complete: false` and counts that are a lower bound, so one call never lists more than
10 pages from R2.

For Claude Code, with the repo token in `HOARD_REPO_TOKEN`:

```json
{
  "mcpServers": {
    "hoard-repo": {
      "type": "http",
      "url": "https://hoard.kiff.website/mcp/<namespace>/<repo>",
      "headers": { "Authorization": "Bearer ${HOARD_REPO_TOKEN}" }
    }
  }
}
```

The same refusals apply as on `/mcp` (`Origin`, method, body size). Calls are logged as
`mcp-repo` lines (method, status, namespace, repo, token fingerprint) and `mcp-tool`
lines.

## Errors you may see

| Message                                                                                                                   | Meaning                                                                                     | What to do                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `artifacts_git_receive_pack_object_too_large: a pushed object is ... the per-object limit is 33,554,432 bytes (32.0 MiB)` | A normal Git file is over 32 MiB.                                                           | Add its pattern to `.gitattributes`, then remove the file from the pushed commits and commit it again so it goes to LFS. |
| `remote unpack failed: zlib member compressed data exceeds maximum`                                                       | An already-compressed file (zip, video) just under 32 MiB is still too large for Artifacts. | Same as above.                                                                                                           |
| `artifacts_git_receive_pack_request_too_large: this push sent ... the per-push limit is 67,108,864 bytes (64.0 MiB)`      | One push sends more than 64 MiB of Git data.                                                | Push in smaller steps, older commits first. LFS files do not count toward this.                                          |
| `Authentication failed`                                                                                                   | The token has expired (or is unknown). git has removed it from your helper.                 | Get a new token from your operator and run the command again. See "When your token expires".                             |
| `The requested URL returned error: 403`                                                                                   | The token is read-only, for another repo, or expired without its `?expires=` part.          | See "When your token expires".                                                                                           |
| `The requested URL returned error: 503`                                                                                   | Artifacts had a temporary problem.                                                          | Try again.                                                                                                               |

## Limits

- LFS files: up to 5 GiB each. The stock git-lfs client uploads each file in one
  request, and that is R2's single-upload limit.
- Normal Git files: up to 32 MiB each (a little less for already-compressed files), and
  64 MiB of Git data per push. Artifacts enforces these.
- Repo size in Artifacts: 1 GB for repos created on or after 2026-09-29. LFS file
  contents are in R2 and do not count.
- LFS files are separate per repo. A fork made through hoard's fork route gets copies of
  its parent's LFS files. A fork made in the dashboard or with the Artifacts API has none
  until an operator runs `copy-from-parent` (see "Admin routes"); until then its LFS
  downloads fail. hoard never reads a parent's files on behalf of a fork.
- One LFS batch request may name at most 100 files (git-lfs's default
  `lfs.transfer.batchSize`) and be at most 64 KiB. A larger batch gets `422`, a larger
  body `413`. Leave `lfs.transfer.batchSize` at its default.
- No LFS file locking. `git lfs lock` is not supported.
- LFS files nothing references any more (a deleted branch, rewritten history, an upload
  whose push never arrived) are moved to `.trash/` by garbage collection once they are 14
  days old, and removed 30 days later. See "Garbage collection".

## Costs

Prices as read on 2026-11-07. Check the current pricing pages before relying on them.

- Workers Paid: $5 per month.
- Artifacts: 10,000 operations and 1 GB-month per month included, then $0.15 per 1,000
  operations and $0.50 per GB-month. Billing starts 2026-11-12.
- R2: 10 GB-month of storage free per month, then $0.015 per GB-month. Downloads
  (egress) are free.

As a rough example, a team with 50 GB of LFS files that downloads 200 GB a month and
makes 20,000 Git operations pays about $7 per month. Only real Git actions (clone or
fetch, push), repo creation and deletion, and token minting appear as Artifacts
operations in the usage metrics. hoard's access checks on LFS requests do not
(measured 2026-11-07, `docs/FINDINGS.md` section B5). The full comparison with GitHub
LFS and a standalone LFS server is in `docs/FINDINGS.md`, section G1.

## Security notes

- `ADMIN_TOKEN` is one shared secret for all admin routes. It is compared in constant
  time, but anyone who holds it can manage every repo, and calls are not tied to a
  person. To rotate it, run `pnpm exec void secret put ADMIN_TOKEN` and deploy.
- `GC_TOKEN` is a second shared secret, for the garbage collection routes only. It can
  list, report on, move and restore LFS files, but not create or delete repos.
- `ARTIFACTS_API_TOKEN` can manage every Artifacts namespace in the account. Give it
  Artifacts Edit on this account only, and nothing else.

- Logs show credentials only as their scheme and a short SHA-256 fingerprint, never the
  token.
- The access check relies on how Artifacts currently answers Git requests for each kind
  of token. That behavior is observed, not documented. hoard allows a request only on
  an exact `200` from Artifacts and refuses on anything else, so a change can cause
  refusals but not grant access. `scripts/b2-integration.sh` includes a check for this
  behavior; run it after Artifacts changes.

## Repository browser (prototype)

`/browse` is a read-only web view of the Artifacts repos: repo list, branch and tag
picker, file tree, text file viewer, commit log and commit diff. It is built with Svelte 5
and `@cloudflare/artifacts` (the framework-free `/store` entry; no React).

```mermaid
flowchart LR
  B[Browser /browse] -->|"GET /api/artifacts/... (Basic or Bearer ADMIN_TOKEN)"| W[Hoard Worker]
  W -->|checkAdminAuth, read-only authorize map| H[createArtifactsHandler]
  H -->|"Artifacts REST API, ARTIFACTS_API_TOKEN"| A[Cloudflare Artifacts]
```

- **Auth:** the pages and `/api/artifacts` answer 401 with a Basic challenge. Type any user
  name and `ADMIN_TOKEN` as the password; the browser resends it on same-origin requests.
  Scripts can send `Authorization: Bearer <ADMIN_TOKEN>`. The comparison stays in
  `checkAdminAuth`. The Artifacts token never reaches the browser. One shared secret means
  no per-person identity; Cloudflare Access is the better later option.
- **Read-only:** the handler's `authorize` map allows only GET reads. Every write, token,
  fork and import rule is `false` (tested in `test/browse.test.ts`).
- **Try it with no account:** run `pnpm run dev` and open `/browse?mock`. In dev only, this
  swaps in the SDK's sample data (`@cloudflare/artifacts/mock`). Production builds leave it out.
- **Cost:** every view is Artifacts REST reads, which count against the account limit of
  about 1,200 requests per 5 minutes. Measured on a 6,000 commit repo: a list, tree, file or
  log page is 1 to 4 reads; a commit diff is about 6 reads plus 2 per file shown, so the
  viewer shows at most 25 files (a 75 file commit cost 56 reads, 156 with the SDK default).
  The tree is read one folder at a time, and files over 1 MB, binary files and large diffs
  show a notice instead of content.
- The SDK is 0.1.0 and its API is unstable; the version is a caret range.

## Development

```
pnpm run check  # format, lint, type check and unit tests
pnpm test       # unit tests (no network)
pnpm run dev    # local Worker on vp dev
```

GitHub Actions runs `pnpm install --frozen-lockfile`, `pnpm run check` and
`pnpm run build` on every pull request and push to `main`
(`.github/workflows/ci.yml`, Node 26, no secrets).

Manual end-to-end scripts in `scripts/` use real `git` and `git-lfs` and are never run
in CI. The main one is the integration test, which creates and deletes its own repo:

```
PROXY=https://hoard.kiff.website bash scripts/b2-integration.sh
```

Project documents are in `docs/`: `SPEC.md` (design), `roadmap/` (milestones for v1 and
v2), `FINDINGS.md` (research and test evidence), `DECISIONS.md`, `TODO.md`, `ISSUES.md`,
`REFERENCES.md` and `STACK_NOTES.md`. `TECH_STACK.md` comes from the shared stack
template. Coding agents start with `AGENTS.md`.

## License

GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`). See
[LICENSE.md](LICENSE.md).

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities privately, as described
in [SECURITY.md](SECURITY.md).

## AI

- Specification written by Humans.
- Code, Code Review, Spec Review, Documentation, Research written by AI, reviewed and edited by Humans.
- Claude Opus 5.5
