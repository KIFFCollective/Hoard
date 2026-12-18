// The landing page served at "/". One static HTML document with inline CSS: no script,
// no external request, no analytics, so it works without JavaScript and loads in one
// round trip. Every claim here is backed by README.md, docs/SPEC.md or docs/archive/FINDINGS.md.
// When behavior changes, change the README first and then this page.

const REPO_URL = "https://github.com/KIFFCollective/Hoard";
const KIFF_URL = "https://kiff.website";

const STYLE = `
:root{color-scheme:light dark;--bg:#fcfcfc;--fg:#1c1c1c;--muted:#5c5c5c;--card:#fff;--line:#e6e6e6;
--brand:#2f3a4d;--tint:#f3f4f6;--code:#f2f2f2;--ok:#1d5b43;--warn:#8a4b0f;
--sans:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
--mono:ui-monospace,"Cascadia Code","Source Code Pro",Menlo,Consolas,monospace}
@media(prefers-color-scheme:dark){:root{--bg:#141414;--fg:#ececec;--muted:#a3a3a3;--card:#1b1b1b;
--line:#2c2c2c;--brand:#aab8d0;--tint:#1f2227;--code:#222;--ok:#7fd3ae;--warn:#e8a867}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:1rem/1.6 var(--sans)}
a{color:var(--brand);text-underline-offset:.15em}
a:focus-visible,summary:focus-visible{outline:2px solid var(--brand);outline-offset:3px;border-radius:2px}
.skip{position:absolute;left:-999px;top:0;background:var(--card);padding:.5rem 1rem}
.skip:focus{left:.5rem;top:.5rem;z-index:2}
header,main,footer{max-width:46rem;margin:0 auto;padding:0 1.25rem}
header{display:flex;justify-content:space-between;align-items:baseline;gap:1rem;flex-wrap:wrap;
padding-top:1.25rem;padding-bottom:1.25rem;border-bottom:1px solid var(--line)}
header strong{font-size:1.125rem;letter-spacing:.01em}
nav{display:flex;gap:1.25rem;flex-wrap:wrap}
h1{font-size:clamp(1.75rem,5vw,2.4rem);line-height:1.2;margin:2.5rem 0 1rem}
h2{font-size:1.4rem;line-height:1.3;margin:1.5rem 0 .75rem}
h3{font-size:1.05rem;margin:1.5rem 0 .25rem}
p,ul,ol{margin:.75rem 0}
li{margin:.35rem 0}
.lede{font-size:1.15rem;color:var(--muted)}
.status{border:1px solid var(--line);border-left:4px solid var(--warn);background:var(--tint);
padding:.75rem 1rem;border-radius:4px;margin:1.5rem 0}
code{font:.9em var(--mono);background:var(--code);padding:.1em .35em;border-radius:3px}
pre{background:var(--code);padding:1rem;border-radius:4px;overflow-x:auto;font:.875rem/1.5 var(--mono);margin:.75rem 0}
pre code{background:none;padding:0}
.cols{display:grid;gap:.5rem;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr))}
.box{border:1px solid var(--line);background:var(--card);border-radius:6px;padding:.25rem 1rem 1rem}
.box h3{margin-top:.75rem}
.tag{font:.75rem var(--mono);text-transform:uppercase;letter-spacing:.06em}
.tag.ok{color:var(--ok)}.tag.plan{color:var(--warn)}
figure{margin:1.5rem 0}
figure svg{width:100%;height:auto;display:block}
figcaption{color:var(--muted);font-size:.9rem;margin-top:.5rem}
.n{fill:var(--card);stroke:var(--line);stroke-width:1.5}
.n.hi{stroke:var(--brand);stroke-width:2}
.t{fill:var(--fg);font:14px var(--sans)}.s{fill:var(--muted);font:12px var(--sans)}
.e{stroke:var(--muted);stroke-width:1.5;fill:none}.e.d{stroke-dasharray:5 4}
.ah{fill:var(--muted)}
details{border-top:1px solid var(--line);padding:.5rem 0}
summary{cursor:pointer;font-weight:600}
footer{border-top:1px solid var(--line);margin-top:1.5rem;padding-top:1.25rem;padding-bottom:2.5rem;
color:var(--muted);font-size:.9rem}
`;

