// A small client for the Artifacts REST API, used by the admin routes (SPEC D9). It covers
// only what hoard needs: check that a namespace exists, list repos, read a repo's parent,
// create or fork a repo, delete a repo, and mint, list and revoke tokens.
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

// The parts of the v4 envelope hoard reads. `result_info` is only on list answers.
interface Envelope<T> {
  result: T;
  resultInfo: { cursor?: unknown } | undefined;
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
  return (await callApiEnvelope<T>(settings, method, namespace, path, body)).result;
}

// Like callApi, but also returns `result_info`, which list routes use for paging.
async function callApiEnvelope<T>(
  settings: ArtifactsApiSettings,
  method: "GET" | "POST" | "DELETE",
  namespace: string,
  path: string,
  body?: unknown,
): Promise<Envelope<T>> {
  const headers = new Headers({ authorization: `Bearer ${settings.apiToken}` });
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers.set("content-type", "application/json");
    init.body = JSON.stringify(body);
  }

  const response = await fetch(namespaceUrl(settings, namespace) + path, init);

  let envelope: {
    success?: boolean;
    result?: T;
    result_info?: { cursor?: unknown };
    errors?: { message?: string }[];
  } = {};
  try {
    envelope = await response.json();
  } catch {
    // Not JSON (for example an HTML error page); handled below as a failure.
  }
  if (!response.ok || envelope.success !== true) {
    const message = envelope.errors?.[0]?.message ?? `Artifacts answered ${response.status}`;
    throw new ArtifactsApiError(response.status, message);
  }
  return { result: envelope.result as T, resultInfo: envelope.result_info };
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

// One repo in a list answer: the fields hoard passes on. Artifacts also sends its own
// `remote` URL, an id and a `status`; hoard leaves those out (callers build hoard's
// remote instead).
export interface RepoSummary {
  name: string;
  created_at: string;
  updated_at: string;
  last_push_at: string | null;
  source: string | null;
  read_only: boolean;
}

export interface RepoPage {
  repos: RepoSummary[];
  // Pass to the next call to get the next page; null when there is none.
  cursor: string | null;
}

// Artifacts' largest page for the list repos route (OpenAPI spec, and the M1 probe: 201
// answers 400 with code 10100).
export const MAX_REPO_PAGE_SIZE = 200;

// One page of a namespace's repos, newest first (Artifacts sorts by `created_at`
// descending by default). Paging behaviour, from the M1 probe (FINDINGS M1):
// - `result_info.cursor` is present only when the page is full; a short page has none,
//   so `cursor` is null. A full last page still has a cursor, and the next call returns
//   an empty page without one.
// - A cursor Artifacts never issued is ignored and the first page comes back, so callers
//   must only pass cursors from a previous answer.
// - A namespace that does not exist answers 200 with no repos, not 404.
export async function listRepos(
  settings: ArtifactsApiSettings,
  namespace: string,
  limit: number,
  cursor: string | null,
): Promise<RepoPage> {
  const query = new URLSearchParams({ limit: String(limit) });
  if (cursor !== null) query.set("cursor", cursor);
  const page = await callApiEnvelope<Record<string, unknown>[]>(
    settings,
    "GET",
    namespace,
    `/repos?${query}`,
  );
  const next = page.resultInfo?.cursor;
  return {
    repos: page.result.map(toRepoSummary),
    cursor: typeof next === "string" && next !== "" ? next : null,
  };
}

function toRepoSummary(repo: Record<string, unknown>): RepoSummary {
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    name: text(repo.name) ?? "",
    created_at: text(repo.created_at) ?? "",
    updated_at: text(repo.updated_at) ?? "",
    last_push_at: text(repo.last_push_at),
    source: text(repo.source),
    read_only: repo.read_only === true,
  };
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

// A repo's details for people and agents to read: the list fields plus the default
// branch. Artifacts' GET /repos/:name answers with the same fields as the list, and also
// id, description, default_branch and remote (checked 2026-12-06, FINDINGS M7).
export interface RepoDetails extends RepoSummary {
  default_branch: string | null;
}

export async function getRepoDetails(
  settings: ArtifactsApiSettings,
  namespace: string,
  name: string,
): Promise<RepoDetails> {
  const repo = await callApi<Record<string, unknown>>(settings, "GET", namespace, `/repos/${name}`);
  const branch = repo.default_branch;
  return {
    ...toRepoSummary(repo),
    default_branch: typeof branch === "string" ? branch : null,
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
