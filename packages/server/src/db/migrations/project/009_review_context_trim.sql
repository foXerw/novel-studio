-- M32 project.db schema: L1 review context trim summary
-- (docs/02-data-model.md §4.6, §4.39).
--
-- review_runs gains a nullable context_trim_json so AI L1 review runs record
-- the M21 context-budget outcome (budget/estimated tokens and dropped counts).
-- L0 runs and legacy rows keep NULL. Forward-only ALTER; no tables or indexes.

ALTER TABLE review_runs ADD COLUMN context_trim_json TEXT;
