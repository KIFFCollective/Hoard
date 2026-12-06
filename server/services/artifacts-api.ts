// A small client for the Artifacts REST API, used by the admin routes (SPEC D9). It covers
// only what hoard needs: check that a namespace exists, read a repo's parent, create or
// fork a repo, delete a repo, and mint, list and revoke tokens.
// Status codes and response shapes were checked live in B7 (FINDINGS B7,
// scripts/b7-rest-probe.ts).
//
// Never log what these functions return: minted tokens are secrets.

import { checkAccountId } from "../names.ts";
import type { Scope } from "./artifacts-access.ts";

export interface ArtifactsApiSettings {
  accountId: string;
  apiToken: string;
}

export interface MintedToken {
  id: string;
  plaintext: string;
  scope: Scope;
  expires_at: string;
}

export interface TokenInfo {
  id: string;
  scope: Scope;
  state: "active" | "expired" | "revoked";
  created_at: string;
  expires_at: string;
}

// An error answer from Artifacts. `status` is Artifacts' HTTP status; `message` is the
// first error message from the v4 envelope (these never contain secrets).
export class ArtifactsApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Token lifetimes accepted by Artifacts: 60 seconds to 1 year (REST API docs, and B7 probe:
// ttl 30 returned 400 with code 10103).
export const MIN_TOKEN_TTL = 60;
export const MAX_TOKEN_TTL = 31_536_000;

function namespaceUrl(settings: ArtifactsApiSettings, namespace: string): string {
  const accountId = checkAccountId(settings.accountId);
  return `https://api.cloudflare.com/client/v4/accounts/${accountId}/artifacts/namespaces/${namespace}`;
}

// Sends one request and returns the envelope's `result`. Any answer without
// `success: true` becomes an ArtifactsApiError. Callers must have validated the namespace,
// repo name and token id before they become part of the path.
async function callApi<T>(
  settings: ArtifactsApiSettings,
  method: "GET" | "POST" | "DELETE",
  namespace: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const headers = new Headers({ authorization: `Bearer ${settings.apiToken}` });
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers.set("content-type", "application/json");
    init.body = JSON.stringify(body);
  }

  const response = await fetch(namespaceUrl(settings, namespace) + path, init);

  let envelope: { success?: boolean; result?: T; errors?: { message?: string }[] } = {};
  try {
    envelope = await response.json();
  } catch {
    // Not JSON (for example an HTML error page); handled below as a failure.
  }
  if (!response.ok || envelope.success !== true) {
    const message = envelope.errors?.[0]?.message ?? `Artifacts answered ${response.status}`;
    throw new ArtifactsApiError(response.status, message);
  }
  return envelope.result as T;
}

// True when the namespace exists. `GET /namespaces/:namespace` answers 200 with the
// namespace's details, or 404 "Namespace not found" (FINDINGS, "Unknown namespaces").
// Cost: about 0.1 s, and one `namespace_get` usage event per call, also for a 404. The
// pricing page bills "repo operations" and does not say whether this event is one; at
// worst it is one operation ($0.15 per 1,000 past the 10,000 included each month).
export async function namespaceExists(
  settings: ArtifactsApiSettings,
  namespace: string,
): Promise<boolean> {
  try {
    await callApi(settings, "GET", namespace, "");
    return true;
  } catch (error) {
    if (error instanceof ArtifactsApiError && error.status === 404) return false;
    throw error;
  }
}

// The parts of a repo's details hoard reads. `source` names the repo it was forked from as
// "artifacts:<namespace>/<repo>", or is null for a repo that is not a fork (FINDINGS R7).
export interface RepoInfo {
  name: string;
  source: string | null;
}

export async function getRepo(
  settings: ArtifactsApiSettings,
  namespace: string,
  name: string,
): Promise<RepoInfo> {
  const repo = await callApi<{ name?: unknown; source?: unknown }>(
    settings,
    "GET",
    namespace,
    `/repos/${name}`,
  );
  return {
    name: typeof repo.name === "string" ? repo.name : name,
    source: typeof repo.source === "string" ? repo.source : null,
  };
}

// Creates an empty repo with default branch `main`, the same call scripts/create-repo.sh
// makes (FINDINGS B7: 201, or 409 when the name is taken). Like a fork, the response
// carries a 24 hour write token that is ignored and simply expires.
export async function createRepo(
  settings: ArtifactsApiSettings,
  namespace: string,
  name: string,
): Promise<void> {
  await callApi(settings, "POST", namespace, "/repos", { name, default_branch: "main" });
}

// Forks `source` into a new repo `name` in the same namespace (forks cannot cross
// namespaces, FINDINGS R7). The response also carries a 24 hour write token for the new
// repo; it is ignored and never returned, and simply expires (B7: hoard mints its own
// token with the TTL the operator asked for).
export async function forkRepo(
  settings: ArtifactsApiSettings,
  namespace: string,
  source: string,
  name: string,
): Promise<void> {
  await callApi(settings, "POST", namespace, `/repos/${source}/fork`, { name });
}

// Deletes a repo. Artifacts answers 202, also for a repo that was already deleted (B7
// probe), so calling this twice is safe.
export async function deleteRepo(
  settings: ArtifactsApiSettings,
  namespace: string,
  name: string,
): Promise<void> {
  await callApi(settings, "DELETE", namespace, `/repos/${name}`);
}

export async function mintToken(
  settings: ArtifactsApiSettings,
  namespace: string,
  repo: string,
  scope: Scope,
  ttl: number,
): Promise<MintedToken> {
  return callApi<MintedToken>(settings, "POST", namespace, "/tokens", { repo, scope, ttl });
}

// Every token of a repo in every state (active, expired, revoked). Artifacts pages the
// list at most 100 per page.
export async function listTokens(
  settings: ArtifactsApiSettings,
  namespace: string,
  repo: string,
): Promise<TokenInfo[]> {
  const tokens: TokenInfo[] = [];
  for (let page = 1; ; page++) {
    const batch = await callApi<TokenInfo[]>(
      settings,
      "GET",
      namespace,
      `/repos/${repo}/tokens?state=all&per_page=100&page=${page}`,
    );
    tokens.push(...batch);
    if (batch.length < 100) return tokens;
  }
}

// Revokes a token by id. The Artifacts route is per namespace, not per repo, so callers
// must check first that the id belongs to the repo they mean (see admin.ts).
export async function revokeToken(
  settings: ArtifactsApiSettings,
  namespace: string,
  tokenId: string,
): Promise<void> {
  await callApi(settings, "DELETE", namespace, `/tokens/${tokenId}`);
}
