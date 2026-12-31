# Audit of the hosted app

December 2026. Compared: `16cce08`, live until 29 December, and branch `audit/hosted`. "What someone sees" describes the live version.
Method: reading the code, unit and browser tests, pgTAP on a local Postgres, and all six Spring 2027 courses
(374 lessons) walked and answered in a production build. Nothing remote was changed.

## Critical: work or privacy lost

| #   | What someone sees                                                                                                                     | Cause                                                                                      | Fix                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| 1   | An answer given while sync runs disappears, or is never uploaded.                                                                     | The queue entry was removed and the record written without looking whether it had changed. | `cb7db2d`                                                             |
| 2   | After another person signs in on the same browser, the first one's waiting changes can go to the wrong account.                       | Queue and cursor were not tied to an account.                                              | `cb7db2d`                                                             |
| 3   | With one course open in two tabs, the last tab to save wipes the other one's answers.                                                 | Whole record written from memory. Now merged in one transaction.                           | `cb7db2d`                                                             |
| 4   | Text typed in Studio during a check is replaced by older text; the last words before leaving are lost; two tabs overwrite each other. | The result of a check replaced the whole draft; saving was only delayed.                   | `8dc9724`                                                             |
| 5   | Editing an imported course with the forms moves every question to the end of its activity.                                            | Places of questions were not kept.                                                         | `02e379d`                                                             |
| 6   | Anyone can ask the API for a list of all unlisted courses.                                                                            | The row policy allowed reading them all.                                                   | Migration in `c14d657`, `aa5840d`, `8411705`: **waits for the owner** |
| 7   | When storage is full, answers silently aren't saved.                                                                                  | Errors of saving were ignored. Now an alert, and it saves later.                           | `8fdb325`                                                             |

## High: wrong results or broken use

| #   | What someone sees                                                                                                                                                               | Cause                                                                                                                                                                               | Fix                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| 8   | Changing lesson takes about a second (median 536–1021 ms on the six courses). The reader vanishes in between.                                                                   | The package was opened and parsed again per lesson. Now median 47–120 ms, and it never vanished in 20 changes at a sixth of the speed.                                              | `8fdb325`                      |
| 9   | Questions stand below all the text instead of where they were written; shuffled activities lose their order.                                                                    | The reader showed text and questions separately.                                                                                                                                    | `71da813`, `8fdb325`           |
| 10  | "Correct" stays on screen after the answer was changed. Pools can't be finished. A test without points scores 0 %. Units, rounding, word counts and accents are judged wrongly. | Rules differed from MCF 1.1.                                                                                                                                                        | `71da813`                      |
| 11  | Without a network only pages opened before work. After an update, old scripts can meet new pages.                                                                               | The worker stored every page it saw and all builds shared one cache. Each build now has its own and stores the empty pages. Update and rollback were tested against the live build. | `c14d657`, `cffe02e`           |
| 12  | A new version silently copies old answers, also to questions that changed.                                                                                                      | Now it asks and only offers unchanged questions.                                                                                                                                    | `dee484f`                      |
| 13  | Two files checked at once can get each other's content.                                                                                                                         | The worker shared one file system.                                                                                                                                                  | `dee484f`                      |
| 14  | A damaged archive opens with broken content or gives a vague error.                                                                                                             | Checksums weren't compared. The bad file is now named.                                                                                                                              | `dee484f`                      |
| 15  | One record that can't be downloaded stops all sync. A deleted draft comes back.                                                                                                 | One error ended the run; the deletion wasn't sent.                                                                                                                                  | `cb7db2d`                      |
| 16  | A third device can miss a change made by two others at the same moment.                                                                                                         | Cursors were given out before commit.                                                                                                                                               | Same migration as 6: **waits** |

## Medium: security in depth, phone, clarity

| #   | What someone sees                                                                                      | Cause                                         | Fix                                        |
| --- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------- | ------------------------------------------ |
| 17  | A course could restyle the page, show inputs or run active SVG in some forms.                          | Gaps in cleaning rich content and SVG checks. | `71da813`, `dee484f`                       |
| 18  | A private cover could stay in shared caches for a year. No protective headers.                         | Public, immutable caching for every cover.    | `c14d657`                                  |
| 19  | On a phone, assignment pages and wide tables slide sideways.                                           | File field and tables wider than the page.    | `62d9195`, `8fdb325`                       |
| 20  | In Studio's source view a long file name covers "Apply and validate"; Preview and Publish are cut off. | Fixed one-line header and tabs.               | `5fddbd6`                                  |
| 21  | Assignment text is gone after leaving the lesson.                                                      | Kept only in the page.                        | `8fdb325`                                  |
| 22  | Tight margins, small targets, boxes in boxes, wording for developers.                                  | Style.                                        | `8fdb325`, `62d9195`, `8c0115d`, `5fddbd6` |

Found while testing MCF 1.2:

| #   | What someone sees                                                                                                           | Cause                                                                                                   | Fix                                          |
| --- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| 23  | A page opened while the network is away says "Account unavailable" and doesn't synchronize when it is back, until a reload. | The account was asked for once.                                                                         | Asked again when the network is back.        |
| 24  | After an update, a page opened seconds after the first one hangs (seen in headless Chromium under test).                    | The new worker was told to take over while the old one was busy. Chromium then waits for the next page. | Told two seconds later.                      |
| 25  | Someone who shares a computer can't remove their data at sign-out.                                                          | Not there.                                                                                              | Settings: "Sign out and empty this browser". |

New on the way: course search, bookmarks, study mode, own review with a rubric, backup file for learning data.

## Known and left

- Everyone who uses the same browser sees its library, also after a plain sign-out. This is a local-first app: use separate
  browser profiles on a shared computer, or empty the browser under Settings.
- `Content-Security-Policy` refuses scripts of other sites, scripts in attributes and `eval`, but not scripts inside the page:
  Next.js puts the data of a page there, and a nonce for each request would make every page dynamic and the stored ones
  useless. Course content is cleaned before it is shown.
- Remote pictures and links in a course reach other servers when a lesson is opened. The reader says so. MCF allows it.
- MCF 1.0 doesn't open, and 1.2-rc.1 can't be published. See [HANDOFF.md](HANDOFF.md).
- A real "disk full" could not be made in the test browser. The error was raised in the page instead.
- Email, the real Supabase project, Safari, Firefox and real phones were not tested.
