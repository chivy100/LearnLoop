import { z } from 'zod';
import { flag, number, text } from '../../shared/request-fields.js';

export const learningPulseRequest = z.strictObject({ confidenceLevel: number, progressNote: text, difficultTopic: text, needsHelp: flag });
