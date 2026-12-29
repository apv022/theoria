# Repository visibility

Visibility is enforced at both direct-read RLS and public listing-query boundaries.

| Visibility | Direct URL               | Explore/search/home           | Creator listing | Source                 |
| ---------- | ------------------------ | ----------------------------- | --------------- | ---------------------- |
| Public     | Anyone                   | Included                      | Included        | Anyone                 |
| Unlisted   | Anyone with slug/version | Excluded                      | Excluded        | Anyone with direct URL |
| Private    | Owner only               | Excluded, including for owner | Excluded        | Owner only             |

`repository_packages` and `repository_subjects` contain an explicit
`packages.visibility = 'public'` condition inside security-definer functions. They do not rely on a
React filter or on the row policies. Profile counts are derived from the same public-only query.

Direct reads go through RLS: public rows are readable anonymously, others only when
`owner_id = auth.uid()`. An unlisted package is given only to those who name its slug or id
(`package_by_address`, `package_versions_by_address`), since migration `20261228000000`. Before that
migration is applied, the API also lists unlisted packages to anyone who asks for them. Storage authorization follows the
finalized package visibility. Unauthorized and missing private source requests share an opaque
not-found response.

No listing exposes email, local drafts, learner progress, compilation history, or local library
activity.
