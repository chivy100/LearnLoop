-- BATCH: 028_taxonomy_change_proposals (forward-only, additive)
-- Every change to the role and skill catalogue is proposed by one Platform Admin and applied by another.

ALTER TABLE taxonomy_proposals
  MODIFY COLUMN proposal_kind ENUM('alias_to_skill', 'new_skill', 'new_role', 'edit_role', 'edit_skill',
    'retire_role', 'retire_skill', 'restore_role', 'restore_skill', 'remove_alias', 'add_requirement', 'remove_requirement') NOT NULL,
  MODIFY COLUMN status ENUM('pending_human_review', 'approved', 'rejected', 'withdrawn') NOT NULL DEFAULT 'pending_human_review',
  ADD COLUMN change_json JSON NULL;

-- Alternative names that differ only by their accents are different names.
ALTER TABLE skill_aliases
  MODIFY COLUMN alias_normalized VARCHAR(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci NOT NULL;
