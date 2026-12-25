-- Candidate only; not registered in db/migrations/manifest.json and not applied.
-- Requires the approved base community schema (005/008) and approved final G6 profile ordering.
-- This candidate is intentionally not registered in the migration manifest or applied.
-- Existing groups/posts remain unclassified (NULL); new application writes provide explicit values.
ALTER TABLE community_posts
  ADD COLUMN post_type ENUM('discussion', 'q_and_a') NULL AFTER author_user_id;

ALTER TABLE study_groups
  ADD COLUMN topic VARCHAR(160) NULL AFTER name;
