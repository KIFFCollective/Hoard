// M5 integration run for the agents' MCP route (docs/roadmap/mcp.md, section 6). Manual
// only, never in CI. Speaks plain JSON-RPC over fetch, the way an MCP client does, once
// with protocol 2025-11-25 and once with 2026-07-28, against a running hoard:
//
//   - tools/list is exactly the nine tools;
//   - list_repos, create_repo (blank), a real git and git-lfs push and clone with the
//     returned token, mint_token, list_tokens, revoke_token, fork_repo and
//     copy_from_parent;
//   - the repo route (M7) with a minted read token: its three tools, and that it refuses
//     the agent token and a token for another repo;
//   - the refusals: a namespace outside AGENT_NAMESPACES, a token lifetime over 7 days,
//     the template name, and the active token cap (5) and daily create cap (10);
//   - then it deletes every repo it made through the admin route (unless KEEP=1).
//
// It prints PASS or FAIL per step and never a token. Repo tokens live only in memory and
// in git credential files inside a temporary folder that is removed at the end.
//
//   PROXY=http://localhost:5173 node --env-file=.env scripts/mcp-integration.ts
//   PROXY=https://hoard.<subdomain>.workers.dev SECRETS=infisical \
//     node --env-file=.env scripts/mcp-integration.ts
//
// Settings (environment):
//   PROXY             the hoard under test (required).
//   NAMESPACE         default lfsx-test-mcp. Must be in the hoard's AGENT_NAMESPACES.
//   SECRETS           "env" (default): AGENT_ADMIN_TOKEN and ADMIN_TOKEN from .env, which
//                     must match the hoard under test (true for `pnpm run dev`).
//                     "infisical": read both from Infisical prod:/hoard (production),
//                     with the INFISICAL_CLIENT_ID and INFISICAL_CLIENT_SECRET machine
//                     identity, as scripts/secrets.mjs does.
//   CREATE_NAMESPACE  "1" creates NAMESPACE with the Artifacts REST API when it does not
//                     exist (needs ACCOUNT_ID and ARTIFACTS_API_TOKEN). Otherwise a missing
//                     namespace stops the run.
//   CAPS              "0" skips the two cap checks, which create up to 10 small repos.
//   KEEP              "1" keeps the repos for a look afterwards.
//
// Needs git and git-lfs on the PATH.

import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PROXY = (process.env.PROXY ?? "").replace(/\/$/, "");
const NAMESPACE = process.env.NAMESPACE ?? "lfsx-test-mcp";
const RUN_CAPS = process.env.CAPS !== "0";
const KEEP = process.env.KEEP === "1";
if (!PROXY) throw new Error("set PROXY to the hoard under test");
if (!NAMESPACE.startsWith("lfsx-test-")) {
  throw new Error("NAMESPACE must start with lfsx-test-: this script creates and deletes repos");
}

const STAMP = Math.floor(Date.now() / 1000);
const PROTOCOLS = ["2025-11-25", "2026-07-28"] as const;
type Protocol = (typeof PROTOCOLS)[number];
const EXPECTED_TOOLS = [
  "copy_from_parent",
  "create_repo",
  "fork_repo",
  "gc_last_report",
  "gc_status",
  "list_repos",
  "list_tokens",
  "mint_token",
  "revoke_token",
];

// --- results ---------------------------------------------------------------------------

let passed = 0;
let failed = 0;
function check(ok: boolean, label: string, detail = ""): boolean {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${redact(detail)})` : ""}`);
  return ok;
}
function say(text: string): void {
  console.log(`-- ${text}`);
}
// Artifacts tokens look like art_v<n>_...; this keeps them out of any printed text.
function redact(text: string): string {
  return text.replace(/art_v\d+_[A-Za-z0-9_-]+(\?expires=\d+)?/g, "<token>");
}

// --- secrets ---------------------------------------------------------------------------

