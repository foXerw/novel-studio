-- M4 project.db schema: review prompt version
-- (docs/02-data-model.md §4.6, with the M4 decisions below).
--
-- M4 decision:
--   * review_runs gains a nullable prompt_version_id so AI review runs (L1)
--     record which prompt produced their findings. L0 runs are deterministic
--     and keep NULL. Forward-only ALTER; no tables or indexes are added.

ALTER TABLE review_runs ADD COLUMN prompt_version_id TEXT;
