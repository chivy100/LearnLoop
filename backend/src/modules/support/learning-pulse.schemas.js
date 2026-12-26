import { z } from 'zod';
import { AppError } from '../../shared/errors/app-error.js';
import { flag, number, text } from '../../shared/request-fields.js';

export const learningPulseRequest = z.strictObject({
  confidenceLevel: number,
  progressNote: text,
  difficultTopic: text,
  needsHelp: flag,
});

const ALLOWED_FIELDS = new Set(['confidenceLevel', 'progressNote', 'difficultTopic', 'needsHelp']);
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
  const needsHelp = input.needsHelp ?? null;
  if (needsHelp !== null && typeof needsHelp !== 'boolean') {
    throw invalid('Needs help must be a boolean or null', 'needsHelp');
  }

  const progressNote = optionalText(input.progressNote, 'progressNote');
  const difficultTopic = optionalText(input.difficultTopic, 'difficultTopic');
  if (confidenceLevel === null && needsHelp === null && !progressNote?.trim() && !difficultTopic?.trim()) {
    throw invalid('Learning Pulse needs at least one answer');
  }

  return Object.freeze({ confidenceLevel, progressNote, difficultTopic, needsHelp });
}