async function loadSecrets(): Promise<{ agent: string; admin: string }> {
  if (process.env.SECRETS !== "infisical") {
    const agent = process.env.AGENT_ADMIN_TOKEN ?? "";
    const admin = process.env.ADMIN_TOKEN ?? "";
    if (!agent || !admin) throw new Error("set AGENT_ADMIN_TOKEN and ADMIN_TOKEN in .env");
    return { agent, admin };
  }
  const settings = JSON.parse(readFileSync("package.json", "utf8")).secrets as {
    project: string;
    path: string;
    env?: string;
  };
  const api = (process.env.INFISICAL_API_URL || "https://app.infisical.com/api").replace(/\/$/, "");
  const login = await fetch(`${api}/v1/auth/universal-auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      clientId: readCredential("INFISICAL_CLIENT_ID"),
      clientSecret: readCredential("INFISICAL_CLIENT_SECRET"),
    }),
  });
  if (!login.ok) throw new Error(`Infisical login failed (${login.status})`);
  const { accessToken } = (await login.json()) as { accessToken: string };
  const query = new URLSearchParams({
    workspaceId: settings.project,
    environment: settings.env ?? "prod",
    secretPath: settings.path,
  });
  const listed = await fetch(`${api}/v3/secrets/raw?${query}`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!listed.ok) throw new Error(`could not read Infisical (${listed.status})`);
  const { secrets } = (await listed.json()) as {
    secrets: { secretKey: string; secretValue: string }[];
  };
  const value = (name: string) => secrets.find((s) => s.secretKey === name)?.secretValue ?? "";
  return { agent: value("AGENT_ADMIN_TOKEN"), admin: value("ADMIN_TOKEN") };
}

// A Windows user variable set after this terminal started is not in process.env yet
// (the same lookup as scripts/secrets.mjs).
function readCredential(name: string): string {
  if (process.env[name]) return process.env[name] as string;
  if (process.platform === "win32") {
    const out = spawnSync("reg", ["query", "HKCU\\Environment", "/v", name], { encoding: "utf8" });
    const match = new RegExp(`${name}\\s+REG_\\w+\\s+(.+)`).exec(out.stdout ?? "");
    if (match?.[1]) return match[1].trim();
  }
  throw new Error(`${name} is not set`);
}

// --- MCP over plain fetch --------------------------------------------------------------

let agentToken = "";
let adminToken = "";
let nextId = 1;

interface ToolAnswer {
  isError: boolean;
  text: string;
  json: Record<string, unknown>;
}

// One JSON-RPC request. 2026-07-28 needs the per-request `_meta` envelope and the
// Mcp-Method (and Mcp-Name) headers; 2025-11-25 needs neither (FINDINGS M3).
async function rpc(
  protocol: Protocol,
  method: string,
  params: Record<string, unknown> = {},
  token = agentToken,
  path = "/mcp",
): Promise<{ status: number; result?: Record<string, unknown>; error?: unknown }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": protocol,
    "x-hoard-agent": "mcp-integration",
    authorization: `Bearer ${token}`,
  };
  let body = params;
  if (protocol === "2026-07-28") {
    headers["mcp-method"] = method;
    if (typeof params.name === "string") headers["mcp-name"] = params.name;
    body = {
      ...params,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": protocol,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    };
  }
  const response = await fetch(`${PROXY}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params: body }),
  });
  const text = await response.text();
  if (!response.ok) return { status: response.status };
  // The 2025 path answers with a one-message event stream, the 2026 path with JSON.
  const json = response.headers.get("content-type")?.startsWith("text/event-stream")
    ? (text.split("\n").find((line) => line.startsWith("data: ")) ?? "").slice(6)
    : text;
  const message = JSON.parse(json) as { result?: Record<string, unknown>; error?: unknown };
  return { status: response.status, ...message };
}

async function tool(
  protocol: Protocol,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolAnswer> {
  const answer = await rpc(protocol, "tools/call", { name, arguments: args });
  const result = answer.result as { content?: { text?: string }[]; isError?: boolean } | undefined;
  const text = result?.content?.[0]?.text ?? JSON.stringify(answer.error ?? answer.status);
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // A refusal is plain text.
  }
  return { isError: result?.isError === true || result === undefined, text, json };
}

