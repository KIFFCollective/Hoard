// B7 probe: after DELETE /repos/:name answers 202, how long does the Git endpoint keep
// serving the repo to an existing token? (FINDINGS B7.) Creates one throwaway repo
// `lfsx-test-b7-lag-<time>`, deletes it, then polls info/refs every 5 seconds for up to
// 3 minutes. Tokens are never printed.
//
//   node --env-file=.env scripts/b7-delete-lag.ts

export {}; // a module, so top-level await works

const accountId = process.env.ACCOUNT_ID ?? "";
const namespace = process.env.ARTIFACTS_NAMESPACE ?? "";
const apiToken = process.env.ARTIFACTS_API_TOKEN ?? "";
const api = `https://api.cloudflare.com/client/v4/accounts/${accountId}/artifacts/namespaces/${namespace}`;
const name = `lfsx-test-b7-lag-${Math.floor(Date.now() / 1000)}`;
const auth = { authorization: `Bearer ${apiToken}`, "content-type": "application/json" };

const created = await fetch(`${api}/repos`, {
  method: "POST",
  headers: auth,
  body: JSON.stringify({ name }),
});
const { result } = (await created.json()) as { result: { token: string; remote: string } };
console.log(`create ${name}: ${created.status}`);

async function infoRefs(service: string): Promise<number> {
  const response = await fetch(`${result.remote}/info/refs?service=${service}`, {
    headers: { authorization: `Bearer ${result.token}` },
  });
  await response.body?.cancel();
  return response.status;
}

console.log(`before delete: upload-pack ${await infoRefs("git-upload-pack")}`);
const deleted = await fetch(`${api}/repos/${name}`, { method: "DELETE", headers: auth });
const deletedAt = Date.now();
console.log(`delete: ${deleted.status}`);

for (let i = 0; i <= 36; i++) {
  const seconds = Math.round((Date.now() - deletedAt) / 1000);
  const meta = await fetch(`${api}/repos/${name}`, { headers: auth });
  await meta.body?.cancel();
  const upload = await infoRefs("git-upload-pack");
  const receive = await infoRefs("git-receive-pack");
  console.log(
    `+${seconds}s  REST get ${meta.status}  upload-pack ${upload}  receive-pack ${receive}`,
  );
  if (upload !== 200 && receive !== 200) break;
  await new Promise((resolve) => setTimeout(resolve, 5000));
}
