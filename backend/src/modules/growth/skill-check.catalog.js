import { AppError } from '../../shared/errors/app-error.js';

export const SKILL_CHECK_DISCLAIMER =
  'Tự đánh giá kỹ năng chỉ mang tính tham khảo, không phải là chứng chỉ hoặc văn bằng chuyên môn.';

const CODE_REGEX = /^[a-z][a-z0-9_.-]{0,79}$/u;
const VERSION_REGEX = /^\d+\.\d+$/u;
const QUESTION_ID_REGEX = /^[a-z][a-z0-9_-]{0,79}$/u;

export const DEFAULT_SKILL_CHECK_CATALOG = Object.freeze([
  Object.freeze({
    code: 'check-nodejs-backend',
    version: '1.0',
    canonicalSkillCode: 'nodejs-backend',
    title: 'Node.js Backend Fundamentals',
    passingScorePct: 70,
    isActive: true,
    questions: Object.freeze([
      Object.freeze({
        id: 'node-q1',
        prompt: 'Why should an Express route use parameterized SQL queries instead of string concatenation?',
        options: Object.freeze([
          Object.freeze({ id: 'a', label: 'To prevent SQL injection by separating query structure from user input' }),
          Object.freeze({ id: 'b', label: 'To bypass database transactions automatically' }),
          Object.freeze({ id: 'c', label: 'To disable foreign key constraints during reads' }),
          Object.freeze({ id: 'd', label: 'To store passwords without hashing' }),
        ]),
        correctOptionId: 'a',
        studyTip: 'Review prepared statements and SQL injection prevention in Node.js database gateways.',
      }),
      Object.freeze({
        id: 'node-q2',
        prompt: 'What is the safest behavior when a database transaction fails while writing an audit log?',
        options: Object.freeze([
          Object.freeze({ id: 'a', label: 'Ignore the audit error and commit the domain update anyway' }),
          Object.freeze({ id: 'b', label: 'Roll back the entire transaction so domain state and audit stay consistent' }),
          Object.freeze({ id: 'c', label: 'Retry the write without checking authorization again' }),
          Object.freeze({ id: 'd', label: 'Return HTTP 200 with the raw SQL error message' }),
        ]),
        correctOptionId: 'b',
        studyTip: 'Review atomic transaction boundaries and fail-closed audit logging patterns.',
      }),
      Object.freeze({
        id: 'node-q3',
        prompt: 'Where should a browser-based SPA store a short-lived Access JWT under the LearnLoop security model?',
        options: Object.freeze([
          Object.freeze({ id: 'a', label: 'In URL query parameters for easy bookmarking' }),
          Object.freeze({ id: 'b', label: 'In localStorage permanently across browser restarts' }),
          Object.freeze({ id: 'c', label: 'In application memory (RAM), paired with an httpOnly refresh cookie' }),
          Object.freeze({ id: 'd', label: 'In a public JavaScript configuration file' }),
        ]),
        correctOptionId: 'c',
        studyTip: 'Review token storage trade-offs, XSS exposure, and httpOnly cookie refresh flows.',
      }),
    ]),
  }),
  Object.freeze({
    code: 'check-sql-data-modeling',
    version: '1.0',
    canonicalSkillCode: 'sql-data-modeling',
    title: 'Relational SQL & Data Integrity',
    passingScorePct: 70,
    isActive: true,
    questions: Object.freeze([
      Object.freeze({
        id: 'sql-q1',
        prompt: 'Which MySQL column type best represents a calendar target date that must not shift across timezones?',
        options: Object.freeze([
          Object.freeze({ id: 'a', label: 'VARCHAR(255) storing locale strings' }),
          Object.freeze({ id: 'b', label: 'DATE' }),
          Object.freeze({ id: 'c', label: 'FLOAT storing epoch days' }),
          Object.freeze({ id: 'd', label: 'JSON storing browser timezone offsets' }),
        ]),
        correctOptionId: 'b',
        studyTip: 'Review the distinction between calendar DATE values and UTC DATETIME(3) timestamps.',
      }),
      Object.freeze({
        id: 'sql-q2',
        prompt: 'What does a composite UNIQUE index on (owner_user_id, idempotency_key) primarily protect against?',
        options: Object.freeze([
          Object.freeze({ id: 'a', label: 'Duplicate writes caused by retried submissions from the same user' }),
          Object.freeze({ id: 'b', label: 'Missing TLS certificates on the database socket' }),
          Object.freeze({ id: 'c', label: 'Excessive password lengths' }),
          Object.freeze({ id: 'd', label: 'Cross-origin cookie leakage' }),
        ]),
        correctOptionId: 'a',
        studyTip: 'Review idempotency keys and database-enforced uniqueness under concurrent retries.',
      }),
      Object.freeze({
        id: 'sql-q3',
        prompt: 'Why is ON DELETE RESTRICT commonly chosen for historical review and audit tables?',
        options: Object.freeze([
          Object.freeze({ id: 'a', label: 'To speed up full-table scans' }),
          Object.freeze({ id: 'b', label: 'To prevent silent cascading deletion of audit or verification history' }),
          Object.freeze({ id: 'c', label: 'To allow NULL foreign keys in non-nullable columns' }),
          Object.freeze({ id: 'd', label: 'To automatically convert rows to JSON archives' }),
        ]),
        correctOptionId: 'b',
        studyTip: 'Review referential integrity choices: RESTRICT vs CASCADE vs SET NULL.',
      }),
    ]),
  }),
  Object.freeze({
    code: 'check-cloud-fundamentals',
    version: '1.0',
    canonicalSkillCode: 'cloud-fundamentals',
    title: 'Cloud & Security Operations Basics',
    passingScorePct: 70,
    isActive: true,
    questions: Object.freeze([
      Object.freeze({
        id: 'cloud-q1',
        prompt: 'What does the principle of least privilege require for an application database account?',
        options: Object.freeze([
          Object.freeze({ id: 'a', label: 'Granting SUPER and DROP rights for convenience' }),
          Object.freeze({ id: 'b', label: 'Granting only the runtime DML privileges the application actually needs' }),
          Object.freeze({ id: 'c', label: 'Sharing the root credential between migrations and runtime traffic' }),
          Object.freeze({ id: 'd', label: 'Disabling TLS verification on loopback connections' }),
        ]),
        correctOptionId: 'b',
        studyTip: 'Review separation between migration identities and runtime application database accounts.',
      }),
      Object.freeze({
        id: 'cloud-q2',
        prompt: 'Why should structured logs redact secrets, tokens, and private journal content?',
        options: Object.freeze([
          Object.freeze({ id: 'a', label: 'To prevent credential compromise and privacy leaks through log sinks' }),
          Object.freeze({ id: 'b', label: 'To make HTTP status codes return 201 instead of 200' }),
          Object.freeze({ id: 'c', label: 'To avoid needing Zod request validation' }),
          Object.freeze({ id: 'd', label: 'To disable CORS origin checks' }),
        ]),
        correctOptionId: 'a',
        studyTip: 'Review log redaction allowlists and sensitive-data minimization controls.',
      }),
      Object.freeze({
        id: 'cloud-q3',
        prompt: 'What makes a /healthz endpoint safe for monitoring without leaking internals?',
        options: Object.freeze([
          Object.freeze({ id: 'a', label: 'Returning environment variables and stack traces' }),
          Object.freeze({ id: 'b', label: 'Returning a minimal status payload without secrets, versions, or SQL details' }),
          Object.freeze({ id: 'c', label: 'Executing schema migrations on every health check' }),
          Object.freeze({ id: 'd', label: 'Listing all active user emails' }),
        ]),
        correctOptionId: 'b',
        studyTip: 'Review safe operational health endpoints and error envelope sanitization.',
      }),
    ]),
  }),
]);

