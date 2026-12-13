-- M4 project.db schema: review dismissal reasons and generation context snapshots
-- (docs/02-data-model.md §4.5, §4.6, with the M4 decisions below).
--
-- M4 decisions:
--   * chapter_revisions gains a nullable context_json snapshot of the exact
--     generation context; revisions written before M4 legitimately keep NULL.
--   * review_issues gains a nullable resolution_reason so dismissals record why.
--   * These are forward-only ALTERs; no tables or indexes are added.

ALTER TABLE chapter_revisions ADD COLUMN context_json TEXT;
ALTER TABLE review_issues ADD COLUMN resolution_reason TEXT;
