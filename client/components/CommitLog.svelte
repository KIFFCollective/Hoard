<script lang="ts">
  import type { ArtifactsBrowser } from "../artifacts.ts";
  import { commitSubject, formatDate, repoHref, shortHash } from "../format.ts";
  import { useQuery } from "../query.svelte.ts";
  import QueryStatus from "./QueryStatus.svelte";

  const COMMITS_PER_PAGE = 30;

  let {
    browser,
    namespace,
    repo,
    gitRef,
  }: { browser: ArtifactsBrowser; namespace: string; repo: string; gitRef: string } = $props();

  const log = useQuery(() => browser, (queries) =>
    queries.commits(namespace, repo, { ref: gitRef, limit: COMMITS_PER_PAGE }),
  );
</script>

<QueryStatus query={log} />

{#if log.data}
  {#if log.data.items.length === 0}
    <p class="muted">No commits yet.</p>
  {/if}
  <ul>
    {#each log.data.items as commit (commit.hash)}
      <li>
        <a href={repoHref(namespace, repo, { ref: gitRef, commit: commit.hash })}>
          {commitSubject(commit.message)}
        </a>
        <span class="muted">
          {commit.author.name} · {formatDate(commit.authoredAt)} ·
          <code>{shortHash(commit.hash)}</code>
        </span>
      </li>
    {/each}
  </ul>
  {#if log.data.hasMore}
    <button type="button" disabled={log.isFetching} onclick={() => log.loadMore()}>
      Load older commits
    </button>
  {/if}
{/if}

<style>
  ul {
    list-style: none;
    padding: 0;
  }
  li {
    padding: 0.4rem 0;
    border-bottom: 1px solid #eee;
  }
  .muted {
    display: block;
    color: #666;
    font-size: 0.85em;
  }
</style>
