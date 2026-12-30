# Handoff

## State

Branch `feature/mcf-1.2`, on top of `feature/sol-app` and `audit/hosted`, with `master` `7be25eb` (Course Factory, provider
settings, Batch Upload) merged in on 2026-12-30. Not pushed, not deployed. This is the branch to release: the two others lack
that merge and use the older browser database. It reads and writes MCF 1.1 and the release candidate 1.2-rc.1 in the website, the Studio and the Sol app. What
was found and fixed is in [AUDIT.md](AUDIT.md), what the owner does before a release in
[RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md). The one new migration waits for the owner; 1.2 adds none.

Vendored: `mcf-npm` 1.2.0-rc.1 from commit `57a5360` (`npm pack`), and `mcf-go` `8c3407b` as a pseudo-version.

## Decisions

- Browser data keeps the format of `master` (IndexedDB version 6, progress `schema: 1`). New fields are optional, so `7be25eb`
  still opens it after a rollback. A build from before `7be25eb` doesn't: it asks for version 5.
- "Sign out and empty this browser" also removes the provider keys. Course Factory and Batch Upload open without a network.
  Batch Upload checks 1.2 courses but doesn't publish them.
- A lesson change is a change of address inside the open page (`lib/lesson-address.ts`), without a server request.
- The service worker is registered as `/sw.js?v=<build>`. One cache for each build. `/read/offline`, `/studio/offline`
  and `/preview/offline` are the empty pages that serve every id without a network (`components/addressed.tsx`).
- A new worker takes over by itself when only one tab is open, two seconds after it is installed. Asked while the page still
  loads, Chromium puts the change off until the next page is opened, and that page hung in our tests. Otherwise the page asks.
- A new course version is another record. Answers are only offered (`carryUnchanged`), never copied silently.

## The Sol app

How it works and how to test it: [apps/sol/README.md](../apps/sol/README.md). Not released.

- Built and tested against Sol 0.3.42. When mcf-go has a tag, use it.
- Tested in real Sols on one Linux machine: studying, restart and crash, sharing between people, a second device, install
  and `sol update --apps` with a test key through a stand-in for github.com, going back, bad packages.
- Only simulated: Android (Chromium with a touch screen, Android's name and Sol's inset variables). linux/arm64 ran the study test under qemu, macOS
  packages were only built. The release workflow has only been linted.
- Sol lets no Android phone run an app's program, so a phone opens the page of a computer. If Sol gains apps that come
  with it (like Notes) or an app is made as an APK with its own page, `internal/` can be used as it is.
- The studio's checks run in the program: only files it doesn't have are sent, by hash (`/x/missing`, `/x/file`).

Open: a real Pixel and a real Mac; the kit's own menus have no place in the history, so
where Android's back button doesn't close a popover by itself it leaves the page (dialogs are handled); a screen reader
run; courses are not kept on a phone for reading while the computer is away.

## The reader, for the Sol app

Everything in `packages/reader` is plain TypeScript
without React, Next.js, storage or network:

- `prepareActivity` → `deliveredQuestions` → `activityParts(activity, delivered)`: text and questions in the order to
  show. A `missing-question` part belongs to a question bank outside the package.
- `renderRichContent(source, lesson, course, resolveAsset)` gives cleaned HTML. Call `applyRichStyles(root)` after
  inserting it, or formulas lose their layout. Handle clicks on `[data-mcf-lesson]` yourself.
- `recordResponse`, `checkQuestion`, `submitAssessment`, `saveReview`, `draftAssignment`, `submitAssignment`,
  `toggleBookmark`, `markActivityComplete`, `markActivityViewed`: each takes a `LearnerProgress` and returns a new one.
  Storing it is the caller's work.
- `carryUnchanged` for a new version; `courseSearchIndex` and `searchCourse` for search.
- `mergeProgress` in `package-model` joins two copies of the same progress. Use it whenever two pages or devices write.

`addressed.tsx`, `sw.js`, `next.config.ts` and `supabase/` matter only to the hosted app.

## MCF 1.2-rc.1

- The candidate is accepted by its exact name, `1.2-rc.1`. When 1.2 is final: a new `mcf-npm` and `mcf-go`, `McfVersion` in
  `package-model`, `mcf.Candidate` in `apps/sol/internal`, the constraint `package_versions_mcf` in the database, the Explore
  filter, and the two places that refuse to publish it (`studio-publishing-panel.tsx`, `api/publishing/route.ts`).
- **It can't be published.** The database accepts 1.0 and 1.1 only. The Studio and the server say so and point to "Export as MCF
  1.1". Nothing in SQL was changed for it.
- Figures and steps are parts of an activity (`reader/src/content.ts`), shown by `figures.tsx`, which loads
  `figure-runtime.tsx` (the drawing code of `mcf-npm`) only when a lesson has one. Without it, and on paper, the reader shows the
  author's fallback. Figures are data and a small expression language. No script of a course ever runs, so there is no frame.
- `Values` of a figure are not kept, except as the answer to a `manipulative` question. Checks inside steps count for nothing.
- `observation` and `code` are never judged here. The Go rules (`internal/learn`) and the TypeScript ones must agree:
  `test/rules.mjs`.
- In the Studio a new draft is 1.1. Its author chooses 1.2 in the figures panel. `authoring/src/blocks.ts` keeps fields the forms
  don't know. "Export as MCF 1.1" lists what is lost first.
- A course with the same id in 1.2: the website lists it as another version and offers "Bring them over", the Sol app offers an
  update. Records of the build at `204e709` were opened by this one: `scripts/older-site.mjs`, `apps/sol/test/older.mjs`.

## Open work

1. The owner's review and release.
2. Tests in Safari, Firefox and on real phones, for figures (touch, a screen reader) most of all.
3. Publishing 1.2, once it is final.
4. Scripts inside the page stay allowed in the content security policy (AUDIT.md says why).
