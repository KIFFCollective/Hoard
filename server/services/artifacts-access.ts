// Decides whether a caller may read or write a repo's LFS objects, by asking Artifacts.
//
// RELIES ON OBSERVED, UNDOCUMENTED BEHAVIOR (FINDINGS R5, "Risk of relying on observed
// status codes"). Artifacts has no token validation API. We send the caller's own
// Authorization header to the repo's Git endpoint:
//   read:  GET info/refs?service=git-upload-pack   (could this token clone?)
//   write: GET info/refs?service=git-receive-pack  (could this token push?)
// and only an exact 200 counts as allowed. Everything else, including network errors,
// is refused, so a change in Artifacts can cause refusals but never grant access.
// scripts/r5-tokens.sh is the contract check for this behavior. If Artifacts ships a
// documented check, replace this file only. Draft upstream request: docs/ISSUES.md.

import { checkAccountId } from "../names.ts";

export type Scope = "read" | "write";

// "unauthenticated" asks the client for (new) credentials with a 401; "forbidden" is a
// final refusal with a 403.
export type Access = "allowed" | "unauthenticated" | "forbidden";

export function accessCheckUrl(
  accountId: string,
  namespace: string,
  repo: string,
  scope: Scope,
): string {
  const service = scope === "write" ? "git-receive-pack" : "git-upload-pack";
  const host = `${checkAccountId(accountId)}.artifacts.cloudflare.net`;
  return `https://${host}/git/${namespace}/${repo}.git/info/refs?service=${service}`;
}

// Maps Artifacts' answer to a decision. Only 200 allows. 401 (missing or unknown token)
// lets git ask its credential helper again; anything else is a refusal.
export function decideAccess(status: number): Access {
  if (status === 200) return "allowed";
  if (status === 401) return "unauthenticated";
  return "forbidden";
}

export async function checkArtifactsAccess(
  accountId: string,
  namespace: string,
  repo: string,
  authorization: string | null,
  scope: Scope,
): Promise<Access> {
  if (authorization === null) return "unauthenticated";
  try {
    const response = await fetch(accessCheckUrl(accountId, namespace, repo, scope), {
      headers: { authorization },
      redirect: "manual",
    });
    // Only the status matters; release the advertisement body.
    await response.body?.cancel();
    return decideAccess(response.status);
  } catch {
    return "forbidden";
  }
}
