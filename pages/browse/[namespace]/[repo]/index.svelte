<script lang="ts">
  import { getArtifactsBrowser } from "../../../../client/artifacts.ts";
  import RepoView from "../../../../client/components/RepoView.svelte";
  import type { Props } from "./index.server";

  let { namespace, repo, location }: Props = $props();
</script>

<svelte:head>
  <title>{namespace}/{repo} · hoard</title>
</svelte:head>

{#await getArtifactsBrowser() then browser}
  <RepoView {browser} {namespace} {repo} {location} />
{/await}
