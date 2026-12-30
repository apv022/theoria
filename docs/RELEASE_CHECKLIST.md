# Before this goes live

For the owner. Nothing here was run against anything remote.

## 1. Look

- Push the branch: Vercel makes a preview, which anyone with its address can open. Check the library, a lesson, a question,
  study mode and Studio on your phone.
- Read `supabase/migrations/20261228000000_unlisted_privacy_and_sync_order.sql`. Its first comment says what changes.
- Import a course with figures (`fixtures/sources/interactive-showcase`, packed with `mcf-go pack`) and move some on your phone.
- MCF 1.2 is a release candidate. This release opens it and writes it when an author chooses it; it can't be published. If you
  don't want that yet, release the branch `feature/sol-app` instead.
- CI must be green. Locally: `pnpm verify`, `pnpm test:browser`, `bash scripts/test-database.sh`.

## 2. Environment

No new variables. Vercel needs the same three as now: `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SITE_URL`. `VERCEL_GIT_COMMIT_SHA` names the offline cache; Vercel
sets it when "Automatically expose System Environment Variables" is on. Without it every build gets a name from the clock,
which works too.

## 3. Deploy the site, then the migration

1. Back up the database.
2. Merge and deploy the site. It works with the old database.
3. Open it signed out, signed in, and with an unlisted course.
4. Apply the migration (`supabase db push`, after `--dry-run` shows only this file). In the other order, unlisted courses
   say "not found" on the old site.
   Nothing has to be migrated for MCF 1.2.
5. Check: an unlisted course opens by its address signed out; it is missing from
   `/rest/v1/packages?visibility=eq.unlisted`; publishing, starring and sync work with an account.

## 4. Way back

- **Site:** promote the previous deployment in Vercel. Tested with the live build: courses and progress open, open pages get
  "An application update is ready". Bookmarks, reviews and assignment drafts are not shown by the old version, and it
  can't open courses in MCF 1.2; they stay stored.
- **Database:** run `supabase/rollback/20261228000000_unlisted_privacy_and_sync_order.sql` in one transaction, then
  `supabase migration repair --status reverted 20261228000000`. Do this **before or together with** going back to the old
  site, or unlisted courses say "not found" there. It touches no rows; the test script checks that it leaves no difference.

## Packages with known faults

On 2026-12-30 `pnpm audit --prod` listed 5 critical and 14 high advisories for the live packages, most of them for Next.js 16.2.11
(image optimization, server actions, `use cache`, `next/og`) and `sharp`. Which of them reach this site on Vercel is not proven;
the packages are updated here (Next.js 16.5.3, DOMPurify 3.5.2, and the overrides in `pnpm-workspace.yaml`). Left: one low advisory
of KaTeX, whose fix is a breaking version, and one moderate of `semver` in a build tool. Branch `security/packages` holds only this
update on top of the live version, for a release before everything else.
