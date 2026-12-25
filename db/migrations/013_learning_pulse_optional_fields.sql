-- Preserve the distinct meaning of confidence_score and difficulty_level.
-- Existing rows and existing values are left unchanged.

ALTER TABLE learning_pulses
  MODIFY COLUMN confidence_score TINYINT UNSIGNED NULL,
  MODIFY COLUMN difficulty_level TINYINT UNSIGNED NULL,
  ADD COLUMN progress_note TEXT NULL AFTER notes,
  ADD COLUMN difficult_topic TEXT NULL AFTER progress_note,
  ADD COLUMN needs_help TINYINT(1) NULL AFTER difficult_topic,
  ADD CONSTRAINT chk_lpul_needs_help CHECK (needs_help IS NULL OR needs_help IN (0, 1));