function validateCatalog(catalog) {
  if (!Array.isArray(catalog)) throw new Error('Skill check catalog must be an array');
  const seenCodeVersion = new Set();
  const seenActiveBySkill = new Set();
  for (const check of catalog) {
    if (!check || typeof check !== 'object') throw new Error('Invalid skill check catalog entry');
    if (typeof check.code !== 'string' || !CODE_REGEX.test(check.code)) throw new Error('Invalid skill check code');
    if (typeof check.version !== 'string' || !VERSION_REGEX.test(check.version)) throw new Error('Invalid skill check version');
    if (typeof check.canonicalSkillCode !== 'string' || !check.canonicalSkillCode.trim()) throw new Error('Invalid canonicalSkillCode');
    if (typeof check.title !== 'string' || !check.title.trim()) throw new Error('Invalid skill check title');
    if (!Number.isInteger(check.passingScorePct) || check.passingScorePct < 1 || check.passingScorePct > 100) {
      throw new Error('Invalid passingScorePct');
    }
    const cvKey = `${check.code}@${check.version}`;
    if (seenCodeVersion.has(cvKey)) throw new Error(`Duplicate skill check entry: ${cvKey}`);
    seenCodeVersion.add(cvKey);
    if (check.isActive !== false) {
      const skillKey = check.canonicalSkillCode.trim().toLowerCase();
      if (seenActiveBySkill.has(skillKey)) throw new Error(`Duplicate active skill check for skill: ${skillKey}`);
      seenActiveBySkill.add(skillKey);
    }
    if (!Array.isArray(check.questions) || check.questions.length === 0) {
      throw new Error(`Skill check ${cvKey} must contain at least one question`);
    }
    const questionIds = new Set();
    for (const q of check.questions) {
      if (!q || typeof q.id !== 'string' || !QUESTION_ID_REGEX.test(q.id) || questionIds.has(q.id)) {
        throw new Error(`Invalid or duplicate question id in ${cvKey}`);
      }
      questionIds.add(q.id);
      if (typeof q.prompt !== 'string' || !q.prompt.trim()) throw new Error(`Invalid question prompt in ${cvKey}`);
      if (!Array.isArray(q.options) || q.options.length < 2) throw new Error(`Invalid question options in ${cvKey}`);
      const optionIds = new Set();
      for (const opt of q.options) {
        if (!opt || typeof opt.id !== 'string' || !opt.id.trim() || optionIds.has(opt.id) || typeof opt.label !== 'string' || !opt.label.trim()) {
          throw new Error(`Invalid option in ${cvKey}:${q.id}`);
        }
        optionIds.add(opt.id);
      }
      if (typeof q.correctOptionId !== 'string' || !optionIds.has(q.correctOptionId)) {
        throw new Error(`Invalid correctOptionId in ${cvKey}:${q.id}`);
      }
    }
  }
}

