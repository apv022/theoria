# Handoff

## State

Branch `audit/hosted`, on top of live `16cce08`. Not pushed, not deployed. What was found and fixed is in
[AUDIT.md](AUDIT.md), what the owner does before a release in [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md).
The one new migration waits for the owner.

## Decisions

- Browser data keeps its format (IndexedDB version 5, progress `schema: 1`). New fields are optional, so the live
  release still opens it after a rollback.
- A lesson change is a change of address inside the open page (`lib/lesson-address.ts`), without a server request.
- The service worker is registered as `/sw.js?v=<build>`. One cache for each build. `/read/offline`, `/studio/offline`
  and `/preview/offline` are the empty pages that serve every id without a network (`components/addressed.tsx`).
- A new worker takes over by itself when only one tab is open. Otherwise the page asks.
- A new course version is another record. Answers are only offered (`carryUnchanged`), never copied silently.

## The Sol app

Branch `feature/sol-app`, on top of `audit/hosted` at `9beafe7`. Not pushed, not released. How it works and how to test it:
[apps/sol/README.md](../apps/sol/README.md).

- Built and tested against Sol 0.3.42 and mcf-go `6cc9d49` (pseudo-version of the public branch `build/compiler`). When
  mcf-go has a tag, use it.
- Tested in real Sols on one Linux machine: studying, restart and crash, sharing between people, a second device, install
  and `sol update --apps` with a test key through a stand-in for github.com, going back, bad packages.
- Only simulated: Android (Chromium with a touch screen, Android's name and Sol's inset variables). linux/arm64 ran the study test under qemu, macOS
  packages were only built. The release workflow has only been linted.
- Sol lets no Android phone run an app's program, so a phone opens the page of a computer. If Sol gains apps that come
  with it (like Notes) or an app is made as an APK with its own page, `internal/` can be used as it is.
- The studio's checks run in the program: only files it doesn't have are sent, by hash (`/x/missing`, `/x/file`).
- MCF 1.2 is refused with a message of its own (`MCF_VERSION_UNSUPPORTED`). To let it in: the options of `mcf.Parse` in
  `internal/pack`, the types in `internal/learn` (figures and steps need no record; new question types need `Usable`),
  `supportedVersions` in `shims/mcf-browser.ts`, a sandboxed frame for figures (Sol's page policy allows scripts and
  frames from the app's own address only), then the steps below.

Open: a real Pixel and a real Mac; the kit's own menus don't close with Android's back button (dialogs do); a screen reader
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

## Where MCF 1.2 goes

Nothing of 1.2 is here yet. In this order:

1. `vendor/mcf-npm-*.tgz` with a 1.2 parser. The version is named in `worker-core.ts`, `engine.ts` and `types.ts` of
   `mcf-browser`, `reader/src/model.ts`, `package-model` (`McfVersion`), `authoring` (`newPackageFiles`),
   `platform-client/src/supabase-adapter.ts`, `api/publishing/route.ts`, the Explore filter, and in a check in the
   database (a migration). Keep 1.1 packages under the 1.1 rules.
2. Figures and steps are blocks between text and questions: two more kinds in `ActivityPart` (`reader/src/content.ts`).
   With the 1.2 model, build the parts from `blocks` and not from the markers in `content`. `ActivityView` in
   `reader-experience.tsx` renders each part; put the figure and steps views there as own components. Start with title,
   description and fallback, which every reader must show.
3. Question types: `responseComplete`, `evaluateQuestion` and `earnedPoints` in `evaluation.ts`, `responseFits` in
   `progress.ts`, `QuestionControl` in the reader. Expressions belong in one module next to `evaluation.ts` and need the
   conformance cases of the specification.
4. Studio: `newQuestion` and `generatedFiles` in `authoring`, `QuestionEditor` in `studio-draft-workspace.tsx`. Until the
   forms know figures and steps, `generatedFiles` must keep them as written or the draft must stay source-only.
5. `courseSearchIndex`: titles, descriptions and step text.

## Open work

1. The owner's review and release.
2. A choice to clear this browser's data at sign-out.
3. `script-src` in the content security policy.
4. Tests in Safari, Firefox and on real phones.
