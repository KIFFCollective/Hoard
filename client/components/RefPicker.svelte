<script lang="ts">
  import type { ArtifactRefs } from "@cloudflare/artifacts";
  import { branchRef, DEFAULT_REF, tagRef } from "../format.ts";

  // Branches and tags in one list. The value is a full ref name, so a tag called "main"
  // cannot be mistaken for the branch "main". "HEAD" is the repo's default branch.
  let {
    refs,
    selected,
    onselect,
  }: { refs: ArtifactRefs | undefined; selected: string; onselect: (ref: string) => void } =
    $props();
</script>

<label>
  Ref
  <select value={selected} onchange={(event) => onselect(event.currentTarget.value)}>
    <option value={DEFAULT_REF}>default branch{refs?.defaultBranch ? ` (${refs.defaultBranch})` : ""}</option>
    {#if refs}
      <optgroup label="Branches">
        {#each refs.branches as branch (branch.name)}
          <option value={branchRef(branch.name)}>{branch.name}</option>
        {/each}
      </optgroup>
      {#if refs.tags.length > 0}
        <optgroup label="Tags">
          {#each refs.tags as tag (tag.name)}
            <option value={tagRef(tag.name)}>{tag.name}</option>
          {/each}
        </optgroup>
      {/if}
    {/if}
  </select>
</label>
