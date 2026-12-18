// Small display helpers for the repository browser. Plain functions with no Svelte in
// them, so the unit tests can run them in Node.

const KB = 1024;
export const MB = 1024 * KB;

// Files above this size are not fetched for the viewer. The SDK refuses them with a 413
// when the cap is passed (README of the SDK: reads are uncapped unless asked), so a huge
// file never reaches the browser.
export const MAX_PREVIEW_BYTES = 1 * MB;

const SHORT_HASH_LENGTH = 7;

export function shortHash(hash: string): string {
  return hash.slice(0, SHORT_HASH_LENGTH);
}

// A commit message's first line, the part a log shows.
export function commitSubject(message: string): string {
  return message.split("\n", 1)[0] ?? "";
}

export function formatBytes(bytes: number): string {
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)} MB`;
  if (bytes >= KB) return `${(bytes / KB).toFixed(1)} KB`;
  return `${bytes} B`;
}

// The branch picker keeps full ref names so a tag with the same name as a branch cannot
// stand in for it (SDK llms.txt: refs). "HEAD" means the repo's default branch.
export const DEFAULT_REF = "HEAD";
const BRANCH_PREFIX = "refs/heads/";
const TAG_PREFIX = "refs/tags/";

export function branchRef(name: string): string {
  return `${BRANCH_PREFIX}${name}`;
}

export function tagRef(name: string): string {
  return `${TAG_PREFIX}${name}`;
}

export function refLabel(ref: string): string {
  if (ref.startsWith(BRANCH_PREFIX)) return ref.slice(BRANCH_PREFIX.length);
  if (ref.startsWith(TAG_PREFIX)) return `${ref.slice(TAG_PREFIX.length)} (tag)`;
  return ref === DEFAULT_REF ? "default branch" : shortHash(ref);
}

interface Crumb {
  name: string;
  path: string;
}

// "src/lib/a.ts" becomes src, src/lib, src/lib/a.ts, so each part can link to its folder.
export function breadcrumbs(path: string): Crumb[] {
  const parts = path.split("/").filter((part) => part !== "");
  return parts.map((name, index) => ({ name, path: parts.slice(0, index + 1).join("/") }));
}

export function joinPath(folder: string, name: string): string {
  return folder === "" ? name : `${folder}/${name}`;
}

// Folders first, then files, each in name order, like most code browsers.
export function sortEntries<T extends { name: string; type: string }>(entries: readonly T[]): T[] {
  const isFolder = (entry: T) => entry.type === "tree";
  return [...entries].sort(
    (a, b) => Number(isFolder(b)) - Number(isFolder(a)) || a.name.localeCompare(b.name),
  );
}

type FileView =
  | { kind: "text"; text: string; size: number }
  | { kind: "binary"; size: number }
  | { kind: "too-large"; limit: number };

// Decides what the file viewer shows. The SDK answers a file over the byte cap with an
// error whose status is 413, and marks binary files itself.
export function describeFile(
  result: { isBinary: boolean; size: number; file: { contents: string } } | undefined,
  error: { status?: number } | null,
): FileView | undefined {
  if (error?.status === 413) return { kind: "too-large", limit: MAX_PREVIEW_BYTES };
  if (!result) return undefined;
  if (result.isBinary) return { kind: "binary", size: result.size };
  return { kind: "text", text: result.file.contents, size: result.size };
}

// The links of the browser. Query strings keep the page a single route per repo.
export interface RepoLocation {
  ref?: string;
  path?: string;
  // True when `path` names a file. The tree read refuses a file path, so the link says so.
  isFile?: boolean;
  tab?: "files" | "commits";
  commit?: string;
}

export function repoHref(namespace: string, repo: string, location: RepoLocation = {}): string {
  const query = new URLSearchParams();
  if (location.ref && location.ref !== DEFAULT_REF) query.set("ref", location.ref);
  if (location.path) query.set("path", location.path);
  if (location.path && location.isFile) query.set("file", "1");
  if (location.tab && location.tab !== "files") query.set("tab", location.tab);
  if (location.commit) query.set("commit", location.commit);
  const base = `/browse/${encodeURIComponent(namespace)}/${encodeURIComponent(repo)}`;
  const text = query.toString();
  return text === "" ? base : `${base}?${text}`;
}

export function parseLocation(query: URLSearchParams): Required<RepoLocation> {
  return {
    ref: query.get("ref") || DEFAULT_REF,
    path: query.get("path") ?? "",
    isFile: query.get("file") === "1",
    tab: query.get("tab") === "commits" ? "commits" : "files",
    commit: query.get("commit") ?? "",
  };
}

// An ISO time as a plain date. Falls back to the original text when it cannot be read.
export function formatDate(iso: string): string {
  const time = new Date(iso);
  return Number.isNaN(time.getTime()) ? iso : time.toISOString().slice(0, 10);
}

type PatchLineKind = "added" | "removed" | "hunk" | "header" | "context";

interface PatchLine {
  kind: PatchLineKind;
  text: string;
}

// Sorts the lines of a unified diff so the page can colour them. `+++` and `---` are file
// headers, not changes, and must be checked before `+` and `-`.
export function patchLines(patch: string): PatchLine[] {
  return patch.split("\n").map((text) => ({ kind: patchLineKind(text), text }));
}

function patchLineKind(text: string): PatchLineKind {
  if (text.startsWith("+++") || text.startsWith("---") || text.startsWith("diff ")) return "header";
  if (text.startsWith("@@")) return "hunk";
  if (text.startsWith("+")) return "added";
  if (text.startsWith("-")) return "removed";
  return "context";
}
