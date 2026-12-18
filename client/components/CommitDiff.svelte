<script lang="ts">
  import type { ArtifactsBrowser } from "../artifacts.ts";
  import { commitSubject, formatDate, patchLines, repoHref, shortHash } from "../format.ts";
  import { useQuery } from "../query.svelte.ts";
  import QueryStatus from "./QueryStatus.svelte";

  let {
    browser,
    namespace,
    repo,
    gitRef,
    hash,
  }: {
    browser: ArtifactsBrowser;
    namespace: string;
    repo: string;
    gitRef: string;
    hash: string;
  } = $props();

  // The SDK caps a diff by file count and size and says so in `truncated`, `omittedFiles`
  // and each file's `kind`; this view shows those notes rather than hiding them.
  // Each shown file costs about two blob reads against the account's REST limit (measured:
  // a 75 file commit made 156 reads), so the viewer asks for 25 files, not the SDK's 300.
  const MAX_DIFF_FILES = 25;
  const diff = useQuery(() => browser, (queries) =>
    queries.commitDiff(namespace, repo, hash, { maxFiles: MAX_DIFF_FILES }),
  );
</script>

<p>
  <a href={repoHref(namespace, repo, { ref: gitRef, tab: "commits" })}>← Back to the commit log</a>
</p>

<QueryStatus query={diff} />

{#if diff.data}
  <h2>{commitSubject(diff.data.commit.message)}</h2>
  <p class="muted">
    {diff.data.commit.author.name} · {formatDate(diff.data.commit.authoredAt)} ·
    <code>{shortHash(diff.data.commit.hash)}</code>
  </p>
  <p>
    {diff.data.stats.filesChanged} files shown,
    <span class="added">+{diff.data.stats.additions}</span>
    <span class="removed">−{diff.data.stats.deletions}</span>
  </p>
  {#if diff.data.truncated}
    <p class="notice">
      This commit changed more than the viewer shows: {diff.data.omittedFiles} more files are left out, and the counts above cover only the files shown.
    </p>
  {/if}

  {#each diff.data.files as file (file.path)}
    <section>
      <h3>{file.path} <span class="muted">{file.status}</span></h3>
      {#if file.kind === "binary"}
        <p class="notice">Binary file, so no text diff.</p>
      {:else if file.kind === "too_large"}
        <p class="notice">This file is too large to show a diff.</p>
      {:else}
        <pre>{#each patchLines(file.patch) as line, index (index)}<span class={line.kind}>{line.text}
</span>{/each}</pre>
      {/if}
    </section>
  {/each}
{/if}

<style>
  pre {
    overflow: auto;
    padding: 0.5rem;
    background: #f6f6f6;
    border: 1px solid #ddd;
  }
  .added {
    color: #1a7f37;
  }
  .removed {
    color: #b00020;
  }
  span.added,
  span.removed,
  span.hunk,
  span.header {
    display: inline;
  }
  pre .added {
    background: #e6ffec;
  }
  pre .removed {
    background: #ffebe9;
  }
  pre .hunk {
    color: #0550ae;
  }
  pre .header {
    font-weight: bold;
  }
  .muted {
    color: #666;
    font-size: 0.85em;
  }
  .notice {
    padding: 0.5rem;
    background: #fff8e1;
    border: 1px solid #f0d58a;
  }
</style>
