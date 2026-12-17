<script lang="ts">
  import { getArtifactsBrowser } from "../../client/artifacts.ts";
  import RepoList from "../../client/components/RepoList.svelte";
  import type { Props } from "./index.server";

  let { namespace }: Props = $props();
</script>

<svelte:head>
  <title>Repositories · hoard</title>
</svelte:head>

<h1>Repositories</h1>

{#await getArtifactsBrowser() then browser}
  <RepoList {browser} {namespace} />
{/await}
