# Theoria

Theoria opens portable MCF courses on the web and [inside Sol](apps/sol/README.md).
You can study without signing in. The website keeps your work in this browser.
Sol keeps it in your own Sol, alongside the courses you import.

![Course library on the web](docs/screenshots/library.png)

## Start studying

1. Open **Learn** on the website or **Library** in Sol. Choose **Import course file**
   or **Add a course** and select one or more `.mcf.zip` files.
2. Open a course. **In this lesson** shows the sections and completion count.
   Choose one with Enter to move keyboard focus there. Escape closes the list.
   **Next unfinished** jumps to the first incomplete section of this lesson.
3. Check answers as you go. **Study mode** clears the navigation around the page.
   Exit study mode to bring it back. Use the library to resume a course.
4. On the web, let the first visit finish online before going offline. Keep the same browser
   profile and site address. In Sol, phones need a connection to the computer running the app.

![Theoria in Sol](docs/screenshots/sol.png)

[Lesson view](docs/screenshots/lesson.png) · [Phone exercise in dark mode](docs/screenshots/phone.png)

### Take your work with you

In the web library, use **Package actions → Export source** for each course, then
**Back up learning data** for progress, answers and bookmarks. Keep this private file safe.
In another browser, import the same courses and choose **Restore a backup**. Restoring merges
records. Save a fresh backup before restoring. Sol has a separate backup ZIP in Settings.
The course archives work in either client. The two backup formats are specific to their hosts.

MCF 1.1 is the stable format. Interactive courses marked **1.2-rc.1** can be tried locally.
Use **Toggle full view** to expand a figure. Publication of these editions stays disabled.

![Interactive calculus example from the release candidate](docs/screenshots/calculus.png)

## Deployment and development

The web project root is `apps/web` for the included `vercel.json`. Keep the existing project,
domain and environment variables. The home page and library are prerendered. The browser
fetches public listings and runs the course compiler in a worker. Existing Next.js routes
handle publishing, accounts and other server workflows. See [release checks](docs/RELEASE_CHECKLIST.md)
before updating a live installation. The Sol executable embeds a Vite-built Preact client
and loads the reader and Studio when opened. Both editions share lesson controls, style rules
and the learner model. See [AGENTS.md](AGENTS.md) for verification commands.

Theoria has no paid Pro product surface. Learning, creation, publishing, and advanced creator
tools are free. When a creator workflow requires third-party compute, the user connects an account
they control and pays that provider directly; Theoria does not intermediate inference billing.

## What works

- Creation settings can connect a user-owned OpenRouter account through browser PKCE, validate or
  remove a device-local credential, and select from the provider's current model list. Theoria does
  not proxy requests or intermediate billing.
- Course Factory creates validator-approved, locally saved MCF 1.1 drafts from structured briefs
  through the user's selected provider, with bounded repair and an explicit Studio review handoff.
- Batch Upload independently validates multiple MCF archives, detects exact duplicates, and sends
  selected valid packages through the existing bounded, immutable publishing path without AI.
- Distinct public, reader, Studio, compiler, and institutional route shells.
- `.mcf.zip` drag-and-drop and file selection.
- Directory selection through browsers that support `webkitdirectory`.
- Security-gated ZIP extraction and normalized virtual files.
- Manifest-first MCF 1.1 validation with deliberate rejection of unsupported versions.
- Structured diagnostics in a dedicated Web Worker.
- Learner-renderable, deterministic compiled ZIP output and sandboxed preview.
- Source preservation/download and compiled ZIP download.
- IndexedDB compilation history that survives reloads.
- A device-local library for validated source packages and successful compiler outputs.
- Focused course, module, and lesson reading with resumable responses, scoring, completion,
  assignments, rubrics, and progress.
- A same-origin offline shell; opened packages and reader routes remain usable without a network.
- A source-first Creation Studio with autosaved drafts, visual builders, direct source editing,
  secure assets, real validation, reader preview, and source/compiled export.
