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
