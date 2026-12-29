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

## The reader, for the Sol app

The Sol app (branch `feature/sol-app`) merged this branch at `8fdb325`. Everything in `packages/reader` is plain TypeScript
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

Changed after `8fdb325`, so worth merging again: `progress.ts` (`carryUnchanged`), `package-model/src/merge-progress.ts`,
`mcf-browser` (one package at a time, checksums, SVG), `authoring` (places of questions), `local-store` and `sync`,
the Studio workspace, `library.ts`, the style block at the end of `globals.css`.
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
