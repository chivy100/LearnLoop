import { z } from 'zod';
import { id, text } from '../../shared/request-fields.js';

const unit = { code: text, name: text };
const program = { educationUnitId: id, code: text, name: text };
const cohort = { programId: id, code: text, name: text, termLabel: text, startDate: text, endDate: text, similarityPoolKey: text, status: text };
const person = { userId: id, orgMembershipId: id };

// Proposals, "you said, we did" and snapshots ignore or reject extra fields themselves, so they stay loose.
export const educationRequests = Object.freeze({
  snapshot: z.looseObject({ cohortId: id, programId: id }),
  proposalCreate: z.looseObject({ title: text, problemSummary: text, evidenceSummary: text, cohortId: id, ownerUserId: id, noteText: text }),
  proposalProgress: z.looseObject({ noteText: text }),
  proposalOwner: z.looseObject({ ownerUserId: id }),
  proposalReview: z.looseObject({ decision: text, reason: text }),
  proposalTransition: z.looseObject({ status: text, ownerUserId: id, decisionReason: text, implementationNote: text, outcomeSummary: text, noteText: text }),
  yswd: z.looseObject({ summaryHeadline: text, topicSummary: text, actionOrReason: text, status: text, cohortId: id }),
  unit: z.strictObject(unit),
  program: z.strictObject(program),
  cohort: z.strictObject(cohort),
  cohortMember: z.strictObject(person),
  instructor: z.strictObject({ ...person, roleScope: text }),
});
