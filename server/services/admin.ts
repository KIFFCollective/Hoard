// Operator repo management under /admin/ (roadmap v2, B7). An operator creates, re-tokens
// and deletes repos through hoard instead of running scripts/create-repo.sh locally (the
// script stays as a fallback, and is how the template repo itself is made).
//
// Every handler checks ADMIN_TOKEN first (admin-auth.ts), validates its input, then talks
// to the Artifacts REST API (artifacts-api.ts) and, for deletion, to R2.
//
// Minted tokens appear only in the response body of the call that minted them. They are
// never logged.

import { checkAdminAuth } from "./admin-auth.ts";
import {
  ArtifactsApiError,
  createRepo,
  deleteRepo,
  forkRepo,
  getRepo,
  listRepos,
  listTokens,
  MAX_REPO_PAGE_SIZE,
  MAX_TOKEN_TTL,
  MIN_TOKEN_TTL,
  mintToken,
  namespaceExists,
  revokeToken,
  type ArtifactsApiSettings,
  type MintedToken,
  type RepoSummary,
} from "./artifacts-api.ts";
import type { Scope } from "./artifacts-access.ts";
import { trashKey } from "./gc-policy.ts";
import {
  copyObject,
  deleteObject,
  listObjectKeys,
  repoPrefix,
  SourceMissingError,
  type R2Settings,
} from "./presign.ts";
import { isValidNamespace, isValidOid, isValidRepoName, isValidTokenId } from "../names.ts";

export interface AdminSettings {
  adminToken: string;
  api: ArtifactsApiSettings;
  r2: R2Settings;
}

// A namespace may have one template repo with this name, holding the seeded
// .gitattributes. New repos are forks of it when it exists; otherwise they start blank
// (DECISIONS 2026-12-06, optional template). The operator creates it with
// scripts/create-repo.sh (README, "Admin routes"). The name is reserved: the admin routes
// refuse to create or delete a repo called this.
export const TEMPLATE_REPO = "template";

// Lifetime of a minted token when the request does not say: 30 days, the same default as
// scripts/create-repo.sh.
export const DEFAULT_TOKEN_TTL = 30 * 24 * 60 * 60;

// Repos per page of GET /admin/repos when the request does not say. The MCP plan uses the
// same page size for agents (docs/roadmap/mcp.md, section 4).
export const DEFAULT_REPO_PAGE_SIZE = 100;

// How many R2 objects one DELETE call moves to the trash at most. A Worker on the Paid plan
// may make 10,000 subrequests per request (Workers limits page), and each object is one
// copy and one DELETE, so this stays well under that. A repo with more objects needs the DELETE call repeated,
// which is safe: deleting an already deleted repo succeeds (FINDINGS B7).
export const MAX_OBJECT_DELETES_PER_CALL = 2000;

// How many R2 objects one fork or copy-from-parent call copies at most. Lower than the
// delete cap because a copy takes longer than a delete (R2 copies the bytes: 3.4 s for
// 100 MiB, FINDINGS B8) and the copies run one after another, so a call must end in
// minutes, not hours. A repo with more objects needs copy-from-parent repeated with the
// `start_after` cursor from the previous answer.
export const MAX_OBJECT_COPIES_PER_CALL = 1000;

