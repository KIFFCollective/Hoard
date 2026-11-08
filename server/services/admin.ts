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
  deleteRepo,
  forkRepo,
  listTokens,
  MAX_TOKEN_TTL,
  MIN_TOKEN_TTL,
  mintToken,
  revokeToken,
  type ArtifactsApiSettings,
  type MintedToken,
} from "./artifacts-api.ts";
import type { Scope } from "./artifacts-access.ts";
import { deleteObject, listObjectKeys, repoPrefix, type R2Settings } from "./presign.ts";
import { isValidNamespace, isValidOid, isValidRepoName, isValidTokenId } from "../names.ts";

export interface AdminSettings {
  adminToken: string;
  api: ArtifactsApiSettings;
  r2: R2Settings;
}

// Every namespace has one template repo with this name, holding the seeded
// .gitattributes. New repos are forks of it. The operator creates it once per namespace
// with scripts/create-repo.sh (README, "Admin routes"). The name is reserved: the admin
// routes refuse to create or delete a repo called this.
export const TEMPLATE_REPO = "template";

// Lifetime of a minted token when the request does not say: 30 days, the same default as
// scripts/create-repo.sh.
export const DEFAULT_TOKEN_TTL = 30 * 24 * 60 * 60;

// How many R2 objects one DELETE call removes at most. A Worker on the Paid plan may make
// 10,000 subrequests per request (Workers limits page), and each object is one DELETE, so
// this stays well under that. A repo with more objects needs the DELETE call repeated,
// which is safe: deleting an already deleted repo succeeds (FINDINGS B7).
export const MAX_OBJECT_DELETES_PER_CALL = 5000;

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
      if (error instanceof ArtifactsApiError) {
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

// Returns an error message, or null when the namespace and repo name are acceptable.
export function checkRepoNames(namespace: unknown, name: unknown): string | null {
  if (typeof namespace !== "string" || !isValidNamespace(namespace)) {
    return "namespace must be 2 to 63 characters: a letter or digit, then letters, digits, . _ -";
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

// POST /admin/repos  { namespace, name, ttl? }
// Forks the namespace's template repo into a new repo, mints a write token for it, and
// returns the hoard remote URL and the token.
export function handleCreateRepo(request: Request, settings: AdminSettings): Promise<Response> {
  return runAdminAction(request, settings, "create repo", async () => {
    const body = await readJsonObject(request);
    if (body === null) return errorResponse(400, "body must be a JSON object");
    const { namespace, name } = body;
    const nameError = checkRepoNames(namespace, name);
    if (nameError !== null) return errorResponse(400, nameError);
    const ttl = parseTtl(body.ttl);
    if (ttl === null) return errorResponse(400, TTL_ERROR);
    const ns = namespace as string;
    const repo = name as string;

    try {
      await forkRepo(settings.api, ns, TEMPLATE_REPO, repo);
    } catch (error) {
      // Artifacts' 404 here means the template (or the namespace) is missing, which the
      // operator fixes by creating it, so say that instead of "Repository not found".
      if (error instanceof ArtifactsApiError && error.status === 404) {
        return errorResponse(
          404,
          `template repo ${ns}/${TEMPLATE_REPO} not found; create it first (README, "Admin routes")`,
        );
      }
      throw error;
    }

    let minted: MintedToken;
    try {
      minted = await mintToken(settings.api, ns, repo, "write", ttl);
    } catch {
      // The repo exists now, so tell the operator how to finish rather than failing
      // silently. Simple over clever: no automatic retry or rollback.
      return errorResponse(
        502,
        `repo ${ns}/${repo} was created, but minting its token failed; ` +
          `mint one with POST /admin/repos/${ns}/${repo}/tokens`,
      );
    }

    return json(201, {
      namespace: ns,
      name: repo,
      remote: hoardRemote(request.url, ns, repo),
      ...describeMintedToken(minted),
    });
  });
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

    const minted = await mintToken(settings.api, namespace, name, scope, ttl);
    return json(201, {
      namespace,
      name,
      remote: hoardRemote(request.url, namespace, name),
      ...describeMintedToken(minted),
    });
  });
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

    const tokens = await listTokens(settings.api, namespace, name);
    if (!tokens.some((token) => token.id === tokenId)) {
      return errorResponse(404, `no token ${tokenId} on ${namespace}/${name}`);
    }
    await revokeToken(settings.api, namespace, tokenId);
    return json(200, { namespace, name, token_id: tokenId, revoked: true });
  });
}

// DELETE /admin/repos/:namespace/:name
// Deletes the Artifacts repo, then every LFS object under its R2 prefix.
//
// Order: the repo goes first. If the R2 step then fails or hits the per-call cap, the
// leftover objects are unreachable but harmless, and repeating the call finishes the job
// (Artifacts accepts deleting a deleted repo). The other order could leave a working repo
// whose LFS files are gone.
//
// Forks: no hoard repo looks up objects in a parent yet. If B8 adds parent lookup, this
// handler must refuse while forks depend on the repo, or document the order (roadmap B7).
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

    const result = await deleteRepoObjects(settings.r2, namespace, name);
    return json(200, { namespace, name, repo_deleted: true, ...result });
  });
}

export interface ObjectDeletionResult {
  objects_deleted: number;
  // Keys under the prefix that are not "<prefix><oid>". hoard never writes such keys, so
  // they are left alone and reported instead of guessed about.
  objects_skipped: number;
  // True when the per-call cap was reached; call DELETE again to continue.
  more_objects_remaining: boolean;
}

// Deletes up to MAX_OBJECT_DELETES_PER_CALL LFS objects under a repo's prefix.
export async function deleteRepoObjects(
  r2: R2Settings,
  namespace: string,
  name: string,
  maxDeletes: number = MAX_OBJECT_DELETES_PER_CALL,
): Promise<ObjectDeletionResult> {
  const prefix = repoPrefix(namespace, name);
  let deleted = 0;
  let skipped = 0;
  let continuationToken: string | null = null;

  do {
    const page = await listObjectKeys(r2, prefix, continuationToken);
    for (const key of page.keys) {
      if (!isValidOid(key.slice(prefix.length)) || !key.startsWith(prefix)) {
        skipped++;
        continue;
      }
      if (deleted >= maxDeletes) {
        return { objects_deleted: deleted, objects_skipped: skipped, more_objects_remaining: true };
      }
      await deleteObject(r2, key);
      deleted++;
    }
    continuationToken = page.nextContinuationToken;
  } while (continuationToken !== null);

  return { objects_deleted: deleted, objects_skipped: skipped, more_objects_remaining: false };
}
