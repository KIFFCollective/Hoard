// An in-memory stand-in for the parts of the R2 S3 API that hoard uses (list with prefix,
// delimiter, start-after and paging; HEAD; copy; DELETE), installed as the global fetch.
// The tests of garbage collection need real object state, not canned answers.

import { vi } from "vite-plus/test";

export interface FakeObject {
  size: number;
  lastModified: Date;
}

export class FakeR2 {
  readonly objects = new Map<string, FakeObject>();
  // Bodies of objects written with a plain PUT (small JSON documents), by key.
  readonly bodies = new Map<string, string>();
  // Every request as "METHOD key" (listing as "LIST prefix"), in order.
  readonly log: string[] = [];
  // Requests matching this predicate answer 500-class failures, as 403 so aws4fetch does
  // not retry with backoff.
  failWhen: ((method: string, key: string) => boolean) | null = null;
  // Runs just before a HEAD is answered, so a test can change the world between the
  // listing and the sweep's second look.
  beforeHead: ((key: string) => void) | null = null;
  pageSize = 1000;

  constructor(private readonly bucket: string) {}

  put(key: string, daysOld: number, now: Date, size = 10) {
    this.objects.set(key, { size, lastModified: new Date(now.getTime() - daysOld * 86_400_000) });
  }

  install(): void {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        return this.handle(request);
      }),
    );
  }

  // Answers for any request that is not to R2 (for example the Artifacts REST API).
  other: ((request: Request) => Response) | null = null;

  private async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (!url.hostname.endsWith("r2.cloudflarestorage.com")) {
      return this.other ? this.other(request) : new Response("unexpected request", { status: 500 });
    }
    const key = decodeURIComponent(url.pathname.replace(`/${this.bucket}`, "").replace(/^\//, ""));
    const method = request.method;
    if (method === "GET" && key === "") return this.list(url);

    this.log.push(`${method} ${key}`);
    if (this.failWhen?.(method, key)) return new Response("", { status: 403 });
    if (method === "HEAD") {
      this.beforeHead?.(key);
      const object = this.objects.get(key);
      if (!object) return new Response(null, { status: 404 });
      return new Response(null, {
        headers: {
          "content-length": String(object.size),
          "last-modified": object.lastModified.toUTCString(),
        },
      });
    }
    if (method === "DELETE") {
      this.objects.delete(key);
      return new Response(null, { status: 204 });
    }
    if (method === "GET") {
      const body = this.bodies.get(key);
      return body === undefined
        ? new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 })
        : new Response(body);
    }
    if (method === "PUT") {
      const source = request.headers.get("x-amz-copy-source");
      if (!source) {
        const body = await request.text();
        this.bodies.set(key, body);
        this.objects.set(key, { size: body.length, lastModified: this.copyTime });
        return new Response("");
      }
      const from = this.objects.get(source.replace(`${this.bucket}/`, ""));
      if (!from) return new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
      // A copy is a new write: LastModified is now (FINDINGS B8).
      this.objects.set(key, { size: from.size, lastModified: this.copyTime });
      return new Response("<CopyObjectResult/>");
    }
    return new Response("", { status: 405 });
  }

  // What a copy stamps as LastModified. Tests set it to their own "now".
  copyTime = new Date();

  private list(url: URL): Response {
    const prefix = url.searchParams.get("prefix") ?? "";
    const delimiter = url.searchParams.get("delimiter");
    const startAfter =
      url.searchParams.get("start-after") ?? url.searchParams.get("continuation-token") ?? "";
    this.log.push(`LIST ${prefix}`);
    const keys = [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
    const prefixes = new Set<string>();
    const direct: string[] = [];
    for (const k of keys) {
      const rest = k.slice(prefix.length);
      if (delimiter && rest.includes(delimiter)) {
        prefixes.add(prefix + rest.slice(0, rest.indexOf(delimiter) + 1));
      } else {
        direct.push(k);
      }
    }
    const afterStart = direct.filter((k) => k > startAfter);
    const page = afterStart.slice(0, this.pageSize);
    const truncated = afterStart.length > page.length;
    const contents = page
      .map((k) => {
        const o = this.objects.get(k)!;
        return `<Contents><Key>${k}</Key><Size>${o.size}</Size><LastModified>${o.lastModified.toISOString()}</LastModified></Contents>`;
      })
      .join("");
    const common = [...prefixes]
      .filter((p) => p > startAfter || !startAfter)
      .map((p) => `<CommonPrefixes><Prefix>${p}</Prefix></CommonPrefixes>`)
      .join("");
    const next = truncated ? `<NextContinuationToken>${page.at(-1)}</NextContinuationToken>` : "";
    return new Response(
      `<?xml version="1.0"?><ListBucketResult><Prefix>${prefix}</Prefix>${contents}${common}` +
        `<IsTruncated>${truncated}</IsTruncated>${next}</ListBucketResult>`,
    );
  }
}