// --- admin routes (ADMIN_TOKEN): namespace check and cleanup ---------------------------

async function admin(method: string, path: string): Promise<Response> {
  return fetch(`${PROXY}${path}`, { method, headers: { authorization: `Bearer ${adminToken}` } });
}

async function ensureNamespace(): Promise<boolean> {
  const listed = await admin("GET", `/admin/repos?namespace=${NAMESPACE}&limit=1`);
  if (listed.status === 200) return check(true, `namespace ${NAMESPACE} exists`);
  if (listed.status !== 404) return check(false, "admin list repos", String(listed.status));
  if (process.env.CREATE_NAMESPACE !== "1") {
    return check(false, `namespace ${NAMESPACE} does not exist; rerun with CREATE_NAMESPACE=1`);
  }
  const accountId = process.env.ACCOUNT_ID ?? "";
  const apiToken = process.env.ARTIFACTS_API_TOKEN ?? "";
  const created = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/artifacts/namespaces`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${apiToken}`, "content-type": "application/json" },
      body: JSON.stringify({ namespace: NAMESPACE }),
    },
  );
  return check(created.status === 201, `created namespace ${NAMESPACE}`, String(created.status));
}

const madeRepos: string[] = [];

async function cleanUp(): Promise<void> {
  if (KEEP) {
    say(`KEEP=1: left ${madeRepos.length} repos in ${NAMESPACE}: ${madeRepos.join(", ")}`);
    return;
  }
  say("clean up: delete every repo this run made, with ADMIN_TOKEN");
  for (const repo of madeRepos) {
    const response = await admin("DELETE", `/admin/repos/${NAMESPACE}/${repo}`);
    check(response.status === 200, `deleted ${repo}`, String(response.status));
  }
}

// --- git and git-lfs -------------------------------------------------------------------

const WORK = mkdtempSync(join(tmpdir(), "hoard-mcp-")).replaceAll("\\", "/");
// A global core.hooksPath (the GitHub Access Broker's, on the maintainer's machine)
// replaces .git/hooks, so git-lfs's pre-push hook would never run (DECISIONS 2026-12-06).
// Every git here uses a hooks folder with only the standard LFS pre-push hook. Askpass is
// a refusal, so a rejected credential fails fast instead of waiting for input.
mkdirSync(`${WORK}/hooks`);
writeFileSync(`${WORK}/hooks/pre-push`, '#!/bin/sh\nexec git lfs pre-push "$@"\n');
writeFileSync(`${WORK}/no-askpass`, "#!/bin/sh\nexit 1\n");
chmodSync(`${WORK}/hooks/pre-push`, 0o755);
chmodSync(`${WORK}/no-askpass`, 0o755);
const gitEnv = {
  ...process.env,
  GIT_TERMINAL_PROMPT: "0",
  GCM_INTERACTIVE: "never",
  GIT_ASKPASS: `${WORK}/no-askpass`,
  SSH_ASKPASS: `${WORK}/no-askpass`,
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "core.hooksPath",
  GIT_CONFIG_VALUE_0: `${WORK}/hooks`,
};

// Writes a credential store file holding one repo token, as a user's helper would.
function credentialsFor(name: string, token: string): string {
  const url = new URL(PROXY);
  const file = `${WORK}/${name}.credentials`;
  writeFileSync(file, `${url.protocol}//x:${encodeURIComponent(token)}@${url.host}\n`);
  return file;
}

