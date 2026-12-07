// Authentication for the /admin/ routes (SPEC D6): one shared ADMIN_TOKEN secret, sent as
// `Authorization: Bearer <ADMIN_TOKEN>`. Admin routes never accept Artifacts tokens, and
// the Git and LFS routes never look at ADMIN_TOKEN, so the two kinds of credential stay
// separate.
//
// Tradeoff (DECISIONS 2026-11-08): a single shared secret is simple, but anyone holding it
// can manage every repo in every namespace, there is no per-operator audit trail, and
// rotating it means `void secret put ADMIN_TOKEN` plus a deploy. Something stronger, such
// as Cloudflare Access in front of /admin/, can be added later without changing routes.

// Shorter secrets are refused outright, so a placeholder value cannot open the routes.
export const MIN_ADMIN_TOKEN_LENGTH = 32;

export type AdminAuth = "allowed" | "unauthenticated" | "misconfigured";

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

// Compares two strings in constant time. Both are hashed first, so the comparison always
// runs over 32 bytes and its timing reveals neither the content nor the length of the
// secret. Written out by hand because `crypto.subtle.timingSafeEqual` exists in Workers
// but not in Node, where the unit tests run.
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([sha256(a), sha256(b)]);
  let difference = 0;
  for (let i = 0; i < hashA.length; i++) {
    difference |= (hashA[i] ?? 0) ^ (hashB[i] ?? 0);
  }
  return difference === 0;
}

// Decides whether a request may use the admin routes.
//   "misconfigured":   ADMIN_TOKEN is missing or too short; nobody gets in.
//   "unauthenticated": no Bearer header, or the wrong token.
export async function checkAdminAuth(
  authorization: string | null,
  adminToken: string,
): Promise<AdminAuth> {
  if (adminToken.length < MIN_ADMIN_TOKEN_LENGTH) return "misconfigured";
  if (authorization === null) return "unauthenticated";
  const match = /^Bearer (.+)$/i.exec(authorization);
  if (!match || !match[1]) return "unauthenticated";
  return (await constantTimeEqual(match[1], adminToken)) ? "allowed" : "unauthenticated";
}

// The secrets that must differ from AGENT_ADMIN_TOKEN.
export interface OtherSecrets {
  adminToken: string;
  gcToken: string;
}

// Decides whether a request may use the agent (MCP) route, with AGENT_ADMIN_TOKEN
// (docs/roadmap/mcp.md, section 3). Same rules as ADMIN_TOKEN, plus one: when the agent
// token equals ADMIN_TOKEN or GC_TOKEN, the setup is "misconfigured" and nobody gets in.
// Otherwise a copy-paste mistake in the secrets would give agents a door they must not
// have, because each credential opens exactly one set of routes.
export async function checkAgentAuth(
  authorization: string | null,
  agentToken: string,
  others: OtherSecrets,
): Promise<AdminAuth> {
  if (agentToken.length < MIN_ADMIN_TOKEN_LENGTH) return "misconfigured";
  const [sameAsAdmin, sameAsGc] = await Promise.all([
    constantTimeEqual(agentToken, others.adminToken),
    constantTimeEqual(agentToken, others.gcToken),
  ]);
  if (sameAsAdmin || sameAsGc) return "misconfigured";
  return checkAdminAuth(authorization, agentToken);
}
