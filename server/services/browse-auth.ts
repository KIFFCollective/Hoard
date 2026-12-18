// Authentication for the repository browser (/browse pages and /api/artifacts).
//
// The browser UI cannot send a Bearer header by itself, so the browser's own sign-in
// dialog does it: the pages answer 401 with `WWW-Authenticate: Basic`, the person types
// ADMIN_TOKEN as the password, and the browser repeats it on every same-origin request.
// The token is typed by a person and never appears in a page, a script or a response.
// Scripts and curl may still send `Authorization: Bearer <ADMIN_TOKEN>`.
//
// Tradeoff: this reuses the one shared admin secret, so anyone who can browse can also
// use /admin/. A per-person sign-in (Cloudflare Access) would be better and can replace
// this file only.

import { checkAdminAuth } from "./admin-auth.ts";

type BrowseAuth = Awaited<ReturnType<typeof checkAdminAuth>>;

// Turns `Basic base64(user:password)` into `Bearer password` so checkAdminAuth stays the
// only place that compares the secret. The user name is ignored. Any other scheme passes
// through unchanged.
export function basicToBearer(authorization: string | null): string | null {
  const match = authorization === null ? null : /^Basic (.+)$/i.exec(authorization);
  if (!match || !match[1]) return authorization;
  try {
    const decoded = new TextDecoder().decode(
      Uint8Array.from(atob(match[1]), (c) => c.charCodeAt(0)),
    );
    const separator = decoded.indexOf(":");
    return separator === -1 ? null : `Bearer ${decoded.slice(separator + 1)}`;
  } catch {
    return null;
  }
}

export function checkBrowseAuth(
  authorization: string | null,
  adminToken: string,
): Promise<BrowseAuth> {
  return checkAdminAuth(basicToBearer(authorization), adminToken);
}

// The answer for a request that is not allowed: 401 with a sign-in prompt, or 503 when
// ADMIN_TOKEN is missing or short so that nobody can get in.
export function browseDeniedResponse(auth: Exclude<BrowseAuth, "allowed">): Response {
  if (auth === "misconfigured") {
    return new Response("the repository browser is disabled: ADMIN_TOKEN is missing or short", {
      status: 503,
    });
  }
  return new Response("sign in with the admin token as the password", {
    status: 401,
    headers: { "www-authenticate": 'Basic realm="hoard", charset="UTF-8"' },
  });
}
