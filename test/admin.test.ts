import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import {
  checkRepoNames,
  DEFAULT_TOKEN_TTL,
  copyRepoObjects,
  handleCopyFromParent,
  handleCreateRepo,
  handleDeleteRepo,
  handleForkRepo,
  handleListRepos,
  handleListTokens,
  handleMintToken,
  handleRevokeToken,
  hoardRemote,
  parseParentSource,
  parseRepoCursor,
  parseRepoPageSize,
  parseScope,
  parseStartAfter,
  parseTemplateChoice,
  parseTtl,
  TEMPLATE_REPO,
  trashRepoObjects,
  type AdminSettings,
} from "../server/services/admin.ts";

const accountId = "0123456789abcdef0123456789abcdef";
const adminToken = "f".repeat(64);
const apiToken = "cf-api-token";
const settings: AdminSettings = {
  adminToken,
  api: { accountId, apiToken },
  r2: { accountId, accessKeyId: "AKID", secretAccessKey: "SECRET", bucket: "lfs-bucket" },
};
const apiBase = `https://api.cloudflare.com/client/v4/accounts/${accountId}/artifacts/namespaces/team`;
const r2Bucket = `https://${accountId}.r2.cloudflarestorage.com/lfs-bucket`;
const oid = (n: number) => n.toString(16).padStart(64, "0");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// A fake upstream: each handler sees (method, url, parsed JSON body) and returns a Response.
type Upstream = (method: string, url: string, body: unknown) => Response | Promise<Response>;
interface Call {
  method: string;
  url: string;
  body: unknown;
  authorization: string | null;
  copySource: string | null;
}

function stubFetch(upstream: Upstream): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const text = await request.text();
      const body = text ? JSON.parse(text) : undefined;
      calls.push({
        method: request.method,
        url: request.url,
        body,
        authorization: request.headers.get("authorization"),
        copySource: request.headers.get("x-amz-copy-source"),
      });
      return upstream(request.method, request.url, body);
    }),
  );
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  return calls;
}

// For POST /admin/repos: the namespace "team" exists (GET namespace answers 200), and
// every other request goes to `upstream`.
function stubCreateFetch(upstream: Upstream): Call[] {
  return stubFetch((method, url, body) =>
    isNamespaceCheck({ method, url }) ? ok({ namespace: "team" }) : upstream(method, url, body),
  );
}

function isNamespaceCheck(call: { method: string; url: string }): boolean {
  return call.method === "GET" && call.url === apiBase;
}

// The calls that create something, without the namespace check every create starts with.
function creatingCalls(calls: Call[]): Call[] {
  return calls.filter((call) => !isNamespaceCheck(call));
}

function ok(result: unknown, status = 200): Response {
  return Response.json({ result, success: true, errors: [], messages: [] }, { status });
}

function fail(status: number, message: string): Response {
  return Response.json(
    { result: null, success: false, errors: [{ code: 10000, message }], messages: [] },
    { status },
  );
}

const minted = {
  id: "tok1234567890abc",
  plaintext: "art_v2_x_secret?expires=1999999999",
  scope: "write",
  expires_at: "2033-05-18T03:33:19.000Z",
};