export function createSkillCheckCatalogPort(catalog = DEFAULT_SKILL_CHECK_CATALOG) {
  validateCatalog(catalog);
  const frozen = Object.freeze(catalog.map((check) => Object.freeze({
    ...check,
    canonicalSkillCode: check.canonicalSkillCode.trim().toLowerCase(),
    isActive: check.isActive !== false,
    questions: Object.freeze(check.questions.map((q) => Object.freeze({
      ...q,
      options: Object.freeze(q.options.map((opt) => Object.freeze({ id: opt.id, label: opt.label }))),
    }))),
  })));

  function findActiveBySkillCode(skillCode) {
    if (typeof skillCode !== 'string' || !skillCode.trim()) return null;
    const normalized = skillCode.trim().toLowerCase();
    return frozen.find((check) => check.isActive && check.canonicalSkillCode === normalized) ?? null;
  }

  function findByCode(checkCode, version = null) {
    if (typeof checkCode !== 'string' || !CODE_REGEX.test(checkCode)) return null;
    if (version !== null && version !== undefined) {
      return frozen.find((check) => check.code === checkCode && check.version === version) ?? null;
    }
    return frozen.find((check) => check.code === checkCode && check.isActive) ?? null;
  }

  function toLearnerCheckDto(check) {
    if (!check) return null;
    return Object.freeze({
      code: check.code,
      version: check.version,
      canonicalSkillCode: check.canonicalSkillCode,
      title: check.title,
      passingScorePct: check.passingScorePct,
      questionCount: check.questions.length,
      questions: Object.freeze(check.questions.map((q) => Object.freeze({
        id: q.id,
        prompt: q.prompt,
        options: q.options.map((opt) => ({ id: opt.id, label: opt.label })),
      }))),
      disclaimer: SKILL_CHECK_DISCLAIMER,
    });
  }

  function gradeAttempt(check, answers) {
    if (!check || !Array.isArray(answers)) {
      throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Valid skill check answers are required' });
    }
    const questionsById = new Map(check.questions.map((q) => [q.id, q]));
    const providedById = new Map();
    for (const answer of answers) {
      if (!answer || typeof answer.questionId !== 'string' || typeof answer.optionId !== 'string') {
        throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Each answer must include questionId and optionId' });
      }
      if (!questionsById.has(answer.questionId)) {
        throw new AppError({
          statusCode: 422,
          code: 'VALIDATION_ERROR',
          message: 'Answer references an unknown question',
          details: [{ field: 'answers', issue: 'UNKNOWN_QUESTION', message: `Question '${answer.questionId}' is not part of this skill check.` }],
        });
      }
      if (providedById.has(answer.questionId)) {
        throw new AppError({
          statusCode: 422,
          code: 'VALIDATION_ERROR',
          message: 'Duplicate answer submitted for the same question',
          details: [{ field: 'answers', issue: 'DUPLICATE_QUESTION', message: `Duplicate answer for '${answer.questionId}'.` }],
        });
      }
      const question = questionsById.get(answer.questionId);
      if (!question.options.some((opt) => opt.id === answer.optionId)) {
        throw new AppError({
          statusCode: 422,
          code: 'VALIDATION_ERROR',
          message: 'Answer references an unknown option',
          details: [{ field: 'answers', issue: 'UNKNOWN_OPTION', message: `Option '${answer.optionId}' is invalid for '${answer.questionId}'.` }],
        });
      }
      providedById.set(answer.questionId, answer.optionId);
    }

    if (providedById.size !== check.questions.length) {
      throw new AppError({
        statusCode: 422,
        code: 'VALIDATION_ERROR',
        message: 'Answer every question before submitting the skill check',
        details: [{ field: 'answers', issue: 'MISSING_ANSWERS', message: 'All questions must be answered.' }],
      });
    }

    let correctCount = 0;
    const reviewGuidance = [];
    for (const question of check.questions) {
      if (providedById.get(question.id) === question.correctOptionId) {
        correctCount += 1;
      } else if (question.studyTip) {
        reviewGuidance.push(question.studyTip);
      }
    }
    const totalQuestions = check.questions.length;
    const scorePct = Math.round((correctCount / totalQuestions) * 100);
    const passed = scorePct >= check.passingScorePct;
    return Object.freeze({
      scorePct,
      passed,
      passingScorePct: check.passingScorePct,
      correctCount,
      totalQuestions,
      reviewGuidance: Object.freeze(reviewGuidance),
    });
  }

  return Object.freeze({
    findActiveBySkillCode,
    findByCode,
    toLearnerCheckDto,
    gradeAttempt,
  });
}
