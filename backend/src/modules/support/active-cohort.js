// The class a learner's organization check-in or feedback counts towards: the active class they
// joined most recently in that organization, or NULL when they are in none. Parameters: user, organization.
export const ACTIVE_COHORT_SQL = `(SELECT cm.cohort_id
   FROM cohort_memberships cm
   JOIN cohorts c ON c.id = cm.cohort_id
  WHERE cm.user_id = ? AND c.organization_id = ? AND cm.status = 'active' AND c.status = 'active'
  ORDER BY cm.enrolled_at DESC, cm.id DESC
  LIMIT 1)`;