- Optional email/password accounts, persistent sessions, public profiles, recovery flows, and
  explicit local ownership claims through an isolated platform adapter.
- Authenticated publication of real browser-validated canonical `.mcf.zip` sources as immutable,
  versioned public, unlisted, or private repository packages.
- Public repository browsing, indexed metadata search, filters, stable pagination, creator
  listings, and validation-gated Add to Library → Reader journeys.
- Explicit per-device account synchronization for owned drafts, progress, library records, private
  local package sources, and compilation history, with a durable IndexedDB outbox and private
  checksum-addressed recovery artifacts.
- Target-local fixtures representing compact MCF 1.1, the authoring masterclass, and deprecated-version rejection.

Question-bank and asset-collection packages validate but do not open in the learner. Manual work is
saved as pending review and is never assigned an invented grade. Remote media remains
network-dependent. Recommendations, ratings, collaborative editing, and LMS
behavior are intentionally deferred. Repository relevance is transparent Postgres full-text
ranking, not recommendation ranking. Signing in never uploads or merges browser-local records;
account sync starts only after an explicit choice at `/settings/sync`, and publishing remains a
separate explicit action.

## Requirements

- Node.js 24 or newer
- Corepack
- A modern browser

All package-manager caches can remain inside the checkout:

```bash
export COREPACK_HOME="$PWD/.corepack"
corepack pnpm install
corepack pnpm dev
```

Open `http://localhost:3000`. Creation Studio is at `/studio`, the local library is at `/library`,
and the compiler is at `/compile`.

Accounts are optional. Copy `.env.example` to `.env.local` and provide
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and the canonical
`NEXT_PUBLIC_SITE_URL`. Without Supabase credentials the app presents local mode and all compiler,
library, reader, and Studio workflows continue to work.

## Verification

```bash
corepack pnpm format:check
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
PLAYWRIGHT_BROWSERS_PATH=/path/to/playwright-browsers corepack pnpm test:browser
corepack pnpm fixtures:prepare
corepack pnpm supabase start
corepack pnpm supabase db reset --local
corepack pnpm supabase test db --local
git diff --check
```

`fixtures/local/`, build output, dependency stores, and verification output are ignored. The
repository vendors the exact built `mcf-npm` 1.1.0 authority as
`vendor/mcf-npm-1.2.0-rc.1.tgz`; no compiler repository is needed at install time and no donor build
scripts run during installation.

## Repository map

| Location                   | Responsibility                                                                 |
| -------------------------- | ------------------------------------------------------------------------------ |
| `apps/web`                 | Next.js App Router application and compiler interface                          |
| `packages/ai-provider`     | Provider-neutral AI boundary and initial OpenRouter adapter                    |
| `packages/package-model`   | Framework-independent package and local record types                           |
| `packages/authoring`       | Canonical draft transformations and deterministic MCF source generation        |
| `packages/creation-tools`  | Factory candidate/repair pipeline and bounded batch orchestration              |
| `packages/mcf-browser`     | Secure import, virtual filesystem, worker adapter, validation, and compilation |
| `packages/local-store`     | IndexedDB repositories                                                         |
| `packages/reader`          | Rendering, evaluation, completion, and resumable learner runtime               |
| `packages/platform-client` | Auth, profiles, repository, publishing, and isolated Supabase adapter          |
| `packages/ui`              | Small shared layout and control vocabulary                                     |
| `fixtures`                 | Fixture preparation policy; generated fixtures stay local                      |
| `docs`                     | Architecture and integration decisions                                         |

Start with [architecture.md](docs/architecture.md), [repository.md](docs/repository.md),
[search.md](docs/search.md), [visibility.md](docs/visibility.md),
[publishing.md](docs/publishing.md), [package-versioning.md](docs/package-versioning.md),
[authentication.md](docs/authentication.md), [learning-and-reader.md](docs/learning-and-reader.md),
and [mcf-browser-integration.md](docs/mcf-browser-integration.md). The external-compute boundary is
documented in [compute-providers.md](docs/compute-providers.md).