// Plain SVG, no script. The same facts are in the list below it, for screen readers and
// for anyone who cannot see the picture.
const ARCHITECTURE = `
<figure>
<svg viewBox="0 0 640 300" role="img" aria-labelledby="arch-t arch-d">
<title id="arch-t">How Git and Git LFS traffic move through hoard</title>
<desc id="arch-d">Git and git-lfs clients talk to the hoard Worker. The Worker streams Git requests to Cloudflare Artifacts and answers LFS requests with presigned R2 URLs. The client then sends and fetches file contents directly from R2.</desc>
<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="ah"/></marker></defs>
<rect class="n" x="10" y="100" width="150" height="100" rx="6"/>
<text class="t" x="85" y="140" text-anchor="middle">git and git-lfs</text>
<text class="s" x="85" y="160" text-anchor="middle">your normal clients</text>
<rect class="n hi" x="250" y="100" width="140" height="100" rx="6"/>
<text class="t" x="320" y="140" text-anchor="middle">hoard Worker</text>
<text class="s" x="320" y="160" text-anchor="middle">one hostname</text>
<rect class="n" x="480" y="20" width="150" height="80" rx="6"/>
<text class="t" x="555" y="55" text-anchor="middle">Cloudflare Artifacts</text>
<text class="s" x="555" y="75" text-anchor="middle">Git history, pointers</text>
<rect class="n" x="480" y="200" width="150" height="80" rx="6"/>
<text class="t" x="555" y="235" text-anchor="middle">Cloudflare R2</text>
<text class="s" x="555" y="255" text-anchor="middle">LFS file contents</text>
<path class="e" d="M160 150H250" marker-end="url(#ah)"/>
<path class="e" d="M390 125H435V60H480" marker-end="url(#ah)"/>
<path class="e" d="M390 175H435V240H480" marker-end="url(#ah)"/>
<path class="e d" d="M85 200V285H480" marker-end="url(#ah)"/>
<text class="s" x="270" y="278" text-anchor="middle">file contents, direct, by signed URL</text>
</svg>
<figcaption>Solid lines pass through the Worker. The dashed line does not: file contents
never go through it.</figcaption>
</figure>
<ul>
<li>Git requests (<code>info/refs</code>, <code>git-upload-pack</code>, <code>git-receive-pack</code>) are streamed to Artifacts unchanged.</li>
<li>The LFS batch request is answered by hoard. It asks Artifacts whether the caller's own token could clone (download) or push (upload), then returns presigned R2 URLs.</li>
<li>File contents then go between your machine and R2 over those URLs.</li>
</ul>`;

const SELF_HOST = `
<ol>
<li>Prerequisites: a Cloudflare account on the Workers Paid plan (Artifacts requires it), an R2 bucket with an R2 API token limited to that bucket, a Cloudflare API token with <strong>Artifacts Edit</strong>, Node.js 24.22 or later 24.x (or 26.12 or later), and pnpm.</li>
<li>In <code>void.config.ts</code>, set <code>cloudflare.routes</code> to <code>[]</code> (it names the maintainer's hostname, which your account cannot use) or to a hostname on your own zone. Then install and connect the project to your account:
<pre><code>pnpm install
pnpm exec void connect --platform cloudflare</code></pre></li>
<li>Set the Worker secrets. Each command asks for the value:
<pre><code>pnpm exec void secret put ACCOUNT_ID
pnpm exec void secret put R2_LFS_BUCKET
pnpm exec void secret put R2_ACCESS_KEY
pnpm exec void secret put R2_SECRET_ACCESS_KEY
pnpm exec void secret put ARTIFACTS_API_TOKEN
pnpm exec void secret put ADMIN_TOKEN   # openssl rand -hex 32
pnpm exec void secret put GC_TOKEN      # a different openssl rand -hex 32</code></pre></li>
<li>Deploy: <code>pnpm exec void deploy</code>. The first deploy adds the cleanup job's Durable Object class, which a normal deploy refuses; if it does, run <code>pnpm exec void deploy --platform cloudflare --atomic</code> once. With <code>routes: []</code>, your copy is served at <code>https://hoard.&lt;your-subdomain&gt;.workers.dev</code>.</li>
<li>Create a namespace, then a repo through the admin route. The answer holds the clone URL and a write token, shown once.</li>
<li>Give the user the URL and token. They run <code>git lfs install</code> once, clone, and work as usual.</li>
</ol>
<p>One catch: <code>void.config.ts</code> pins the maintainer's container image for the weekly cleanup job. For your own copy, build and push your own image (this needs Docker once) and change the pin. The
<a href="${REPO_URL}#deploy-hoard">README</a> has the full procedure, the admin route
examples and the namespace command.</p>`;

const TODAY = [
  "Git traffic proxied to Artifacts, unchanged, with LFS served from R2 by presigned URL.",
  "Access decided by Artifacts: hoard stores no credentials and forwards the caller's own token for a clone or push check.",
  "Upload URLs carry the file's SHA-256, so R2 accepts only bytes that match the LFS name.",
  "Expired tokens get a 401, so git asks for a new one instead of failing with a bare 403.",
  "Admin routes to create, list, fork and delete repos and to mint and revoke tokens. A repo delete moves its LFS files to a trash prefix rather than removing them.",
  "A weekly garbage collection run that finds LFS files no branch or tag reaches. It reports only by default; sweeping is opt-in, and swept files wait 30 days in trash.",
  "An MCP route for coding agents, with its own token and limits (no repo deletion). Only Claude Code has been checked against it.",
  "CI runs formatting, lint, type checks and unit tests that mock <code>fetch</code>. End-to-end scripts with real git and git-lfs are run by hand.",
];