function git(credentials: string, args: string[], cwd = WORK): { ok: boolean; err: string } {
  const result = spawnSync(
    "git",
    [
      "-c",
      "credential.helper=",
      "-c",
      `credential.helper=store --file=${credentials}`,
      "-c",
      "core.autocrlf=false",
      ...args,
    ],
    { cwd, env: gitEnv, encoding: "utf8", timeout: 600_000 },
  );
  return {
    ok: result.status === 0,
    err: redact((result.stderr ?? "").trim().split("\n").at(-1) ?? ""),
  };
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// Pushes a .gitattributes and one 1 MiB LFS file with the repo's write token, then clones
// fresh and compares the file, so the bytes went through hoard to R2 and back.
function pushAndCloneLfs(label: string, remote: string, token: string): void {
  const credentials = credentialsFor(label, token);
  const dir = `${WORK}/${label}-push`;
  mkdirSync(dir);
  writeFileSync(`${dir}/.gitattributes`, "*.bin filter=lfs diff=lfs merge=lfs -text\n");
  writeFileSync(`${dir}/data.bin`, randomBytes(1024 * 1024));
  const expected = sha256(`${dir}/data.bin`);
  const steps: [string, string[]][] = [
    ["init", ["init", "-q", "-b", "main"]],
    ["add", ["add", ".gitattributes", "data.bin"]],
    [
      "commit",
      [
        "-c",
        "user.name=mcp-integration",
        "-c",
        "user.email=mcp@example.invalid",
        "commit",
        "-q",
        "-m",
        "LFS check",
      ],
    ],
    ["push", ["push", "-q", remote, "main"]],
  ];
  for (const [step, args] of steps) {
    const result = git(credentials, args, dir);
    if (!check(result.ok, `${label}: git ${step}`, result.err)) return;
  }
  const clone = `${WORK}/${label}-clone`;
  const cloned = git(credentials, ["clone", "-q", remote, clone]);
  if (!check(cloned.ok, `${label}: fresh clone with LFS download`, cloned.err)) return;
  check(sha256(`${clone}/data.bin`) === expected, `${label}: LFS file came back byte for byte`);
}

// --- the run ---------------------------------------------------------------------------

async function runProtocol(protocol: Protocol): Promise<string | null> {
  const short = protocol.slice(0, 4);
  say(`protocol ${protocol}`);

  const listed = await rpc(protocol, "tools/list");
  const names = ((listed.result?.tools as { name: string }[] | undefined) ?? [])
    .map((t) => t.name)
    .sort();
  check(
    names.join() === EXPECTED_TOOLS.join(),
    "tools/list is exactly the nine tools",
    names.join(","),
  );

  const page = await tool(protocol, "list_repos", { namespace: NAMESPACE });
  check(
    !page.isError && Array.isArray(page.json.repos),
    "list_repos",
    page.isError ? page.text : "",
  );

  // Refusals that need no Artifacts call.
  const outside = await tool(protocol, "list_repos", { namespace: "lfsx-test-not-allowed" });
  check(
    outside.isError && outside.text.includes("not open to agents"),
    "namespace outside AGENT_NAMESPACES refused",
  );
  const longTtl = await tool(protocol, "create_repo", {
    namespace: NAMESPACE,
    name: "x",
    ttl: 604_801,
  });
  check(longTtl.isError && longTtl.text.includes("604800"), "token lifetime over 7 days refused");
  const template = await tool(protocol, "mint_token", {
    namespace: NAMESPACE,
    repo: "template",
    scope: "read",
  });
  check(template.isError, "the template name refused");

  // create_repo, then a real push and clone with the token it returned.
  const repo = `lfsx-test-mcp-${STAMP}-${short}`;
  const created = await tool(protocol, "create_repo", {
    namespace: NAMESPACE,
    name: repo,
    template: false,
  });
  if (
    !check(
      !created.isError && typeof created.json.token === "string",
      "create_repo (blank)",
      created.isError ? created.text : "",
    )
  ) {
    return null;
  }
  madeRepos.push(repo);
  check(created.json.expires_at !== undefined, "create_repo returned a token expiry");
  const expiresIn = Date.parse(String(created.json.expires_at)) - Date.now();
  check(
    expiresIn > 23 * 3_600_000 && expiresIn <= 24 * 3_600_000 + 60_000,
    "the token lasts one day by default",
  );
  pushAndCloneLfs(repo, String(created.json.remote), String(created.json.token));

  // mint, list, revoke a read token.
  const minted = await tool(protocol, "mint_token", {
    namespace: NAMESPACE,
    repo,
    scope: "read",
    ttl: 600,
  });
  check(
    !minted.isError && minted.json.scope === "read",
    "mint_token read, 10 minutes",
    minted.isError ? minted.text : "",
  );
  const tokenId = typeof minted.json.token_id === "string" ? minted.json.token_id : "";
  const readToken = typeof minted.json.token === "string" ? minted.json.token : "";
  await checkRepoRoute(protocol, repo, readToken);
  const before = await tool(protocol, "list_tokens", { namespace: NAMESPACE, repo });
  const stateOf = (answer: ToolAnswer) =>
    (answer.json.tokens as { id: string; state: string }[] | undefined)?.find(
      (t) => t.id === tokenId,
    )?.state;
  check(stateOf(before) === "active", "list_tokens shows it active");
  const revoked = await tool(protocol, "revoke_token", {
    namespace: NAMESPACE,
    repo,
    token_id: tokenId,
  });
  check(
    !revoked.isError && revoked.json.revoked === true,
    "revoke_token",
    revoked.isError ? revoked.text : "",
  );
  const after = await tool(protocol, "list_tokens", { namespace: NAMESPACE, repo });
  check(stateOf(after) === "revoked", "list_tokens shows it revoked");

  // fork_repo copies the LFS file; copy_from_parent can repeat it safely.
  const fork = `${repo}-fork`;
  const forked = await tool(protocol, "fork_repo", { namespace: NAMESPACE, repo, name: fork });
  if (
    check(
      !forked.isError && forked.json.objects_copied === 1,
      "fork_repo copied the LFS file",
      forked.isError ? forked.text : String(forked.json.objects_copied),
    )
  ) {
    madeRepos.push(fork);
  }
  const copied = await tool(protocol, "copy_from_parent", { namespace: NAMESPACE, repo: fork });
  check(
    !copied.isError && copied.json.parent === repo,
    "copy_from_parent (repeat)",
    copied.isError ? copied.text : "",
  );

  const status = await tool(protocol, "gc_status", { namespace: NAMESPACE });
  const found = (status.json.repos as { repo: string; exists: boolean }[] | undefined) ?? [];
  check(
    found.some((r) => r.repo === repo && r.exists),
    "gc_status lists the repo with LFS files",
  );

  // Before the first weekly run there is no report; either answer is a working tool.
  const last = await tool(protocol, "gc_last_report", { namespace: NAMESPACE });
  check(
    (!last.isError && Array.isArray(last.json.repos)) ||
      last.text.includes("no garbage collection report yet"),
    "gc_last_report answers",
    last.isError ? last.text : "a report was found",
  );
  return repo;
}

// The active token cap: mints pass while the repo has fewer than 5 active tokens (it
// starts with the write token from create_repo), and the next one is refused.
// The repo-token route, /mcp/<namespace>/<repo> (M7), with a read token for `repo`, which
// holds the one LFS file pushed above.
async function checkRepoRoute(protocol: Protocol, repo: string, readToken: string): Promise<void> {
  const path = `/mcp/${NAMESPACE}/${repo}`;
  const repoTool = async (name: string) => {
    const answer = await rpc(protocol, "tools/call", { name, arguments: {} }, readToken, path);
    const result = answer.result as
      | { content?: { text?: string }[]; isError?: boolean }
      | undefined;
    const text = result?.content?.[0]?.text ?? "";
    try {
      return result?.isError === true ? {} : (JSON.parse(text) as Record<string, unknown>);
    } catch {
      return {};
    }
  };
  const list = await rpc(protocol, "tools/list", {}, readToken, path);
  const names = ((list.result?.tools ?? []) as { name: string }[]).map((t) => t.name).sort();
  check(
    names.join() === "lfs_usage,repo_info,token_expiry",
    "repo route: tools/list is the three repo tools",
    names.join(),
  );
  const info = await repoTool("repo_info");
  check(info.name === repo && info.default_branch === "main", "repo route: repo_info");
  const expiry = await repoTool("token_expiry");
  check(
    Array.isArray(expiry.active_tokens) && typeof expiry.your_token_expires_at === "string",
    "repo route: token_expiry",
  );
  const usage = await repoTool("lfs_usage");
  check(usage.files === 1 && usage.complete === true, "repo route: lfs_usage counts the file");
  const agentTry = await rpc(protocol, "tools/list", {}, agentToken, path);
  check(agentTry.status === 401, "repo route refuses the agent token", String(agentTry.status));
  const otherRepo = await rpc(protocol, "tools/list", {}, readToken, `/mcp/${NAMESPACE}/template`);
  check(otherRepo.status === 403, "repo route refuses another repo", String(otherRepo.status));
}

async function checkTokenCap(repo: string): Promise<void> {
  say("active token cap (5 per repo)");
  const tokens = await tool("2025-11-25", "list_tokens", { namespace: NAMESPACE, repo });
  const active = ((tokens.json.tokens as { state: string }[] | undefined) ?? []).filter(
    (t) => t.state === "active",
  ).length;
  for (let count = active; count < 5; count++) {
    const minted = await tool("2025-11-25", "mint_token", {
      namespace: NAMESPACE,
      repo,
      scope: "read",
      ttl: 60,
    });
    if (!check(!minted.isError, `mint with ${count} active`, minted.isError ? minted.text : ""))
      return;
  }
  const refused = await tool("2025-11-25", "mint_token", {
    namespace: NAMESPACE,
    repo,
    scope: "read",
    ttl: 60,
  });
  check(
    refused.isError && refused.text.includes("active tokens"),
    "mint refused at 5 active tokens",
    refused.text,
  );
}

// The daily create cap: create blank repos until the namespace has 10 made in the last 24
// hours, then one more must be refused. The count includes repos made by anyone.
async function checkCreateCap(): Promise<void> {
  say("daily create cap (10 per namespace)");
  const listed = await admin("GET", `/admin/repos?namespace=${NAMESPACE}&limit=10`);
  const { repos } = (await listed.json()) as { repos: { created_at: string }[] };
  const recent = repos.filter((r) => Date.parse(r.created_at) > Date.now() - 86_400_000).length;
  for (let count = recent, n = 1; count < 10; count++, n++) {
    const name = `lfsx-test-mcp-${STAMP}-cap${n}`;
    const created = await tool("2026-07-28", "create_repo", {
      namespace: NAMESPACE,
      name,
      template: false,
      ttl: 60,
    });
    if (
      !check(
        !created.isError,
        `create with ${count} made today`,
        created.isError ? created.text : "",
      )
    )
      return;
    madeRepos.push(name);
  }
  const refused = await tool("2026-07-28", "create_repo", {
    namespace: NAMESPACE,
    name: `lfsx-test-mcp-${STAMP}-over`,
    template: false,
  });
  check(
    refused.isError && refused.text.includes("10 repos created"),
    "create refused at 10 made today",
    refused.text,
  );
  if (!refused.isError) madeRepos.push(`lfsx-test-mcp-${STAMP}-over`);
}

async function main(): Promise<void> {
  ({ agent: agentToken, admin: adminToken } = await loadSecrets());
  say(`hoard ${PROXY}, namespace ${NAMESPACE}`);
  if (!(await ensureNamespace())) return;
  try {
    const repos: string[] = [];
    for (const protocol of PROTOCOLS) {
      const repo = await runProtocol(protocol);
      if (repo) repos.push(repo);
    }
    if (RUN_CAPS && repos[0]) {
      await checkTokenCap(repos[0]);
      await checkCreateCap();
    }
  } finally {
    await cleanUp();
    rmSync(WORK, { recursive: true, force: true });
  }
}

await main();
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
