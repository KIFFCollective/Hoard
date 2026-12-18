// A small Svelte 5 adapter over the Artifacts SDK's query store (`@cloudflare/artifacts/store`).
//
// The store is framework-free: it caches reads, shares one request between callers, and
// aborts a read when nobody listens. This file only connects it to runes. Call
// `useQuery` while a component is being set up, because it uses `$effect`.

import type {
  ArtifactsPagedQuery,
  ArtifactsQuery,
  ArtifactsQuerySnapshot,
} from "@cloudflare/artifacts/store";
import type { ArtifactsBrowser } from "./artifacts.ts";

export interface QueryResult<T> {
  readonly data: T | undefined;
  readonly error: ArtifactsQuerySnapshot<T>["error"];
  readonly isFetching: boolean;
  /** Reads again from Artifacts and replaces the cached data. */
  refetch(): void;
  /** Reads the next page of a paged query such as the commit log. */
  loadMore(): void;
}

const NOTHING_YET: ArtifactsQuerySnapshot<never> = {
  data: undefined,
  error: null,
  isFetching: false,
  version: 0,
};

// `buildQuery` runs inside an effect, so a query built from props or other runes is
// replaced when they change. Return undefined to wait (for example until a ref is known).
// The browser is passed as a function so the component's prop is read inside the effect,
// where Svelte tracks it, and not once while the component is set up.
export function useQuery<T>(
  getBrowser: () => ArtifactsBrowser,
  buildQuery: (
    queries: ArtifactsBrowser["queries"],
  ) => ArtifactsQuery<T> | ArtifactsPagedQuery<T> | undefined,
): QueryResult<T> {
  // `.raw` because the store hands out a new snapshot object on every change.
  let snapshot = $state.raw<ArtifactsQuerySnapshot<T>>(NOTHING_YET);
  let current: ArtifactsQuery<T> | undefined;
  let currentStore: ArtifactsBrowser["store"] | undefined;

  $effect(() => {
    const { store, queries } = getBrowser();
    const query = buildQuery(queries);
    current = query;
    currentStore = store;
    if (!query) {
      snapshot = NOTHING_YET;
      return;
    }
    let lastVersion: number | undefined;
    const update = () => {
      const latest = store.getSnapshot<T>(query.key);
      // The first run and every invalidation bump the version: read again. `ensure` does
      // nothing when the key already has data.
      if (latest.version !== lastVersion) {
        lastVersion = latest.version;
        store.ensure(query);
      }
      snapshot = store.getSnapshot<T>(query.key);
    };
    // Subscribe before reading: the read belongs to a subscriber, so leaving aborts it.
    const unsubscribe = store.subscribe(query.key, update);
    update();
    return unsubscribe;
  });

  return {
    get data() {
      return snapshot.data;
    },
    get error() {
      return snapshot.error;
    },
    get isFetching() {
      return snapshot.isFetching;
    },
    refetch() {
      if (current && currentStore)
        void currentStore.fetch(current, { force: true }).catch(() => {});
    },
    loadMore() {
      if (current && currentStore) void currentStore.loadMore(current as ArtifactsPagedQuery<T>);
    },
  };
}
