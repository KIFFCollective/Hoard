<script lang="ts">
  import type { QueryResult } from "../query.svelte.ts";

  // Shows what a read is doing, so each view only renders its data. A failed refetch keeps
  // the old data (the SDK sets both), so the error is shown next to it, not instead of it.
  let { query }: { query: QueryResult<unknown> } = $props();
</script>

{#if query.error}
  <p class="error" role="alert">
    {query.error.message}{query.error.status ? ` (${query.error.status})` : ""}
    <button type="button" onclick={() => query.refetch()}>Try again</button>
  </p>
{:else if query.isFetching && query.data === undefined}
  <p class="muted">Loading…</p>
{/if}

<style>
  .error {
    color: #b00020;
  }
  .muted {
    color: #666;
  }
</style>
