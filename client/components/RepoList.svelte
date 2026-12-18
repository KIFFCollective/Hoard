<script lang="ts">
  import type { ArtifactsBrowser } from "../artifacts.ts";
  import { formatDate, repoHref } from "../format.ts";
  import { useQuery } from "../query.svelte.ts";
  import QueryStatus from "./QueryStatus.svelte";

  const REPOS_PER_PAGE = 100;

  // `namespace` is the one in the address; without one the first namespace is shown.
  let { browser, namespace }: { browser: ArtifactsBrowser; namespace: string } = $props();

  const namespaces = useQuery(() => browser, (queries) => queries.namespaces());
  const chosen = $derived(namespace || namespaces.data?.items[0]?.namespace || "");
  const repos = useQuery(() => browser, (queries) =>
    chosen
      ? queries.repos(chosen, { limit: REPOS_PER_PAGE, sort: "name" })
      : undefined,
  );
</script>

<QueryStatus query={namespaces} />

{#if namespaces.data}
  <form method="get">
    <label>
      Namespace
      <select name="namespace" value={chosen} onchange={(event) => event.currentTarget.form?.submit()}>
        {#each namespaces.data.items as item (item.namespace)}
          <option value={item.namespace}>{item.namespace}</option>
        {/each}
      </select>
    </label>
  </form>
{/if}

<QueryStatus query={repos} />

{#if repos.data}
  {#if repos.data.items.length === 0}
    <p class="muted">No repositories in this namespace.</p>
  {/if}
  <ul>
    {#each repos.data.items as item (item.id)}
      <li>
        <a href={repoHref(chosen, item.name)}>{item.name}</a>
        <span class="muted">
          {item.description ?? ""}
          {item.last_push_at ? ` · last push ${formatDate(item.last_push_at)}` : " · no pushes yet"}
        </span>
      </li>
    {/each}
  </ul>
  {#if repos.data.hasMore}
    <p class="muted">Showing the first {REPOS_PER_PAGE} repositories.</p>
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
    color: #666;
    font-size: 0.85em;
  }
</style>
