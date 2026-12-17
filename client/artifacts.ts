// The browser's one connection to the Artifacts SDK: a client that talks to this Worker's
// /api/artifacts proxy, and the framework-free query store from `@cloudflare/artifacts/store`.
// The browser never holds an Artifacts token; the proxy does (server/services/browse.ts).

import { createArtifactsClient } from "@cloudflare/artifacts";
import type { ArtifactsClient } from "@cloudflare/artifacts";
import { createArtifactsQueries, createArtifactsStore } from "@cloudflare/artifacts/store";
import type { ArtifactsStore } from "@cloudflare/artifacts/store";
import { BROWSE_API_PATH } from "../server/services/browse-path.ts";

export interface ArtifactsBrowser {
  client: ArtifactsClient;
  store: ArtifactsStore;
  queries: ReturnType<typeof createArtifactsQueries>;
}

// Adding `?mock` to a page address in the dev server swaps the proxy for the SDK's
// in-memory sample data, so the UI can be tried with no account. The choice is kept in
// sessionStorage because links inside the app do not carry the query string. The import is
// behind `import.meta.env.DEV`, so a production build leaves the mock out.
const MOCK_FLAG = "hoard-browse-mock";

function wantsMock(location: Location): boolean {
  if (new URLSearchParams(location.search).has("mock")) sessionStorage.setItem(MOCK_FLAG, "1");
  return sessionStorage.getItem(MOCK_FLAG) === "1";
}

async function transportFor(location: Location) {
  if (import.meta.env.DEV && wantsMock(location)) {
    const { createMockArtifactsTransport } = await import("@cloudflare/artifacts/mock");
    return createMockArtifactsTransport();
  }
  return undefined;
}

// `fetch` refuses a relative URL when the page address carries a user name and password
// (https://user:pass@host/browse), so the API address is built from the origin alone. The
// browser still sends the cached sign-in because it is the same origin.
function apiBaseUrl(location: Location): string {
  return `${location.origin}${BROWSE_API_PATH}`;
}

let browser: Promise<ArtifactsBrowser> | undefined;

// One store per page load: reads are shared between components and aborted when no
// component needs them. Pages are client-only, so this never runs on the server.
export function getArtifactsBrowser(): Promise<ArtifactsBrowser> {
  browser ??= (async () => {
    const transport = await transportFor(window.location);
    const client = createArtifactsClient(
      transport ? { transport } : { baseUrl: apiBaseUrl(window.location) },
    );
    return {
      client,
      store: createArtifactsStore({ client }),
      queries: createArtifactsQueries(client),
    };
  })();
  return browser;
}
