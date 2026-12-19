-- NULL means that this pre-upgrade project has not been opened yet.
ALTER TABLE projects ADD COLUMN canon_chapter_count INTEGER;
ALTER TABLE projects ADD COLUMN canon_word_count INTEGER;
