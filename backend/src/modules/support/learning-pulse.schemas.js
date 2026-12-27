import { z } from 'zod';
import { AppError } from '../../shared/errors/app-error.js';
import { flag, number, text } from '../../shared/request-fields.js';

export const learningPulseRequest = z.strictObject({
  confidenceLevel: number,
  difficultyLevel: number,
  progressNote: text,
  difficultTopic: text,
  needsHelp: flag,
  cohortId: text,
});

const ALLOWED_FIELDS = new Set(['confidenceLevel', 'difficultyLevel', 'progressNote', 'difficultTopic', 'needsHelp', 'cohortId']);
const MAX_OPTIONAL_TEXT_BYTES = 65_535;

function invalid(message, field = null) {
  return new AppError({
    statusCode: 422,
    code: 'VALIDATION_ERROR',
    message,
    ...(field ? { details: [{ field, issue: 'INVALID_VALUE', message }] } : {}),
  });
}

function optionalText(value, field) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw invalid(`${field} must be text or null`, field);
  if (Buffer.byteLength(value, 'utf8') > MAX_OPTIONAL_TEXT_BYTES) {
    throw invalid(`${field} exceeds the supported text size`, field);
  }
  return value;
}

export function parseLearningPulse(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('Learning Pulse must be an object');
  }
  if (Object.keys(input).some((key) => !ALLOWED_FIELDS.has(key))) {
    throw invalid('Learning Pulse contains an unsupported field');
  }

  const confidenceLevel = input.confidenceLevel ?? null;
  if (confidenceLevel !== null && (!Number.isInteger(confidenceLevel) || confidenceLevel < 1 || confidenceLevel > 5)) {
    throw invalid('Confidence level must be an integer from 1 to 5 or null', 'confidenceLevel');
  }
  const difficultyLevel = input.difficultyLevel ?? null;
  if (difficultyLevel !== null && (!Number.isInteger(difficultyLevel) || difficultyLevel < 1 || difficultyLevel > 5)) {
    throw invalid('Difficulty level must be an integer from 1 to 5 or null', 'difficultyLevel');
  }
  const needsHelp = input.needsHelp ?? null;
  if (needsHelp !== null && typeof needsHelp !== 'boolean') {
    throw invalid('Needs help must be a boolean or null', 'needsHelp');
  }

  const progressNote = optionalText(input.progressNote, 'progressNote');
  const difficultTopic = optionalText(input.difficultTopic, 'difficultTopic');
  if (confidenceLevel === null && difficultyLevel === null && needsHelp === null && !progressNote?.trim() && !difficultTopic?.trim()) {
    throw invalid('Learning Pulse needs at least one answer');
  }

  const cohortId = input.cohortId ?? null;
  if (cohortId !== null && (typeof cohortId !== 'string' || !/^[1-9]\d{0,19}$/u.test(cohortId))) {
    throw invalid('Class is not valid', 'cohortId');
  }

  return Object.freeze({ confidenceLevel, difficultyLevel, progressNote, difficultTopic, needsHelp, cohortId });
}
