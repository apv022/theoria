# MCF reader feature support

The website, the Studio and the Sol app read MCF 1.1 and the release candidate 1.2-rc.1. MCF 1.0 and other candidates are
rejected before they can enter the reader. A 1.1 package keeps the rules of 1.1.

| Area             | Support                                                                                                                                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Packages         | Course, standalone module, standalone lesson                                                                                                                                                               |
| Content          | CommonMark/GFM, tables, blockquotes, links, code, local/declared assets, safe SVG, audio, video, KaTeX                                                                                                     |
| Activities       | Notes, practice, assessments, assignments                                                                                                                                                                  |
| Questions        | Multiple choice/select, true/false, short answer, numeric tolerance/units, matching, ordering, essay, open response                                                                                        |
| Figures (1.2)    | Every view of the candidate, drawn by `mcf-npm`; sliders, points to drag, keyboard, playing in time, values as a table; description and the author's fallback on paper or when the drawing code is missing |
| Steps (1.2)      | Worked examples opened one at a time, with checks that count for nothing                                                                                                                                   |
| Questions (1.2)  | Expression, matrix, manipulative, observation, code; a figure beside any question; feedback for typical errors. Observation and code are never judged automatically; code never runs                       |
| Evaluation       | Automatic, manual, completion, ungraded                                                                                                                                                                    |
| Scoring          | Exact, weighted choice, partial select/matching/ordering, required questions, pass thresholds                                                                                                              |
| Continuity       | Responses, attempts, location, assessment results, completion, deterministic pools and orders                                                                                                              |
| Completion       | Viewed, attempted, answered, submitted, passed, manually marked; nested `all`/`any` to depth eight                                                                                                         |
| Feedback         | Selected-option feedback, hints, explanations, automatic-result messages                                                                                                                                   |
| Manual work      | Saved as pending review; provisional automatic score only                                                                                                                                                  |
| Visual authoring | Course/module/lesson metadata, structure, activities, questions, assignments, rubrics, assets, and completion                                                                                              |
| 1.2 authoring    | By choice for each draft: fifteen figures to start from, forms for figures, steps and the new questions with a try-out, export as 1.1 with a list of what is lost                                          |
| Publishing       | 1.1 only. The database doesn't accept the candidate; Studio and server say so                                                                                                                              |
| Source authoring | Every validated package kind and construct through source-preserving mode                                                                                                                                  |

Failed threshold assessments do not satisfy `passed`. Matching honors response-reuse rules.
Essay/open-response completion can enforce authored word, sentence, and keyword requirements.
Assignment text, URL, and file metadata can be submitted locally with declared count/type controls;
file bodies are not uploaded or retained.

Question-bank and asset-collection packages validate but do not open as standalone learner
experiences. Studio preserves and exports them but labels their initial visual editing as
source-only. Instructor grading, secure examination, prerequisites not represented by current
normalized completion data, synchronization, and LMS delivery are outside this stage. The current
normalized MCF model does not define a portable assessment attempt-limit field, so attempts are
counted and preserved but no non-standard limit is invented.
