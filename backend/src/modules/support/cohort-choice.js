import { AppError } from '../../shared/errors/app-error.js';

function refuse(issue, message) {
  return new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message, details: [{ field: 'cohortId', issue, message }] });
}

/**
 * The class a check-in or feedback counts towards. A learner in one class need not name it; a learner
 * in several must, so nothing is counted towards a class they did not choose. `null` when in none.
 */
export function chooseCohortId(cohorts, requested = null) {
  if (requested !== null) {
    if (!cohorts.some((cohort) => cohort.cohortId === requested)) throw refuse('NOT_YOUR_CLASS', 'Choose one of your current classes');
    return requested;
  }
  if (cohorts.length > 1) throw refuse('CLASS_REQUIRED', 'Choose which class this is about');
  return cohorts[0]?.cohortId ?? null;
}