const PLANNED = [
  "A custom domain. There is a written plan (milestone P1) and no code.",
  "Turning garbage collection sweeping on, once the first reports have been read. It has been in report mode since 2026-12-06.",
  "Hardening the garbage collection sandbox (an open review batch).",
  "Checking the MCP setup for Cursor, VS Code and Codex. OAuth for claude.ai connectors is not offered.",
  "Not planned: LFS files over 5 GiB (a single upload is R2's limit), per-user identity (the admin token is one shared secret), and file locking.",
];

const li = (items: string[]) => items.map((item) => `<li>${item}</li>`).join("\n");

function buildPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>hoard: large files for Git repos on Cloudflare Artifacts</title>
<link rel="canonical" href="https://hoard.kiff.website/">
<meta name="description" content="A Cloudflare Worker that lets Git repos on Cloudflare Artifacts hold large files, using only git and git-lfs. Experimental, AGPL-3.0-or-later.">
<style>${STYLE}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header>
<strong>hoard</strong>
<nav aria-label="Page">
<a href="#today">Status</a>
<a href="#how">How it works</a>
<a href="#self-host">Self-host</a>
<a href="${REPO_URL}">GitHub</a>
</nav>
</header>
<main id="main">
<h1>Large files in Git repos on Cloudflare Artifacts, with plain git and git-lfs.</h1>
<p class="lede">hoard is a Cloudflare Worker that sits in front of Artifacts. Git traffic passes through to Artifacts unchanged. LFS traffic is answered by hoard, which keeps the file contents in R2.</p>
<div class="status" role="note"><strong>Status: experimental.</strong> The last tagged release is 0.1.0. The <code>main</code> branch has more than that tag. We are not sure we will finish it, and we publish it to work in public. Artifacts is in open beta, so do not keep data here that exists nowhere else.</div>

<h2 id="problem">The problem</h2>
<p>Artifacts is Cloudflare's Git hosting. It does not serve the Git LFS protocol: an LFS batch request to it returns a bare 404 (observed with git 2.53.0 and git-lfs 3.7.1, <a href="${REPO_URL}/blob/main/docs/archive/FINDINGS.md">FINDINGS R1</a>). Plain Git files are limited to 32 MiB each, 64 MiB per push, and 1 GB per repo for newer repos, according to Cloudflare's limits page as read on 2026-11-07. So a repo with a Photoshop file, a Blender scene or a video cannot hold it.</p>
<p>hoard fills that one gap. It adds the LFS half and leaves the rest to Artifacts and R2, so users keep one clone URL, one credential per repo and the standard clients. It is built for a small trusted team where an operator creates the repos. It is not a hosted service, and we have not compared it against other LFS servers beyond the cost notes in FINDINGS G1.</p>

<h2 id="today">What works today, and what is planned</h2>
<div class="cols">
<section class="box" aria-labelledby="t-h"><h3 id="t-h"><span class="tag ok">Built and deployed</span></h3><ul>
${li(TODAY)}
</ul></section>
<section class="box" aria-labelledby="p-h"><h3 id="p-h"><span class="tag plan">Planned or open</span></h3><ul>
${li(PLANNED)}
</ul></section>
</div>
<p>Known limits: LFS files up to 5 GiB each; a normal Git file up to 32 MiB; Git data up to 64 MiB per push. Pack data passes through the Worker, which is an accepted tradeoff recorded in <a href="${REPO_URL}/blob/main/docs/SPEC.md">SPEC 3.1</a>.</p>

<h2 id="how">How it works</h2>
${ARCHITECTURE}

<h2 id="use">What a user types</h2>
<pre><code>git clone https://&lt;hoard-host&gt;/git/&lt;namespace&gt;/cheese.git
cd cheese
cp ~/renders/wheel.psd .
git add wheel.psd
git commit -m "add the wheel"
git push</code></pre>
<p>There is no <code>git lfs track</code>. A repo made from the namespace's template starts with a <code>.gitattributes</code> that lists common large file types (zip, psd, blend, fbx, wav, mp4 and others). A blank repo has none until you add one.</p>

<h2 id="self-host">Self-host</h2>
<p>You run your own copy on your own Cloudflare account. These are the short steps; the README is the reference.</p>
${SELF_HOST}

<h2 id="licence">Licence and source</h2>
<p>AGPL-3.0-or-later. The source, the specification, the research log and the decision log are in the <a href="${REPO_URL}">GitHub repository</a>. Issues and pull requests are welcome, though replies may be slow (<a href="${REPO_URL}/blob/main/CONTRIBUTING.md">CONTRIBUTING</a>). Report vulnerabilities privately (<a href="${REPO_URL}/blob/main/SECURITY.md">SECURITY</a>).</p>
<p>Most of the code and documentation was written by an AI model and reviewed and edited by people. The specification was written by people.</p>
</main>
<footer>
<p>hoard is a <a href="${KIFF_URL}">KIFF</a> project, on the <a href="${KIFF_URL}/projects/hoard/">KIFF site</a>. This page has no scripts, cookies or analytics.</p>
</footer>
</body>
</html>
`;
}

const PAGE = buildPage();

export function landingPage(): Response {
  return new Response(PAGE, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      // Everything is inline, so nothing may be loaded or run from anywhere else.
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "public, max-age=300",
    },
  });
}