function adminRequest(method: string, path: string, body?: unknown, token = adminToken): Request {
  return new Request(`https://hoard.example.workers.dev${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("input checks", () => {
  test("checkRepoNames", () => {
    expect(checkRepoNames("team", "cheese")).toBeNull();
    expect(checkRepoNames("t", "cheese")).toContain("namespace");
    expect(checkRepoNames("team", "../x")).toContain("name");
    expect(checkRepoNames("team", 7)).toContain("name");
    expect(checkRepoNames("team", TEMPLATE_REPO)).toContain("reserved");
  });

  test("parseTtl defaults to 30 days and enforces the Artifacts range", () => {
    expect(parseTtl(undefined)).toBe(DEFAULT_TOKEN_TTL);
    expect(parseTtl(60)).toBe(60);
    expect(parseTtl(31_536_000)).toBe(31_536_000);
    for (const bad of [59, 31_536_001, 1.5, "3600", null, -1]) expect(parseTtl(bad)).toBeNull();
  });

  test("parseTemplateChoice: true, false or missing", () => {
    expect(parseTemplateChoice(undefined)).toBe("auto");
    expect(parseTemplateChoice(true)).toBe("template");
    expect(parseTemplateChoice(false)).toBe("blank");
    expect(parseTemplateChoice("true")).toBeNull();
    expect(parseTemplateChoice(null)).toBeNull();
  });

  test("parseScope", () => {
    expect(parseScope("read")).toBe("read");
    expect(parseScope("write")).toBe("write");
    expect(parseScope("admin")).toBeNull();
    expect(parseScope(undefined)).toBeNull();
  });

  test("hoardRemote uses hoard's own origin", () => {
    expect(hoardRemote("https://hoard.example.workers.dev/admin/repos", "team", "cheese")).toBe(
      "https://hoard.example.workers.dev/git/team/cheese.git",
    );
  });
});

describe("admin authentication", () => {
  test("a wrong token gets 401 and never reaches Artifacts", async () => {
    const calls = stubFetch(() => ok({}));
    const response = await handleCreateRepo(
      adminRequest("POST", "/admin/repos", { namespace: "team", name: "cheese" }, "wrong"),
      settings,
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("Bearer");
    expect(calls).toHaveLength(0);
  });

  test("an Artifacts token is not an admin token", async () => {
    const calls = stubFetch(() => ok({}));
    const response = await handleListTokens(
      adminRequest("GET", "/admin/repos/team/cheese/tokens", undefined, minted.plaintext),
      settings,
      "team",
      "cheese",
    );
    expect(response.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  test("a short ADMIN_TOKEN disables the routes with 503", async () => {
    const calls = stubFetch(() => ok({}));
    const response = await handleListTokens(
      adminRequest("GET", "/admin/repos/team/cheese/tokens", undefined, "short"),
      { ...settings, adminToken: "short" },
      "team",
      "cheese",
    );
    expect(response.status).toBe(503);
    expect(calls).toHaveLength(0);
  });
});

describe("POST /admin/repos", () => {
  test("without a choice, forks the template when it exists and mints a write token", async () => {
    const calls = stubCreateFetch((method, url) => {
      if (url === `${apiBase}/repos/${TEMPLATE_REPO}/fork`) return ok({ token: "ignored" }, 201);
      if (url === `${apiBase}/tokens`) return ok(minted, 201);
      return fail(500, `unexpected ${method} ${url}`);
    });
    const response = await handleCreateRepo(
      adminRequest("POST", "/admin/repos", { namespace: "team", name: "cheese", ttl: 3600 }),
      settings,
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      namespace: "team",
      name: "cheese",
      remote: "https://hoard.example.workers.dev/git/team/cheese.git",
      created_from: "template",
      token: minted.plaintext,
      token_id: minted.id,
      scope: "write",
      expires_at: minted.expires_at,
    });
    expect(creatingCalls(calls).map((call) => call.body)).toEqual([
      { name: "cheese" },
      { repo: "cheese", scope: "write", ttl: 3600 },
    ]);
    expect(calls.every((call) => call.authorization === `Bearer ${apiToken}`)).toBe(true);
  });

  test("never logs the minted token", async () => {
    stubCreateFetch((_method, url) => (url.endsWith("/fork") ? ok({}, 201) : ok(minted, 201)));
    const log = vi.mocked(console.log);
    await handleCreateRepo(
      adminRequest("POST", "/admin/repos", { namespace: "team", name: "cheese" }),
      settings,
    );
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).not.toContain("art_v2");
    expect(logged).not.toContain(adminToken);
  });

  test("validates the body before calling Artifacts", async () => {
    const calls = stubCreateFetch(() => ok({}));
    const cases: unknown[] = [
      { namespace: "team", name: TEMPLATE_REPO },
      { namespace: "team", name: "bad/name" },
      { namespace: "team", name: "cheese", ttl: 30 },
      { namespace: "team", name: "cheese", template: "yes" },
      ["not", "an", "object"],
    ];
    for (const body of cases) {
      const response = await handleCreateRepo(adminRequest("POST", "/admin/repos", body), settings);
      expect(response.status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  test("without a choice and without a template, creates a blank repo", async () => {
    const calls = stubCreateFetch((method, url) => {
      if (url === `${apiBase}/repos/${TEMPLATE_REPO}/fork`)
        return fail(404, "Repository not found");
      if (url === `${apiBase}/repos`) return ok({ name: "cheese" }, 201);
      if (url === `${apiBase}/tokens`) return ok(minted, 201);
      return fail(500, `unexpected ${method} ${url}`);
    });
    const response = await handleCreateRepo(
      adminRequest("POST", "/admin/repos", { namespace: "team", name: "cheese" }),
      settings,
    );
    expect(response.status).toBe(201);
    expect(((await response.json()) as { created_from: string }).created_from).toBe("blank");
    expect(creatingCalls(calls).map((call) => [call.url, call.body])).toEqual([
      [`${apiBase}/repos/${TEMPLATE_REPO}/fork`, { name: "cheese" }],
      [`${apiBase}/repos`, { name: "cheese", default_branch: "main" }],
      [`${apiBase}/tokens`, { repo: "cheese", scope: "write", ttl: DEFAULT_TOKEN_TTL }],
    ]);
  });

  test("template: true forks the template", async () => {
    const calls = stubCreateFetch((method, url) => {
      if (url === `${apiBase}/repos/${TEMPLATE_REPO}/fork`) return ok({}, 201);
      if (url === `${apiBase}/tokens`) return ok(minted, 201);
      return fail(500, `unexpected ${method} ${url}`);
    });
    const response = await handleCreateRepo(
      adminRequest("POST", "/admin/repos", { namespace: "team", name: "cheese", template: true }),
      settings,
    );
    expect(response.status).toBe(201);
    expect(((await response.json()) as { created_from: string }).created_from).toBe("template");
    expect(creatingCalls(calls)).toHaveLength(2);
  });

  test("template: true without a template gets a 404 that says how to fix it", async () => {
    const calls = stubCreateFetch(() => fail(404, "Repository not found"));
    const response = await handleCreateRepo(
      adminRequest("POST", "/admin/repos", { namespace: "team", name: "cheese", template: true }),
      settings,
    );
    expect(response.status).toBe(404);
    const error = ((await response.json()) as { error: string }).error;
    expect(error).toContain("team/template");
    expect(error).toContain('"template": false');
    // Only the fork was tried: no blank repo, no token.
    expect(creatingCalls(calls)).toHaveLength(1);
  });

  test("template: false creates a blank repo without touching the template", async () => {
    const calls = stubCreateFetch((method, url) => {
      if (url === `${apiBase}/repos`) return ok({ name: "cheese" }, 201);
      if (url === `${apiBase}/tokens`) return ok(minted, 201);
      return fail(500, `unexpected ${method} ${url}`);
    });
    const response = await handleCreateRepo(
      adminRequest("POST", "/admin/repos", { namespace: "team", name: "cheese", template: false }),
      settings,
    );
    expect(response.status).toBe(201);
    expect(((await response.json()) as { created_from: string }).created_from).toBe("blank");
    expect(creatingCalls(calls).map((call) => call.url)).toEqual([
      `${apiBase}/repos`,
      `${apiBase}/tokens`,
    ]);
  });

  test("a blank repo whose name is taken gets Artifacts' 409", async () => {
    stubCreateFetch((_method, url) =>
      url.endsWith("/fork")
        ? fail(404, "Repository not found")
        : fail(409, "repo already exists: cheese"),
    );
    const response = await handleCreateRepo(
      adminRequest("POST", "/admin/repos", { namespace: "team", name: "cheese" }),
      settings,
    );
    expect(response.status).toBe(409);
  });

  test("a namespace that does not exist gets a 404 and nothing is created", async () => {
    for (const template of [undefined, true, false]) {
      const calls = stubFetch((method, url) =>
        method === "GET" && url === apiBase
          ? fail(404, "Namespace not found")
          : fail(500, `unexpected ${method} ${url}`),
      );
      const response = await handleCreateRepo(
        adminRequest("POST", "/admin/repos", { namespace: "team", name: "cheese", template }),
        settings,
      );
      expect(response.status).toBe(404);
      const error = ((await response.json()) as { error: string }).error;
      expect(error).toContain("namespace team does not exist");
      expect(error).toContain("Create a namespace");
      // Only the namespace check: no fork, no create, no token.
      expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([`GET ${apiBase}`]);
      vi.unstubAllGlobals();
    }
  });

  test("a failed namespace check is passed on, and nothing is created", async () => {
    const calls = stubFetch(() => fail(403, "Authentication error"));
    const response = await handleCreateRepo(
      adminRequest("POST", "/admin/repos", { namespace: "team", name: "cheese" }),
      settings,
    );
    expect(response.status).toBe(502);
    expect(calls).toHaveLength(1);
  });

  test("an existing repo gets Artifacts' 409", async () => {
    stubCreateFetch(() => fail(409, "repo already exists: cheese"));
    const response = await handleCreateRepo(
      adminRequest("POST", "/admin/repos", { namespace: "team", name: "cheese" }),
      settings,
    );
    expect(response.status).toBe(409);
  });

  test("a failed mint after the fork says the repo exists and how to finish", async () => {
    stubCreateFetch((_method, url) => (url.endsWith("/fork") ? ok({}, 201) : fail(500, "boom")));
    const response = await handleCreateRepo(
      adminRequest("POST", "/admin/repos", { namespace: "team", name: "cheese" }),
      settings,
    );
    expect(response.status).toBe(502);
    expect(((await response.json()) as { error: string }).error).toContain(
      "POST /admin/repos/team/cheese/tokens",
    );
  });

  test("Artifacts refusing hoard's API token is a 502, not the caller's fault", async () => {
    stubCreateFetch(() => fail(403, "Authentication error"));
    const response = await handleCreateRepo(
      adminRequest("POST", "/admin/repos", { namespace: "team", name: "cheese" }),
      settings,
    );
    expect(response.status).toBe(502);
  });
});

describe("GET /admin/repos", () => {
  // One repo as Artifacts lists it (shape from the M1 probe, FINDINGS M1).
  function artifactsRepo(name: string, source: string | null = null) {
    return {
      id: `id-${name}`,
      name,
      description: null,
      default_branch: "main",
      created_at: "2026-12-01T10:00:00.000Z",
      updated_at: "2026-12-01T10:00:01.000Z",
      last_push_at: null,
      source,
      read_only: false,
      remote: `https://artifacts.example/${name}.git`,
      status: "ready",
    };
  }

  function listPage(repos: unknown[], cursor?: string): Response {
    const resultInfo = cursor
      ? { cursor, per_page: repos.length, count: repos.length }
      : { page: 1, per_page: 100, total_pages: 1, count: repos.length, total_count: repos.length };
    return Response.json({
      result: repos,
      success: true,
      errors: [],
      messages: [],
      result_info: resultInfo,
    });
  }

  test("returns one page with hoard remotes and the next cursor", async () => {
    const calls = stubFetch(() =>
      listPage(
        [artifactsRepo("brie", "artifacts:team/cheese"), artifactsRepo("cheese")],
        "eyJ2Ijox",
      ),
    );
    const response = await handleListRepos(
      adminRequest("GET", "/admin/repos?namespace=team&limit=2"),
      settings,
    );
    expect(response.status).toBe(200);
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `GET ${apiBase}/repos?limit=2`,
    ]);
    const body = (await response.json()) as { repos: unknown[]; next_cursor: string | null };
    expect(body.next_cursor).toBe("eyJ2Ijox");
    expect(body.repos).toEqual([
      {
        name: "brie",
        remote: "https://hoard.example.workers.dev/git/team/brie.git",
        parent: "cheese",
        created_at: "2026-12-01T10:00:00.000Z",
        updated_at: "2026-12-01T10:00:01.000Z",
        last_push_at: null,
        read_only: false,
      },
      expect.objectContaining({ name: "cheese", parent: null }),
    ]);
    // Artifacts' own remote and ids are not passed on.
    expect(JSON.stringify(body)).not.toContain("artifacts.example");
    expect(JSON.stringify(body)).not.toContain("id-brie");
  });

  test("asks for 100 by default and passes a cursor on", async () => {
    const calls = stubFetch(() => listPage([artifactsRepo("cheese")]));
    const response = await handleListRepos(
      adminRequest("GET", "/admin/repos?namespace=team&cursor=eyJ2Ijox_-"),
      settings,
    );
    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe(`${apiBase}/repos?limit=100&cursor=eyJ2Ijox_-`);
    expect(((await response.json()) as { next_cursor: unknown }).next_cursor).toBeNull();
  });

  test("an empty first page of a missing namespace is a 404", async () => {
    const calls = stubFetch((method, url) =>
      isNamespaceCheck({ method, url }) ? fail(404, "Namespace not found") : listPage([]),
    );
    const response = await handleListRepos(
      adminRequest("GET", "/admin/repos?namespace=team"),
      settings,
    );
    expect(response.status).toBe(404);
    expect(((await response.json()) as { error: string }).error).toContain(
      "namespace team does not exist",
    );
    expect(calls).toHaveLength(2);
  });

  test("an empty namespace that exists is an empty list", async () => {
    stubFetch((method, url) =>
      isNamespaceCheck({ method, url }) ? ok({ namespace: "team" }) : listPage([]),
    );
    const response = await handleListRepos(
      adminRequest("GET", "/admin/repos?namespace=team"),
      settings,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ namespace: "team", repos: [], next_cursor: null });
  });

  test("an empty page after a cursor needs no namespace check", async () => {
    const calls = stubFetch(() => listPage([]));
    const response = await handleListRepos(
      adminRequest("GET", "/admin/repos?namespace=team&cursor=eyJ2Ijox"),
      settings,
    );
    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
  });

  test("checks the query before calling Artifacts", async () => {
    const calls = stubFetch(() => listPage([]));
    for (const query of [
      "",
      "?namespace=-bad",
      "?namespace=team&limit=0",
      "?namespace=team&limit=201",
      "?namespace=team&limit=1.5",
      "?namespace=team&cursor=a%2Fb",
      "?namespace=team&cursor=a%26limit%3D1",
    ]) {
      const response = await handleListRepos(adminRequest("GET", `/admin/repos${query}`), settings);
      expect(response.status, query).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  test("a wrong token gets 401 and never reaches Artifacts", async () => {
    const calls = stubFetch(() => listPage([]));
    const response = await handleListRepos(
      adminRequest("GET", "/admin/repos?namespace=team", undefined, "g".repeat(64)),
      settings,
    );
    expect(response.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  test("parseRepoPageSize and parseRepoCursor", () => {
    expect(parseRepoPageSize(null)).toBe(100);
    expect(parseRepoPageSize("1")).toBe(1);
    expect(parseRepoPageSize("200")).toBe(200);
    expect(parseRepoPageSize("201")).toBeNull();
    expect(parseRepoPageSize("-1")).toBeNull();
    expect(parseRepoCursor(null)).toBeNull();
    expect(parseRepoCursor("")).toBeNull();
    expect(parseRepoCursor("eyJ2IjoxNzk0MTI3NTI4MTc2fQ")).toBe("eyJ2IjoxNzk0MTI3NTI4MTc2fQ");
    expect(parseRepoCursor("../x")).toBeUndefined();
  });
});

describe("tokens", () => {
  test("mint: scope is required, ttl defaults to 30 days", async () => {
    const calls = stubFetch(() => ok({ ...minted, scope: "read" }, 201));
    const bad = await handleMintToken(
      adminRequest("POST", "/admin/repos/team/cheese/tokens", {}),
      settings,
      "team",
      "cheese",
    );
    expect(bad.status).toBe(400);
    const good = await handleMintToken(
      adminRequest("POST", "/admin/repos/team/cheese/tokens", { scope: "read" }),
      settings,
      "team",
      "cheese",
    );
    expect(good.status).toBe(201);
    expect(calls.map((call) => call.body)).toEqual([
      { repo: "cheese", scope: "read", ttl: DEFAULT_TOKEN_TTL },
    ]);
  });

  test("list asks for every state", async () => {
    const calls = stubFetch(() => ok([{ id: "a", scope: "read", state: "revoked" }]));
    const response = await handleListTokens(
      adminRequest("GET", "/admin/repos/team/cheese/tokens"),
      settings,
      "team",
      "cheese",
    );
    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe(`${apiBase}/repos/cheese/tokens?state=all&per_page=100&page=1`);
  });

  test("revoke: only a token of this repo is revoked", async () => {
    const calls = stubFetch((method, url) => {
      if (method === "GET") return ok([{ id: "mine123", scope: "read", state: "active" }]);
      if (method === "DELETE" && url === `${apiBase}/tokens/mine123`) return ok({ id: "mine123" });
      return fail(500, "unexpected");
    });
    const other = await handleRevokeToken(
      adminRequest("DELETE", "/admin/repos/team/cheese/tokens/theirs456"),
      settings,
      "team",
      "cheese",
      "theirs456",
    );
    expect(other.status).toBe(404);
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);

    const mine = await handleRevokeToken(
      adminRequest("DELETE", "/admin/repos/team/cheese/tokens/mine123"),
      settings,
      "team",
      "cheese",
      "mine123",
    );
    expect(mine.status).toBe(200);
    expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(1);
  });

  test("revoke: an id that could change the path is refused", async () => {
    const calls = stubFetch(() => ok([]));
    const response = await handleRevokeToken(
      adminRequest("DELETE", "/admin/repos/team/cheese/tokens/x"),
      settings,
      "team",
      "cheese",
      "../repos/other",
    );
    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

// R2 ListObjectsV2 answers, in the shape R2 returned in the B7 probe.
function listXml(keys: string[], next: string | null): Response {
  const contents = keys.map(
    (key) =>
      `<Contents><Key>${key}</Key><Size>1</Size><LastModified>2026-01-01T00:00:00.000Z</LastModified></Contents>`,
  );
  const truncated = next === null ? "false" : "true";
  const token = next === null ? "" : `<NextContinuationToken>${next}</NextContinuationToken>`;
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult>${contents.join("")}` +
      `<IsTruncated>${truncated}</IsTruncated>${token}</ListBucketResult>`,
  );
}

describe("DELETE /admin/repos/:namespace/:name", () => {
  test("deletes the repo, then every object under its prefix, across pages", async () => {
    const calls = stubFetch((method, url) => {
      if (method === "DELETE" && url === `${apiBase}/repos/cheese`) return ok({ id: "r" }, 202);
      if (method === "GET" && url.startsWith(r2Bucket)) {
        const continuation = new URL(url).searchParams.get("continuation-token");
        return continuation === null
          ? listXml([`team/cheese/${oid(1)}`, `team/cheese/${oid(2)}`], "page2")
          : listXml([`team/cheese/${oid(3)}`, "team/cheese/not-an-oid"], null);
      }
      if (method === "PUT") return new Response("<CopyObjectResult/>");
      if (method === "DELETE" && url.startsWith(r2Bucket))
        return new Response(null, { status: 204 });
      return fail(500, `unexpected ${method} ${url}`);
    });
    const response = await handleDeleteRepo(
      adminRequest("DELETE", "/admin/repos/team/cheese"),
      settings,
      "team",
      "cheese",
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      namespace: "team",
      name: "cheese",
      repo_deleted: true,
      objects_trashed: 3,
      objects_skipped: 1,
      more_objects_remaining: false,
    });
    // The repo is deleted before any R2 object.
    expect(calls[0]?.url).toBe(`${apiBase}/repos/cheese`);
    const listUrl = new URL(calls[1]?.url ?? "");
    expect(listUrl.searchParams.get("prefix")).toBe("team/cheese/");
    // Each object is copied under .trash/ first and only then deleted from the repo prefix.
    const r2Calls = calls.filter((call) => call.url.startsWith(r2Bucket) && call.method !== "GET");
    expect(r2Calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual(
      [1, 2, 3].flatMap((n) => [
        `PUT /lfs-bucket/.trash/team/cheese/${oid(n)}`,
        `DELETE /lfs-bucket/team/cheese/${oid(n)}`,
      ]),
    );
    expect(calls.find((call) => call.method === "PUT")?.copySource).toBe(
      `lfs-bucket/team/cheese/${oid(1)}`,
    );
  });

  test("a repo that is already gone still gets its objects cleaned up", async () => {
    stubFetch((method, url) => {
      if (url.startsWith(apiBase)) return fail(404, "Repository not found");
      if (method === "GET") return listXml([`team/cheese/${oid(1)}`], null);
      return new Response("<CopyObjectResult/>");
    });
    const response = await handleDeleteRepo(
      adminRequest("DELETE", "/admin/repos/team/cheese"),
      settings,
      "team",
      "cheese",
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as { objects_trashed: number }).objects_trashed).toBe(1);
  });

  test("the template repo cannot be deleted here", async () => {
    const calls = stubFetch(() => ok({}));
    const response = await handleDeleteRepo(
      adminRequest("DELETE", `/admin/repos/team/${TEMPLATE_REPO}`),
      settings,
      "team",
      TEMPLATE_REPO,
    );
    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  test("an R2 failure is a 502 and says to try again", async () => {
    stubFetch((_method, url) =>
      // 403, not 5xx: aws4fetch retries 5xx answers with backoff, which would slow the test.
      url.startsWith(apiBase) ? ok({ id: "r" }, 202) : new Response("", { status: 403 }),
    );
    const response = await handleDeleteRepo(
      adminRequest("DELETE", "/admin/repos/team/cheese"),
      settings,
      "team",
      "cheese",
    );
    expect(response.status).toBe(502);
  });
});

describe("trashRepoObjects", () => {
  test("stops at the cap and reports that more remain", async () => {
    stubFetch((method) =>
      method === "GET"
        ? listXml(
            [1, 2, 3].map((n) => `team/cheese/${oid(n)}`),
            null,
          )
        : new Response("<CopyObjectResult/>"),
    );
    expect(await trashRepoObjects(settings.r2, "team", "cheese", 2)).toEqual({
      objects_trashed: 2,
      objects_skipped: 0,
      more_objects_remaining: true,
    });
  });
});

describe("fork input checks", () => {
  test("parseParentSource reads a same-namespace parent only", () => {
    expect(parseParentSource("artifacts:team/cheese", "team")).toBe("cheese");
    expect(parseParentSource(null, "team")).toBeNull();
    expect(parseParentSource("artifacts:other/cheese", "team")).toBeNull();
    expect(parseParentSource("artifacts:team/a/b", "team")).toBeNull();
    expect(parseParentSource("artifacts:team/-bad", "team")).toBeNull();
    expect(parseParentSource("github:team/cheese", "team")).toBeNull();
  });

  test("parseStartAfter accepts nothing or an oid", () => {
    expect(parseStartAfter(undefined)).toBeNull();
    expect(parseStartAfter(null)).toBeNull();
    expect(parseStartAfter(oid(5))).toBe(oid(5));
    expect(parseStartAfter("team/cheese/" + oid(5))).toBeUndefined();
    expect(parseStartAfter(5)).toBeUndefined();
  });
});

// R2 copies are PUTs that carry x-amz-copy-source.
const r2Copies = (calls: Call[]) =>
  calls
    .filter((call) => call.method === "PUT" && call.url.startsWith(r2Bucket))
    .map((call) => ({ from: call.copySource, to: new URL(call.url).pathname }));

describe("POST /admin/repos/:namespace/:name/fork", () => {
  test("forks, copies the parent's objects, then mints a write token", async () => {
    const calls = stubFetch((method, url) => {
      if (url === `${apiBase}/repos/cheese/fork`) return ok({ token: "ignored" }, 201);
      if (url === `${apiBase}/tokens`) return ok(minted, 201);
      if (method === "GET" && url.startsWith(r2Bucket)) {
        return listXml([`team/cheese/${oid(1)}`, `team/cheese/${oid(2)}`, "team/cheese/x"], null);
      }
      if (method === "PUT" && url.startsWith(r2Bucket)) return new Response("<CopyObjectResult/>");
      return fail(500, `unexpected ${method} ${url}`);
    });
    const response = await handleForkRepo(
      adminRequest("POST", "/admin/repos/team/cheese/fork", { name: "brie", ttl: 3600 }),
      settings,
      "team",
      "cheese",
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      namespace: "team",
      name: "brie",
      parent: "cheese",
      remote: "https://hoard.example.workers.dev/git/team/brie.git",
      token: minted.plaintext,
      token_id: minted.id,
      scope: "write",
      expires_at: minted.expires_at,
      objects_copied: 2,
      objects_missing: 0,
      objects_skipped: 1,
      more_objects_remaining: false,
      next_start_after: null,
    });
    expect(calls[0]?.body).toEqual({ name: "brie" });
    expect(new URL(calls[1]?.url ?? "").searchParams.get("prefix")).toBe("team/cheese/");
    expect(r2Copies(calls)).toEqual(
      [1, 2].map((n) => ({
        from: `lfs-bucket/team/cheese/${oid(n)}`,
        to: `/lfs-bucket/team/brie/${oid(n)}`,
      })),
    );
    // The token is minted last, after the copy.
    expect(calls.at(-1)?.body).toEqual({ repo: "brie", scope: "write", ttl: 3600 });
  });

  test("checks both names before calling Artifacts", async () => {
    const calls = stubFetch(() => ok({}));
    for (const [parent, body] of [
      ["cheese", { name: TEMPLATE_REPO }],
      ["cheese", { name: "../x" }],
      [TEMPLATE_REPO, { name: "brie" }],
    ] as const) {
      const response = await handleForkRepo(
        adminRequest("POST", `/admin/repos/team/${parent}/fork`, body),
        settings,
        "team",
        parent,
      );
      expect(response.status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  test("a failed copy is a 502 that names the routes to finish with, and mints nothing", async () => {
    const calls = stubFetch((method, url) => {
      if (url.endsWith("/fork")) return ok({}, 201);
      if (method === "GET") return listXml([`team/cheese/${oid(1)}`], null);
      // 403, not 5xx: aws4fetch retries 5xx answers with backoff.
      return new Response("", { status: 403 });
    });
    const response = await handleForkRepo(
      adminRequest("POST", "/admin/repos/team/cheese/fork", { name: "brie" }),
      settings,
      "team",
      "cheese",
    );
    expect(response.status).toBe(502);
    const { error } = (await response.json()) as { error: string };
    expect(error).toContain("/admin/repos/team/brie/copy-from-parent");
    expect(error).toContain("/admin/repos/team/brie/tokens");
    expect(calls.some((call) => call.url === `${apiBase}/tokens`)).toBe(false);
  });

  test("Artifacts' 409 for an existing fork name passes through", async () => {
    stubFetch(() => fail(409, "repo already exists: brie"));
    const response = await handleForkRepo(
      adminRequest("POST", "/admin/repos/team/cheese/fork", { name: "brie" }),
      settings,
      "team",
      "cheese",
    );
    expect(response.status).toBe(409);
  });
});

describe("POST /admin/repos/:namespace/:name/copy-from-parent", () => {
  test("reads the parent from source and copies from where the cursor says", async () => {
    const calls = stubFetch((method, url) => {
      if (url === `${apiBase}/repos/brie`) {
        return ok({ name: "brie", source: "artifacts:team/cheese" });
      }
      if (method === "GET" && url.startsWith(r2Bucket)) {
        return listXml([`team/cheese/${oid(3)}`], null);
      }
      if (method === "PUT") return new Response("<CopyObjectResult/>");
      return fail(500, `unexpected ${method} ${url}`);
    });
    const response = await handleCopyFromParent(
      adminRequest("POST", "/admin/repos/team/brie/copy-from-parent", { start_after: oid(2) }),
      settings,
      "team",
      "brie",
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      namespace: "team",
      name: "brie",
      parent: "cheese",
      objects_copied: 1,
      objects_missing: 0,
      objects_skipped: 0,
      more_objects_remaining: false,
      next_start_after: null,
    });
    const listUrl = new URL(calls[1]?.url ?? "");
    expect(listUrl.searchParams.get("start-after")).toBe(`team/cheese/${oid(2)}`);
    expect(r2Copies(calls)).toEqual([
      { from: `lfs-bucket/team/cheese/${oid(3)}`, to: `/lfs-bucket/team/brie/${oid(3)}` },
    ]);
  });

  test("an empty body is accepted", async () => {
    stubFetch((method, url) => {
      if (url.startsWith(apiBase)) return ok({ name: "brie", source: "artifacts:team/cheese" });
      return listXml([], null);
    });
    const request = new Request("https://hoard.example.workers.dev/admin/repos/team/brie/x", {
      method: "POST",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const response = await handleCopyFromParent(request, settings, "team", "brie");
    expect(response.status).toBe(200);
  });

  test("a repo that is not a fork (such as a blank repo) gets 409 and nothing is copied", async () => {
    const calls = stubFetch(() => ok({ name: "brie", source: null }));
    const response = await handleCopyFromParent(
      adminRequest("POST", "/admin/repos/team/brie/copy-from-parent", {}),
      settings,
      "team",
      "brie",
    );
    expect(response.status).toBe(409);
    expect(calls).toHaveLength(1);
  });

  test("a repo created from the template gets 409 and nothing is copied", async () => {
    const calls = stubFetch(() => ok({ name: "brie", source: `artifacts:team/${TEMPLATE_REPO}` }));
    const response = await handleCopyFromParent(
      adminRequest("POST", "/admin/repos/team/brie/copy-from-parent", {}),
      settings,
      "team",
      "brie",
    );
    expect(response.status).toBe(409);
    expect(calls).toHaveLength(1);
  });

  test("a cursor that is not an oid is refused before any call", async () => {
    const calls = stubFetch(() => ok({}));
    const response = await handleCopyFromParent(
      adminRequest("POST", "/admin/repos/team/brie/copy-from-parent", { start_after: "../x" }),
      settings,
      "team",
      "brie",
    );
    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe("copyRepoObjects", () => {
  test("stops at the cap and returns the last copied oid as the cursor", async () => {
    stubFetch((method) =>
      method === "GET"
        ? listXml(
            [1, 2, 3].map((n) => `team/cheese/${oid(n)}`),
            null,
          )
        : new Response("<CopyObjectResult/>"),
    );
    expect(await copyRepoObjects(settings.r2, "team", "cheese", "brie", null, 2)).toEqual({
      objects_copied: 2,
      objects_missing: 0,
      objects_skipped: 0,
      more_objects_remaining: true,
      next_start_after: oid(2),
    });
  });

  test("skips a source that is gone and counts it", async () => {
    stubFetch((method, url) => {
      if (method === "GET") {
        return listXml(
          [1, 2, 3].map((n) => `team/cheese/${oid(n)}`),
          null,
        );
      }
      // A sweep moved object 2 to the trash between the listing and the copy.
      return url.endsWith(oid(2))
        ? new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 })
        : new Response("<CopyObjectResult/>");
    });
    const result = await copyRepoObjects(settings.r2, "team", "cheese", "brie", null);
    expect(result).toMatchObject({
      objects_copied: 2,
      objects_missing: 1,
      more_objects_remaining: false,
    });
  });

  test("follows continuation tokens across pages", async () => {
    const calls = stubFetch((method, url) => {
      if (method === "PUT") return new Response("<CopyObjectResult/>");
      return new URL(url).searchParams.get("continuation-token") === null
        ? listXml([`team/cheese/${oid(1)}`], "page2")
        : listXml([`team/cheese/${oid(2)}`], null);
    });
    const result = await copyRepoObjects(settings.r2, "team", "cheese", "brie", null);
    expect(result.objects_copied).toBe(2);
    expect(r2Copies(calls).map((copy) => copy.to)).toEqual(
      [1, 2].map((n) => `/lfs-bucket/team/brie/${oid(n)}`),
    );
  });
});
