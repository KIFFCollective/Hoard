<script lang="ts">
  import { BROWSE_API_PATH } from "../../server/services/browse-path.ts";
  import type { ArtifactsBrowser } from "../artifacts.ts";
  import {
    breadcrumbs,
    describeFile,
    formatBytes,
    MAX_PREVIEW_BYTES,
    repoHref,
  } from "../format.ts";
  import { useQuery } from "../query.svelte.ts";
  import QueryStatus from "./QueryStatus.svelte";

  let {
    browser,
    namespace,
    repo,
    gitRef,
    path,
  }: { browser: ArtifactsBrowser; namespace: string; repo: string; gitRef: string; path: string } =
    $props();

  const file = useQuery(() => browser, (queries) =>
    queries.file(namespace, repo, { ref: gitRef, path, maxBytes: MAX_PREVIEW_BYTES }),
  );
  const view = $derived(describeFile(file.data, file.error));
  const folders = $derived(breadcrumbs(path).slice(0, -1));
  // The raw route needs the ref's slashes encoded (SDK docs, artifacts-api.md).
  const rawHref = $derived(
    `${BROWSE_API_PATH}/namespaces/${encodeURIComponent(namespace)}/repos/${encodeURIComponent(repo)}/raw/${encodeURIComponent(gitRef)}/${path.split("/").map(encodeURIComponent).join("/")}`,
  );
</script>

<nav aria-label="File path">
  <a href={repoHref(namespace, repo, { ref: gitRef })}>{repo}</a>
  {#each folders as crumb (crumb.path)}
    / <a href={repoHref(namespace, repo, { ref: gitRef, path: crumb.path })}>{crumb.name}</a>
  {/each}
  / <strong>{path.split("/").at(-1)}</strong>
</nav>

{#if view?.kind !== "too-large"}
  <QueryStatus query={file} />
{/if}

{#if view?.kind === "text"}
  <p class="muted">{formatBytes(view.size)} · <a href={rawHref}>Raw</a></p>
  <pre>{view.text}</pre>
{:else if view?.kind === "binary"}
  <p class="notice">
    This is a binary file ({formatBytes(view.size)}), so it is not shown.
    <a href={rawHref}>Download the raw file</a>.
  </p>
{:else if view?.kind === "too-large"}
  <p class="notice">
    This file is larger than {formatBytes(view.limit)}, so it is not shown here.
    <a href={rawHref}>Open the raw file</a>.
  </p>
{/if}

<style>
  pre {
    overflow: auto;
    padding: 0.75rem;
    background: #f6f6f6;
    border: 1px solid #ddd;
    tab-size: 4;
  }
  .muted {
    color: #666;
  }
  .notice {
    padding: 0.75rem;
    background: #fff8e1;
    border: 1px solid #f0d58a;
  }
</style>
