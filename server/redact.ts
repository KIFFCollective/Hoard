// Helpers for logging requests without leaking credentials (docs/SPEC.md section 7).

// Headers whose values are always secret.
const SECRET_HEADERS = new Set(["authorization", "proxy-authorization", "cookie"]);

// Returns the headers as a plain object, with secret values replaced by "<redacted>".
export function redactHeaders(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of headers) {
    result[name] = SECRET_HEADERS.has(name.toLowerCase()) ? "<redacted>" : value;
  }
  return result;
}

// Artifacts tokens end with `?expires=<unix time>`. Replace the token and its suffix in
// any text, such as a trace line, so neither is saved.
export function redactArtifactsTokens(text: string): string {
  return text.replace(/art_v\d+_[A-Za-z0-9_-]+(\?expires=\d+)?/g, "<redacted>");
}

// A short, stable fingerprint of a secret, so logs can show that two requests carried
// the same credential without showing the credential. First 8 hex chars of SHA-256.
export async function fingerprint(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return [...new Uint8Array(digest).slice(0, 4)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

// Describes an Authorization header for logs: its scheme and a fingerprint of the whole
// value, for example "Bearer #1a2b3c4d", or "none" when the header is missing.
export async function describeAuthorization(value: string | null): Promise<string> {
  if (value === null) return "none";
  const scheme = value.split(" ")[0] ?? "unknown";
  return `${scheme} #${await fingerprint(value)}`;
}
