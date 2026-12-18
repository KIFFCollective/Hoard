<script lang="ts">
  import type { ArtifactsBrowser } from "../artifacts.ts";
  import { breadcrumbs, joinPath, repoHref, sortEntries } from "../format.ts";
  import { useQuery } from "../query.svelte.ts";
  import QueryStatus from "./QueryStatus.svelte";

  // One folder at a time. The SDK's whole-tree read is capped and costs one request per
  // folder, so a browser reads only the folder that is open.
  let {
    browser,
    namespace,
    repo,
    gitRef,
    path,
  }: { browser: ArtifactsBrowser; namespace: string; repo: string; gitRef: string; path: string } =
    $props();

  const tree = useQuery(() => browser, (queries) =>
    queries.tree(namespace, repo, { ref: gitRef, path }),
  );
  const entries = $derived(tree.data ? sortEntries(tree.data) : []);
</script>

<nav aria-label="Folder path">
  <a href={repoHref(namespace, repo, { ref: gitRef })}>{repo}</a>
  {#each breadcrumbs(path) as crumb (crumb.path)}
    / <a href={repoHref(namespace, repo, { ref: gitRef, path: crumb.path })}>{crumb.name}</a>
  {/each}
</nav>

<QueryStatus query={tree} />

{#if tree.data}
  {#if entries.length === 0}
    <p class="muted">This folder is empty.</p>
  {/if}
  <ul>
    {#each entries as entry (entry.name)}
      {@const isFolder = entry.type === "tree"}
      <li>
        <a
          href={repoHref(namespace, repo, {
            ref: gitRef,
            path: joinPath(path, entry.name),
            isFile: !isFolder,
          })}
        >
          {isFolder ? "📁" : "📄"} {entry.name}
        </a>
      </li>
    {/each}
  </ul>
{/if}

<style>
  ul {
    list-style: none;
    padding: 0;
  }
  li {
    padding: 0.2rem 0;
  }
  .muted {
    color: #666;
  }
</style>
