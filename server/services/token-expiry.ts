// Reads the expiry label on an Artifacts token, so hoard can answer an expired token
// with 401 (git asks for a new credential) instead of Artifacts' 403 (git just fails).
// FINDINGS R5: expired tokens get 403 from Artifacts, and git only asks its credential
// helper again on 401.
//
// The label is a HINT ONLY. Artifacts tokens look like `art_v2_x_<token>?expires=<unix
// time>`, but the suffix is not enforced: editing or removing it changes nothing at
// Artifacts (FINDINGS R5). So the label may only ever turn a request into a 401. It never
// allows anything; every request without a past label still goes to Artifacts, which
// decides.

// The label at the very end of a token: `?expires=` and a unix time in seconds.
const EXPIRES_LABEL = /\?expires=(\d{1,12})$/;

// The token inside an Authorization header, in the two forms git and git-lfs send:
//   Bearer <token>                         (http.extraHeader setups)
//   Basic base64(<username>:<token>)       (credential helpers; the token is the password)
// Returns null for any other shape.
export function tokenFromAuthorization(authorization: string): string | null {
  const space = authorization.indexOf(" ");
  if (space === -1) return null;
  const scheme = authorization.slice(0, space).toLowerCase();
  const value = authorization.slice(space + 1).trim();

  if (scheme === "bearer") return value;
  if (scheme === "basic") {
    let decoded: string;
    try {
      decoded = atob(value);
    } catch {
      return null; // Not valid base64.
    }
    const colon = decoded.indexOf(":");
    return colon === -1 ? null : decoded.slice(colon + 1);
  }
  return null;
}

// The unix time in a token's `?expires=` label, or null when it has no label.
export function labelledExpiry(token: string): number | null {
  const match = EXPIRES_LABEL.exec(token);
  return match ? Number(match[1]) : null;
}

// True only when the header carries a token whose label is at or before `nowSeconds`.
// No header, an unknown shape, no label, or a future label all return false, so those
// requests behave exactly as before B6.
export function hasExpiredLabel(
  authorization: string | null,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (authorization === null) return false;
  const token = tokenFromAuthorization(authorization);
  if (token === null) return false;
  const expiry = labelledExpiry(token);
  return expiry !== null && expiry <= nowSeconds;
}
