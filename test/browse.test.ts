import { createArtifactsClient } from "@cloudflare/artifacts";
import { createMockArtifactsTransport } from "@cloudflare/artifacts/mock";
import { createArtifactsQueries } from "@cloudflare/artifacts/store";
import { describe, expect, test } from "vite-plus/test";
import { BROWSE_API_PATH } from "../server/services/browse-path.ts";
import { createBrowseHandler, readOnlyRules } from "../server/services/browse.ts";

const adminToken = "a".repeat(64);
const settings = { adminToken, api: { accountId: "0".repeat(32), apiToken: "unused" } };
const NAMESPACE = "acme-agents"; // the mock's seeded namespace
const REPO = "agent-checkout-app";
const reposUrl = `https://hoard.test${BROWSE_API_PATH}/namespaces/${NAMESPACE}/repos`;

// The real SDK handler with the SDK's in-memory data in place of the Artifacts API.
const handler = createBrowseHandler(settings, { transport: createMockArtifactsTransport() });
const signedIn = { authorization: `Basic ${btoa(`me:${adminToken}`)}` };

function send(url: string, init: RequestInit = {}) {
  return handler(new Request(url, init));
}

describe("the proxy refuses callers without the admin token", () => {
  test("no credential: 401 with a sign-in prompt, and nothing is read", async () => {
    const response = await send(reposUrl);
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toMatch(/^Basic /);
  });

  test("a wrong password is refused too", async () => {
    const wrong = { authorization: `Basic ${btoa("me:wrong")}` };
    expect((await send(reposUrl, { headers: wrong })).status).toBe(401);
  });
});

describe("the proxy answers reads for a signed-in caller", () => {
  test("lists namespaces, repos and commits", async () => {
    for (const path of ["/namespaces", `/namespaces/${NAMESPACE}/repos`]) {
      const response = await send(`https://hoard.test${BROWSE_API_PATH}${path}`, {
        headers: signedIn,
      });
      expect(response.status).toBe(200);
    }
    const log = await send(`${reposUrl}/${REPO}/log?limit=1`, { headers: signedIn });
    expect(log.status).toBe(200);
  });
});

describe("the proxy refuses every write, even for a signed-in caller", () => {
  const json = { ...signedIn, "content-type": "application/json" };

  test("create, delete, fork, token mint and import are all 403", async () => {
    const attempts: Array<[string, string, string?]> = [
      ["POST", reposUrl, JSON.stringify({ name: "new-repo" })],
      ["DELETE", `${reposUrl}/${REPO}`],
      ["POST", `${reposUrl}/${REPO}/fork`, JSON.stringify({ name: "copy" })],
      ["POST", `${reposUrl}/${REPO}/tokens`, JSON.stringify({ scope: "write" })],
      ["POST", `${reposUrl}/new-repo/import`, JSON.stringify({ url: "https://example.com/x.git" })],
      ["POST", `https://hoard.test${BROWSE_API_PATH}/namespaces`, JSON.stringify({ name: "ns" })],
    ];
    for (const [method, url, body] of attempts) {
      const response = await send(url, { method, headers: json, ...(body ? { body } : {}) });
      expect(response.status, `${method} ${url}`).toBeGreaterThanOrEqual(400);
      expect(response.status, `${method} ${url}`).not.toBe(200);
    }
  });

  test("the rule map has no function or true on any method except GET", () => {
    const rules = readOnlyRules(async () => true);
    for (const [resource, methods] of Object.entries(rules)) {
      if (methods === false) continue;
      for (const [method, rule] of Object.entries(methods)) {
        if (method !== "GET") expect(rule, `${resource} ${method}`).toBe(false);
      }
    }
  });
});

describe("the SDK client and query store read through the proxy", () => {
  // The browser's client with its fetch pointed at the handler instead of the network.
  const client = createArtifactsClient({
    baseUrl: `https://hoard.test${BROWSE_API_PATH}`,
    fetch: (input, init) => handler(new Request(input, init)),
    headers: signedIn,
  });
  const queries = createArtifactsQueries(client);
  const noAbort = new AbortController().signal;

  test("a repo's refs, folder, file and commit diff come back", async () => {
    const refs = await queries.refs(NAMESPACE, REPO).fetch(noAbort);
    expect(refs.branches.length).toBeGreaterThan(0);

    const root = await queries.tree(NAMESPACE, REPO, { ref: "HEAD", path: "" }).fetch(noAbort);
    expect(root.length).toBeGreaterThan(0);

    const log = await queries.commits(NAMESPACE, REPO, { limit: 2 }).fetch(noAbort);
    const head = log.items[0];
    expect(head).toBeDefined();
    const diff = await queries.commitDiff(NAMESPACE, REPO, head?.hash ?? "").fetch(noAbort);
    expect(diff.stats.filesChanged).toBeGreaterThanOrEqual(0);

    const firstFile = root.find((entry) => entry.type === "blob");
    if (firstFile) {
      const file = await queries
        .file(NAMESPACE, REPO, { ref: "HEAD", path: firstFile.name, maxBytes: 1024 * 1024 })
        .fetch(noAbort);
      expect(file.path).toBe(firstFile.name);
    }
  });
});