// --- responses -------------------------------------------------------------------------

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body, null, 2) + "\n", {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function errorResponse(status: number, message: string): Response {
  return json(status, { error: message });
}

// Maps an Artifacts REST error to the answer hoard gives the operator. Artifacts' own
// message is passed on for 400, 404 and 409 (it names the problem, such as "repo already
// exists"). 401 or 403 from Artifacts means hoard's own API token is wrong, which is a
// server problem, not the caller's.
function artifactsErrorResponse(error: ArtifactsApiError): Response {
  if (error.status === 400 || error.status === 404 || error.status === 409) {
    return errorResponse(error.status, `Artifacts: ${error.message}`);
  }
  if (error.status === 401 || error.status === 403) {
    return errorResponse(502, "Artifacts refused hoard's API token (check ARTIFACTS_API_TOKEN)");
  }
  return errorResponse(502, `Artifacts answered ${error.status}: ${error.message}`);
}

// A refusal or partial failure with a message written for the caller: the operator on
// the admin routes, or an agent on the MCP route (mcp.ts passes the message on as a tool
// error). `status` is the HTTP status the admin routes answer with. Messages never hold a
// secret.
export class AdminRequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Runs one admin action: checks ADMIN_TOKEN, runs the action, turns errors into JSON
// answers, and logs one line without any secrets.
async function runAdminAction(
  request: Request,
  settings: AdminSettings,
  label: string,
  action: () => Promise<Response>,
): Promise<Response> {
  const auth = await checkAdminAuth(request.headers.get("authorization"), settings.adminToken);
  let response: Response;
  if (auth === "misconfigured") {
    response = errorResponse(503, "admin routes are disabled: ADMIN_TOKEN is missing or short");
  } else if (auth === "unauthenticated") {
    response = errorResponse(401, "admin token required");
    response.headers.set("www-authenticate", 'Bearer realm="hoard admin"');
  } else {
    try {
      response = await action();
    } catch (error) {
      if (error instanceof AdminRequestError) {
        response = errorResponse(error.status, error.message);
      } else if (error instanceof ArtifactsApiError) {
        response = artifactsErrorResponse(error);
      } else {
        // R2 or network failure. The message names the failing step, never a credential.
        console.error(`admin ${label}: ${error instanceof Error ? error.message : "error"}`);
        response = errorResponse(502, "storage request failed; try again");
      }
    }
  }
  console.log(`admin ${label} -> ${response.status}`);
  return response;
}

// --- input checks ----------------------------------------------------------------------

const NAMESPACE_ERROR =
  "namespace must be 2 to 63 characters: a letter or digit, then letters, digits, . _ -";

// Returns an error message, or null when the namespace and repo name are acceptable.
export function checkRepoNames(namespace: unknown, name: unknown): string | null {
  if (typeof namespace !== "string" || !isValidNamespace(namespace)) {
    return NAMESPACE_ERROR;
  }
  if (typeof name !== "string" || !isValidRepoName(name)) {
    return "name must be 1 to 100 characters: a letter or digit, then letters, digits, . _ -";
  }
  if (name === TEMPLATE_REPO) {
    return `"${TEMPLATE_REPO}" is reserved for the namespace's template repo`;
  }
  return null;
}

// A missing ttl means DEFAULT_TOKEN_TTL. Returns null for anything that is not a whole
// number of seconds in the range Artifacts accepts.
export function parseTtl(value: unknown): number | null {
  if (value === undefined) return DEFAULT_TOKEN_TTL;
  if (typeof value !== "number" || !Number.isSafeInteger(value)) return null;
  if (value < MIN_TOKEN_TTL || value > MAX_TOKEN_TTL) return null;
  return value;
}

export function parseScope(value: unknown): Scope | null {
  return value === "read" || value === "write" ? value : null;
}

// The optional `template` field of POST /admin/repos: true (fork the template), false
// (create a blank repo), or missing ("auto": the template if the namespace has one).
// Returns null for any other value.
export type TemplateChoice = "template" | "blank" | "auto";

export function parseTemplateChoice(value: unknown): TemplateChoice | null {
  if (value === undefined) return "auto";
  if (value === true) return "template";
  if (value === false) return "blank";
  return null;
}

const TTL_ERROR = `ttl must be a whole number of seconds from ${MIN_TOKEN_TTL} to ${MAX_TOKEN_TTL}`;

// Reads a JSON object body, or returns null when the body is not one.
async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

// The part of an answer that describes a freshly minted token. The plaintext is shown
// here once and never again.
function describeMintedToken(minted: MintedToken) {
  return {
    token: minted.plaintext,
    token_id: minted.id,
    scope: minted.scope,
    expires_at: minted.expires_at,
  };
}

// The URL users clone: hoard's own origin, never the Artifacts host.
export function hoardRemote(requestUrl: string, namespace: string, name: string): string {
  return `${new URL(requestUrl).origin}/git/${namespace}/${name}.git`;
}

// --- handlers --------------------------------------------------------------------------

// POST /admin/repos  { namespace, name, ttl?, template? }
// Creates a repo, mints a write token for it, and returns the hoard remote URL, the token,
// and `created_from` ("template" or "blank"). With `template: true` the repo is a fork of
// the namespace's template repo; with `template: false` it is blank. Without the field,
// hoard forks the template when it exists and creates a blank repo otherwise.
//
// The namespace must exist already. Artifacts would create a missing one on the fly
// (FINDINGS, "Optional template"), so a typo in `namespace` would quietly make a new
// namespace; hoard checks first and answers 404 instead (DECISIONS 2026-12-06). This costs
// one extra REST call per create, and at worst one Artifacts operation (artifacts-api.ts).
export function handleCreateRepo(request: Request, settings: AdminSettings): Promise<Response> {
  return runAdminAction(request, settings, "create repo", async () => {
    const body = await readJsonObject(request);
    if (body === null) return errorResponse(400, "body must be a JSON object");
    const { namespace, name } = body;
    const nameError = checkRepoNames(namespace, name);
    if (nameError !== null) return errorResponse(400, nameError);
    const ttl = parseTtl(body.ttl);
    if (ttl === null) return errorResponse(400, TTL_ERROR);
    const choice = parseTemplateChoice(body.template);
    if (choice === null) return errorResponse(400, "template must be true or false");
    const created = await createRepoWithToken(
      settings.api,
      request.url,
      namespace as string,
      name as string,
      ttl,
      choice,
    );
    return json(201, created);
  });
}

// The work of POST /admin/repos after its input checks, shared with the agents'
// create_repo tool. Throws AdminRequestError for a missing namespace or template, and
// when the repo was made but its token was not.
export async function createRepoWithToken(
  api: ArtifactsApiSettings,
  requestUrl: string,
  ns: string,
  repo: string,
  ttl: number,
  choice: TemplateChoice,
) {
  if (!(await namespaceExists(api, ns))) {
    throw new AdminRequestError(
      404,
      `namespace ${ns} does not exist; an operator creates it with the Artifacts REST API ` +
        `(README, "Create a namespace"), then retries`,
    );
  }

  const createdFrom = await createFromTemplateOrBlank(api, ns, repo, choice);
  if (createdFrom === "template missing") {
    throw new AdminRequestError(
      404,
      `template repo ${ns}/${TEMPLATE_REPO} not found; create it first, ` +
        `or send "template": false for a blank repo (README, "Admin routes")`,
    );
  }

  let minted: MintedToken;
  try {
    minted = await mintToken(api, ns, repo, "write", ttl);
  } catch {
    // The repo exists now, so tell the caller how to finish rather than failing
    // silently. Simple over clever: no automatic retry or rollback.
    throw new AdminRequestError(
      502,
      `repo ${ns}/${repo} was created, but minting its token failed; ` +
        `mint one with POST /admin/repos/${ns}/${repo}/tokens`,
    );
  }

  return {
    namespace: ns,
    name: repo,
    remote: hoardRemote(requestUrl, ns, repo),
    created_from: createdFrom,
    ...describeMintedToken(minted),
  };
}

// Creates the repo as the choice says and reports how it was made, or "template missing"
// when the template was asked for explicitly and does not exist.
//
// For "auto" hoard tries the fork first and falls back to a blank repo on Artifacts' 404
// ("Repository not found", FINDINGS B7), instead of looking the template up first: one
// call fewer in the usual case, and no gap between the lookup and the fork in which the
// template could disappear.
async function createFromTemplateOrBlank(
  api: ArtifactsApiSettings,
  namespace: string,
  name: string,
  choice: TemplateChoice,
): Promise<"template" | "blank" | "template missing"> {
  if (choice === "blank") {
    await createRepo(api, namespace, name);
    return "blank";
  }
  try {
    await forkRepo(api, namespace, TEMPLATE_REPO, name);
    return "template";
  } catch (error) {
    if (!(error instanceof ArtifactsApiError && error.status === 404)) throw error;
  }
  if (choice === "template") return "template missing";
  await createRepo(api, namespace, name);
  return "blank";
}

// GET /admin/repos?namespace=<ns>&limit=<n>&cursor=<c>
// One page of the namespace's repos, newest first, with each repo's hoard remote. `limit`
// is 1 to 200 (default 100). When `next_cursor` is not null, call again with it as
// `cursor` for the next page.
//
// Artifacts answers an empty list for a namespace that does not exist (FINDINGS M1), so a
// typo would look like an empty namespace. When the first page is empty, hoard checks the
// namespace and answers 404 instead, the same answer as POST /admin/repos.
export function handleListRepos(request: Request, settings: AdminSettings): Promise<Response> {
  return runAdminAction(request, settings, "list repos", async () => {
    const query = new URL(request.url).searchParams;
    const namespace = query.get("namespace");
    if (namespace === null || !isValidNamespace(namespace)) {
      return errorResponse(400, NAMESPACE_ERROR);
    }
    const limit = parseRepoPageSize(query.get("limit"));
    if (limit === null) {
      return errorResponse(400, `limit must be a whole number from 1 to ${MAX_REPO_PAGE_SIZE}`);
    }
    const cursor = parseRepoCursor(query.get("cursor"));
    if (cursor === undefined) return errorResponse(400, "cursor must be a next_cursor value");

    const page = await listRepoPage(settings.api, request.url, namespace, limit, cursor);
    if (page === null) return errorResponse(404, `namespace ${namespace} does not exist`);
    return json(200, page);
  });
}

// One page of a namespace's repos as hoard describes them, or null when the namespace
// does not exist. Shared by GET /admin/repos and the agents' list_repos tool. Inputs must
// be validated already.
export async function listRepoPage(
  api: ArtifactsApiSettings,
  requestUrl: string,
  namespace: string,
  limit: number,
  cursor: string | null,
) {
  const page = await listRepos(api, namespace, limit, cursor);
  if (cursor === null && page.repos.length === 0 && !(await namespaceExists(api, namespace))) {
    return null;
  }
  return {
    namespace,
    repos: page.repos.map((repo) => describeRepo(requestUrl, namespace, repo)),
    next_cursor: page.cursor,
  };
}

// One repo in a list answer. `parent` is the repo it was forked from, or null; a repo
// created from the template names the template.
function describeRepo(requestUrl: string, namespace: string, repo: RepoSummary) {
  return {
    name: repo.name,
    remote: hoardRemote(requestUrl, namespace, repo.name),
    parent: parseParentSource(repo.source, namespace),
    created_at: repo.created_at,
    updated_at: repo.updated_at,
    last_push_at: repo.last_push_at,
    read_only: repo.read_only,
  };
}

// A missing limit means DEFAULT_REPO_PAGE_SIZE. Returns null for anything else that is
// not a whole number from 1 to MAX_REPO_PAGE_SIZE.
export function parseRepoPageSize(value: string | null): number | null {
  if (value === null) return DEFAULT_REPO_PAGE_SIZE;
  if (!/^[0-9]{1,3}$/.test(value)) return null;
  const limit = Number(value);
  return limit >= 1 && limit <= MAX_REPO_PAGE_SIZE ? limit : null;
}

// Artifacts cursors are opaque base64url text (about 90 characters in the M1 probe).
// hoard only checks the alphabet and a generous length, so a cursor cannot change the
// path or query it is put into. Returns null for no cursor and undefined for a bad one.
export function parseRepoCursor(value: string | null): string | null | undefined {
  if (value === null || value === "") return null;
  return /^[A-Za-z0-9_=-]{1,1024}$/.test(value) ? value : undefined;
}

// POST /admin/repos/:namespace/:name/tokens  { scope, ttl? }
// Mints another token for an existing repo: for rotation, or a read-only user.
export function handleMintToken(
  request: Request,
  settings: AdminSettings,
  namespace: string,
  name: string,
): Promise<Response> {
  return runAdminAction(request, settings, "mint token", async () => {
    const nameError = checkRepoNames(namespace, name);
    if (nameError !== null) return errorResponse(400, nameError);
    const body = await readJsonObject(request);
    if (body === null) return errorResponse(400, "body must be a JSON object");
    const scope = parseScope(body.scope);
    if (scope === null) return errorResponse(400, 'scope must be "read" or "write"');
    const ttl = parseTtl(body.ttl);
    if (ttl === null) return errorResponse(400, TTL_ERROR);

    return json(201, await mintRepoToken(settings.api, request.url, namespace, name, scope, ttl));
  });
}

// Mints a token and describes it with the repo's hoard remote. Shared with mint_token.
export async function mintRepoToken(
  api: ArtifactsApiSettings,
  requestUrl: string,
  namespace: string,
  name: string,
  scope: Scope,
  ttl: number,
) {
  const minted = await mintToken(api, namespace, name, scope, ttl);
  return {
    namespace,
    name,
    remote: hoardRemote(requestUrl, namespace, name),
    ...describeMintedToken(minted),
  };
}

// GET /admin/repos/:namespace/:name/tokens
// Lists the repo's tokens in every state, without their values (Artifacts never returns
// a token's value after minting). Used to find the id to revoke.
export function handleListTokens(
  request: Request,
  settings: AdminSettings,
  namespace: string,
  name: string,
): Promise<Response> {
  return runAdminAction(request, settings, "list tokens", async () => {
    const nameError = checkRepoNames(namespace, name);
    if (nameError !== null) return errorResponse(400, nameError);
    const tokens = await listTokens(settings.api, namespace, name);
    return json(200, { namespace, name, tokens });
  });
}

// DELETE /admin/repos/:namespace/:name/tokens/:id
// Revokes one token. Artifacts revokes by id across the whole namespace, so hoard first
// checks that the id belongs to this repo; otherwise a typo in the URL could revoke a
// token of a different repo.
export function handleRevokeToken(
  request: Request,
  settings: AdminSettings,
  namespace: string,
  name: string,
  tokenId: string,
): Promise<Response> {
  return runAdminAction(request, settings, "revoke token", async () => {
    const nameError = checkRepoNames(namespace, name);
    if (nameError !== null) return errorResponse(400, nameError);
    if (!isValidTokenId(tokenId)) return errorResponse(400, "token id is not valid");
    return json(200, await revokeRepoToken(settings.api, namespace, name, tokenId));
  });
}

// Revokes a token after checking it belongs to this repo. Shared with revoke_token.
// Inputs must be validated already.
export async function revokeRepoToken(
  api: ArtifactsApiSettings,
  namespace: string,
  name: string,
  tokenId: string,
) {
  const tokens = await listTokens(api, namespace, name);
  if (!tokens.some((token) => token.id === tokenId)) {
    throw new AdminRequestError(404, `no token ${tokenId} on ${namespace}/${name}`);
  }
  await revokeToken(api, namespace, tokenId);
  return { namespace, name, token_id: tokenId, revoked: true };
}

// DELETE /admin/repos/:namespace/:name
// Deletes the Artifacts repo, then moves every LFS object under its R2 prefix to
// `.trash/<namespace>/<repo>/`, where an R2 lifecycle rule removes it after 30 days
// (FINDINGS R8). An accidental delete is recoverable on the LFS side for that long (the
// Git side is gone either way); POST /gc/repos/<namespace>/<repo>/restore copies objects back.
//
// Order: the repo goes first. If the R2 step then fails or hits the per-call cap, the
// leftover objects are unreachable but harmless, and repeating the call finishes the job
// (Artifacts accepts deleting a deleted repo). The other order could leave a working repo
// whose LFS files are gone.
//
// Forks: a fork holds its own copies of its parent's objects (B8), and hoard never looks
// objects up in a parent, so deleting a parent never breaks a fork's LFS files.
export function handleDeleteRepo(
  request: Request,
  settings: AdminSettings,
  namespace: string,
  name: string,
): Promise<Response> {
  return runAdminAction(request, settings, "delete repo", async () => {
    const nameError = checkRepoNames(namespace, name);
    if (nameError !== null) return errorResponse(400, nameError);

    try {
      await deleteRepo(settings.api, namespace, name);
    } catch (error) {
      // Already gone: carry on and clean up R2, so a repeated call can finish a delete.
      if (!(error instanceof ArtifactsApiError && error.status === 404)) throw error;
    }

    const result = await trashRepoObjects(settings.r2, namespace, name);
    return json(200, { namespace, name, repo_deleted: true, ...result });
  });
}

export interface ObjectTrashResult {
  objects_trashed: number;
  // Keys under the prefix that are not "<prefix><oid>". hoard never writes such keys, so
  // they are left alone and reported instead of guessed about.
  objects_skipped: number;
  // True when the per-call cap was reached; call DELETE again to continue.
  more_objects_remaining: boolean;
}

// Moves up to MAX_OBJECT_DELETES_PER_CALL LFS objects under a repo's prefix to `.trash/`:
// copy first, then delete, so a failed copy leaves the original in place. Every object is
// moved whatever its age; the grace period only protects live repos (gc.ts).
export async function trashRepoObjects(
  r2: R2Settings,
  namespace: string,
  name: string,
  maxMoves: number = MAX_OBJECT_DELETES_PER_CALL,
): Promise<ObjectTrashResult> {
  const prefix = repoPrefix(namespace, name);
  let trashed = 0;
  let skipped = 0;
  let continuationToken: string | null = null;

  do {
    const page = await listObjectKeys(r2, prefix, continuationToken);
    for (const key of page.keys) {
      const oid = key.slice(prefix.length);
      if (!key.startsWith(prefix) || !isValidOid(oid)) {
        skipped++;
        continue;
      }
      if (trashed >= maxMoves) {
        return { objects_trashed: trashed, objects_skipped: skipped, more_objects_remaining: true };
      }
      await copyObject(r2, key, trashKey(namespace, name, oid));
      await deleteObject(r2, key);
      trashed++;
    }
    continuationToken = page.nextContinuationToken;
  } while (continuationToken !== null);

  return { objects_trashed: trashed, objects_skipped: skipped, more_objects_remaining: false };
}

// --- forks (B8) ------------------------------------------------------------------------
//
// A fork gets its own copy of every LFS object of its parent, under its own R2 prefix.
// The alternative, looking a missing object up in the parent at download time, was turned
// down (DECISIONS 2026-11-21): the fork would break or silently change parent when the
// parent is deleted or its name reused, and repo deletion would have to find every fork.
//
// Flagged tradeoff: copying is simple and leaves the fork independent, but storage is
// paid twice for every shared object, and each copy is one R2 Class A operation.

// Reads the parent repo name from a fork's `source` ("artifacts:<namespace>/<repo>",
// FINDINGS R7). Returns null when the repo is not a fork, the parent is in another
// namespace (Artifacts does not allow that), or the name is not one hoard accepts.
export function parseParentSource(source: string | null, namespace: string): string | null {
  if (source === null) return null;
  const match = /^artifacts:([^/]+)\/([^/]+)$/.exec(source);
  if (!match || match[1] !== namespace) return null;
  const parent = match[2] ?? "";
  return isValidRepoName(parent) ? parent : null;
}

// Reads the optional `start_after` cursor: an oid from a previous answer's
// `next_start_after`. Returns undefined when it is present but not an oid.
export function parseStartAfter(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "string" && isValidOid(value) ? value : undefined;
}

export interface ObjectCopyResult {
  objects_copied: number;
  // Objects listed under the parent that were gone by the time they were copied, most
  // likely moved to the trash by a sweep in between. They were unreferenced in the parent,
  // so the fork does not need them; they are counted, not treated as a failure.
  objects_missing: number;
  // Keys under the parent's prefix that are not "<prefix><oid>"; never copied.
  objects_skipped: number;
  // True when the per-call cap was reached; call copy-from-parent again with
  // `start_after` set to `next_start_after` to continue.
  more_objects_remaining: boolean;
  next_start_after: string | null;
}

// Copies up to `maxCopies` LFS objects from one repo's prefix to another's, in key order,
// starting after the oid `startAfter` (or from the start when it is null). Copying an
// object the destination already has is harmless (same oid, same bytes), so repeating a
// call is safe, if wasteful.
export async function copyRepoObjects(
  r2: R2Settings,
  namespace: string,
  fromRepo: string,
  toRepo: string,
  startAfter: string | null,
  maxCopies: number = MAX_OBJECT_COPIES_PER_CALL,
): Promise<ObjectCopyResult> {
  const fromPrefix = repoPrefix(namespace, fromRepo);
  const toPrefix = repoPrefix(namespace, toRepo);
  const startAfterKey = startAfter === null ? null : fromPrefix + startAfter;
  let copied = 0;
  let missing = 0;
  let skipped = 0;
  let lastOid: string | null = null;
  let continuationToken: string | null = null;

  do {
    const page = await listObjectKeys(r2, fromPrefix, continuationToken, startAfterKey);
    for (const key of page.keys) {
      const oid = key.slice(fromPrefix.length);
      if (!key.startsWith(fromPrefix) || !isValidOid(oid)) {
        skipped++;
        continue;
      }
      if (copied >= maxCopies) {
        return {
          objects_copied: copied,
          objects_missing: missing,
          objects_skipped: skipped,
          more_objects_remaining: true,
          next_start_after: lastOid,
        };
      }
      try {
        await copyObject(r2, key, toPrefix + oid);
        copied++;
      } catch (error) {
        if (!(error instanceof SourceMissingError)) throw error;
        missing++;
      }
      lastOid = oid;
    }
    continuationToken = page.nextContinuationToken;
  } while (continuationToken !== null);

  return {
    objects_copied: copied,
    objects_missing: missing,
    objects_skipped: skipped,
    more_objects_remaining: false,
    next_start_after: null,
  };
}

// POST /admin/repos/:namespace/:name/fork  { name, ttl? }
// Forks repo `:name` into a new repo `name` in the same namespace, copies the parent's
// LFS objects to the fork, mints a write token, and returns the fork's remote and token.
//
// Order: fork, copy, then mint, so the token is only handed out once the copy has gone
// as far as this call goes. If the copy fails, the fork exists without (all) its objects
// and hoard says how to finish; no automatic retry or rollback, like repo creation.
export function handleForkRepo(
  request: Request,
  settings: AdminSettings,
  namespace: string,
  parent: string,
): Promise<Response> {
  return runAdminAction(request, settings, "fork repo", async () => {
    const parentError = checkRepoNames(namespace, parent);
    if (parentError !== null) return errorResponse(400, parentError);
    const body = await readJsonObject(request);
    if (body === null) return errorResponse(400, "body must be a JSON object");
    const nameError = checkRepoNames(namespace, body.name);
    if (nameError !== null) return errorResponse(400, nameError);
    const ttl = parseTtl(body.ttl);
    if (ttl === null) return errorResponse(400, TTL_ERROR);
    const fork = body.name as string;
    return json(201, await forkRepoWithToken(settings, request.url, namespace, parent, fork, ttl));
  });
}

// The work of the fork route after its input checks, shared with fork_repo. Throws
// AdminRequestError when the fork exists but its objects or token did not follow.
export async function forkRepoWithToken(
  settings: { api: ArtifactsApiSettings; r2: R2Settings },
  requestUrl: string,
  namespace: string,
  parent: string,
  fork: string,
  ttl: number,
) {
  await forkRepo(settings.api, namespace, parent, fork);

  let copy: ObjectCopyResult;
  try {
    copy = await copyRepoObjects(settings.r2, namespace, parent, fork, null);
  } catch (error) {
    console.error(`admin fork repo: ${error instanceof Error ? error.message : "error"}`);
    throw new AdminRequestError(
      502,
      `repo ${namespace}/${fork} was forked, but copying its LFS objects failed; ` +
        `run POST /admin/repos/${namespace}/${fork}/copy-from-parent, ` +
        `then mint a token with POST /admin/repos/${namespace}/${fork}/tokens`,
    );
  }

  let minted: MintedToken;
  try {
    minted = await mintToken(settings.api, namespace, fork, "write", ttl);
  } catch {
    throw new AdminRequestError(
      502,
      `repo ${namespace}/${fork} was forked and its objects copied, but minting its token ` +
        `failed; mint one with POST /admin/repos/${namespace}/${fork}/tokens`,
    );
  }

  return {
    namespace,
    name: fork,
    parent,
    remote: hoardRemote(requestUrl, namespace, fork),
    ...describeMintedToken(minted),
    ...copy,
  };
}

// POST /admin/repos/:namespace/:name/copy-from-parent  { start_after? }
// Copies the LFS objects of a fork's parent (read from the fork's `source`) into the
// fork. Used for forks made outside hoard (dashboard, REST API), and to continue a fork
// or an earlier call that stopped at the per-call cap. The body may be empty.
//
// The parent is whatever repo has that name now. If the original parent was deleted and
// a new repo took its name, this copies the new repo's objects; the answer names the
// parent so the operator can check.
export function handleCopyFromParent(
  request: Request,
  settings: AdminSettings,
  namespace: string,
  name: string,
): Promise<Response> {
  return runAdminAction(request, settings, "copy from parent", async () => {
    const nameError = checkRepoNames(namespace, name);
    if (nameError !== null) return errorResponse(400, nameError);
    const body = await readOptionalJsonObject(request);
    if (body === null) return errorResponse(400, "body must be empty or a JSON object");
    const startAfter = parseStartAfter(body.start_after);
    if (startAfter === undefined) {
      return errorResponse(400, "start_after must be an oid (64 lowercase hex characters)");
    }

    return json(200, await copyFromParent(settings, namespace, name, startAfter));
  });
}

// Copies a fork's parent's objects into it, from `startAfter`. Shared with
// copy_from_parent. Throws AdminRequestError when the repo is not a fork to copy into.
export async function copyFromParent(
  settings: { api: ArtifactsApiSettings; r2: R2Settings },
  namespace: string,
  name: string,
  startAfter: string | null,
) {
  const repo = await getRepo(settings.api, namespace, name);
  const parent = parseParentSource(repo.source, namespace);
  if (parent === null) {
    throw new AdminRequestError(
      409,
      `${namespace}/${name} is not a fork of a repo in ${namespace}`,
    );
  }
  // A repo made by POST /admin/repos from the template is a fork of it, so its source
  // names the template (FINDINGS B8). That is how a repo is created, not a fork to copy
  // into. A blank repo has no source and got the 409 above.
  if (parent === TEMPLATE_REPO) {
    throw new AdminRequestError(
      409,
      `${namespace}/${name} was created from the template, not forked from another repo`,
    );
  }

  const copy = await copyRepoObjects(settings.r2, namespace, parent, name, startAfter);
  return { namespace, name, parent, ...copy };
}

// Like readJsonObject, but an empty body counts as an empty object.
async function readOptionalJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text.trim() === "") return {};
  try {
    const body: unknown = JSON.parse(text);
    return typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
