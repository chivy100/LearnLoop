-- BATCH: 030_verified_level_and_archive (forward-only, additive)

-- A verification is for one level. It is kept apart from the level the learner declares today.
ALTER TABLE user_skills
  ADD COLUMN verified_level ENUM('beginner', 'intermediate', 'advanced') NULL AFTER verification_status,
  ADD COLUMN verified_organization_id BIGINT UNSIGNED NULL AFTER verified_level,
  ADD COLUMN verified_by_user_id BIGINT UNSIGNED NULL AFTER verified_organization_id,
  ADD COLUMN archived_at DATETIME(3) NULL AFTER last_verified_at,
  ADD CONSTRAINT fk_us_verified_org_id FOREIGN KEY (verified_organization_id) REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT fk_us_verified_by_id FOREIGN KEY (verified_by_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Reviews did not record the level, so skills already verified keep the level they show now.
UPDATE user_skills us
  JOIN skill_evidence_reviews r ON r.id = (
    SELECT MAX(x.id) FROM skill_evidence_reviews x WHERE x.user_skill_id = us.id AND x.assessment_outcome = 'approved')
   SET us.verified_level = us.proficiency_level,
       us.verified_organization_id = r.organization_id,
       us.verified_by_user_id = r.reviewer_user_id,
       us.last_verified_at = COALESCE(us.last_verified_at, r.reviewed_at),
       us.updated_at = us.updated_at
 WHERE us.verification_status = 'verified';
