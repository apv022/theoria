# Working on Theoria

For people and agents. Read [docs/HANDOFF.md](docs/HANDOFF.md) for the current state first.

## Rules

- Anything pushed becomes a public preview build, and `master` is the live site. Push, merge, deploy and run
  migrations only when the owner says so. `supabase/migrations/*` are applied by the owner.
- Learner data is private. It stays in the browser unless someone turns sync on. Never put answers, notes or drafts in
  a log, an address, a cached page or a public query.
- Everything works signed out and without a network. An account is optional.
- Never overwrite something newer: read and write one record in one IndexedDB transaction.
- Course content is untrusted. It is shown only through `renderRichContent`, and archives are opened only through
  `extractSafeArchive`/`extractArchiveFile`.
- The compiler of record is the vendored `mcf-npm` package. Don't write a second set of rules in the app.
- MCF 1.2 is a release candidate: only `1.2-rc.1`, only by an author's choice, never published. Keep 1.1 courses as they are.
- Straight code, few dependencies, pinned versions, plain words in the interface. No AI credit in commits.

## Commands

Node 24 and pnpm 10.14. Where `corepack` has no network, use `pnpm` directly.

| What            | Command                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| Everything fast | `pnpm verify` (lint, types, unit tests, production build)                                                 |
| Format          | `pnpm format`, `pnpm format:check`                                                                        |
| Browser tests   | `pnpm test:browser` (builds first; needs ports 3000 and 55431)                                            |
| … with a build  | `PLAYWRIGHT_PREBUILT=1 THEORIA_CHROMIUM_PATH=/path/to/chromium pnpm exec playwright test`                 |
| Database        | `bash scripts/test-database.sh` (temporary local Postgres 15+ with pgTAP; also tries `supabase/rollback`) |
| Earlier build   | `node scripts/older-site.mjs` (its first lines say how; browser data of one build opened by the next)     |
| Big test course | `node scripts/large-course.mjs`                                                                           |

For `PLAYWRIGHT_PREBUILT=1`, the build must have had `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55431`,
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test` and `NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000`.
Browser tests talk to `scripts/test-web-server.mjs`, a stand-in for Supabase. The real rules are tested in the
database tests.

## Where things are

`apps/web` pages and components (`figures.tsx`, `figure-runtime.tsx`, `studio-figure*.tsx` for MCF 1.2) · `packages/mcf-browser` compiler worker and archives · `packages/reader` rules,
rendering, search (no React) · `packages/authoring` drafts · `packages/local-store` IndexedDB · `packages/sync` sync and
backup files · `packages/platform-client` Supabase · `supabase` migrations, rollback, tests.

## The Sol app (`apps/sol`)

Read [apps/sol/README.md](apps/sol/README.md) first. A Go program with a Vite page; no Supabase, no account, no network.

- The page uses `apps/web/components/reader-experience.tsx` and `studio-draft-workspace.tsx` as they are. What differs goes
  through `ReaderHostContext`, `StudioHostContext` or `apps/sol/web/src/shims`. After changing a shared component run
  `apps/sol/test/study.mjs` too. `vite.config.ts` stops a build that pulls in Supabase or accounts.
- The page's own look is `apps/sol/web/src/app.css` on the vendored UI kit. `globals.css` is the website's: a rule for new
  markup in a shared component is needed in both.
- The program decides verdicts and completion (`internal/learn`), the page shows the same at once (`packages/reader`).
  Change both and run `test/rules.mjs`.
- Every button is an action in `app.json` with a handler in `internal/app/actions.go`. No parameter may be called `person`,
  `args`, `json`, `dir`, `help`, `dry-run` or `as-agent`: `sol do` keeps those.
- Records never go into a `shared.*` feed, a log or an address. `test/people.mjs` looks for them on the other side.
- Stored entries are read by older and newer versions: add fields, don't change or reuse them.
- Never run the release workflow, and never handle the channel key.
