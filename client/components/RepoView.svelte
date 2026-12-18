<script lang="ts">
  import type { ArtifactsBrowser } from "../artifacts.ts";
  import { repoHref, type RepoLocation } from "../format.ts";
  import { useQuery } from "../query.svelte.ts";
  import CommitDiff from "./CommitDiff.svelte";
  import CommitLog from "./CommitLog.svelte";
  import FileTree from "./FileTree.svelte";
  import FileViewer from "./FileViewer.svelte";
  import QueryStatus from "./QueryStatus.svelte";
  import RefPicker from "./RefPicker.svelte";

  let {
    browser,
    namespace,
    repo,
    location,
  }: {
    browser: ArtifactsBrowser;
    namespace: string;
    repo: string;
    location: Required<RepoLocation>;
  } = $props();

  const refs = useQuery(() => browser, (queries) => queries.refs(namespace, repo));

  // The picker keeps the open folder only on the Files tab; a new ref starts at the root.
  function pickRef(ref: string) {
    window.location.assign(repoHref(namespace, repo, { ref, tab: location.tab }));
  }
</script>

<header>
  <a href={`/browse?namespace=${encodeURIComponent(namespace)}`}>← {namespace}</a>
  <h1>{repo}</h1>
  <RefPicker refs={refs.data} selected={location.ref} onselect={pickRef} />
  <nav aria-label="Views">
    <a
      aria-current={location.tab === "files" ? "page" : undefined}
      href={repoHref(namespace, repo, { ref: location.ref })}>Files</a
    >
    <a
      aria-current={location.tab === "commits" ? "page" : undefined}
      href={repoHref(namespace, repo, { ref: location.ref, tab: "commits" })}>Commits</a
    >
  </nav>
</header>

<QueryStatus query={refs} />

{#if location.commit}
  <CommitDiff {browser} {namespace} {repo} gitRef={location.ref} hash={location.commit} />
{:else if location.tab === "commits"}
  <CommitLog {browser} {namespace} {repo} gitRef={location.ref} />
{:else if location.isFile}
  <FileViewer {browser} {namespace} {repo} gitRef={location.ref} path={location.path} />
{:else}
  <FileTree {browser} {namespace} {repo} gitRef={location.ref} path={location.path} />
{/if}

<style>
  header {
    margin-bottom: 1rem;
  }
  nav a {
    margin-right: 1rem;
  }
  nav a[aria-current="page"] {
    font-weight: bold;
  }
</style>
