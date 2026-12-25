import { AppError } from '../../http/error-envelope.js';
import {
  SENSITIVE_KEY_PATTERN,
  containsSensitiveStringValue,
} from '../../infra/logger.js';

// Synchronize with logger sensitive keys plus body/verbatim content bans
const AUDIT_EXTRA_FORBIDDEN_KEYS = /(?:^|_)body$|verbatim/i;
const AUDIT_ALLOWED_OUTCOMES = new Set(['success', 'denied', 'failed']);
const ASCII_REGEX = /^[\x20-\x7E]+$/;
const UUID_CHAR36_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertAuditFieldLength({ value, fieldName, maxLength, requireAscii = true, required = true }) {
  if (value === null || value === undefined) {
    if (required) {
      throw new AppError({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: `AuditWriter requires non-empty ${fieldName}`,
      });
    }
    return null;
  }

  if (typeof value !== 'string') {
    throw new AppError({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: `AuditWriter field ${fieldName} must be a string`,
    });
  }

  const trimmed = value.trim();
  if (required && trimmed.length === 0) {
    throw new AppError({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: `AuditWriter field ${fieldName} must not be empty`,
    });
  }

  if (trimmed.length > maxLength) {
    throw new AppError({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: `AuditWriter field ${fieldName} exceeds DDL column bound (${maxLength}) without truncation`,
    });
  }

  if (requireAscii && !ASCII_REGEX.test(trimmed)) {
    throw new AppError({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: `AuditWriter field ${fieldName} must conform to ASCII DDL column charset`,
    });
  }

  return trimmed;
}

/**
 * Recursively reject forbidden PII / secret keys and sensitive string values before persisting audit_logs.metadata_json.
 */
export function assertAuditMetadataSafe(metadata) {
  if (metadata === null || metadata === undefined) return null;
  if (!isPlainObject(metadata)) {
    throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Audit metadata must be a plain JSON object or null' });
  }

  const stack = [metadata];
  const seen = new WeakSet();

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || typeof current !== 'object') continue;
    if (seen.has(current)) {
      throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Circular audit metadata rejected' });
    }
    seen.add(current);

    if (Array.isArray(current)) {
      for (const item of current) {
        if (typeof item === 'string' && containsSensitiveStringValue(item)) {
          throw new AppError({
            statusCode: 500,
            code: 'INTERNAL_ERROR',
            message: 'Sensitive credential/PII value is forbidden inside immutable audit metadata',
          });
        }
        if (item && typeof item === 'object') {
          stack.push(item);
        }
      }
    } else {
      if (!isPlainObject(current)) {
        throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Audit metadata must contain only plain JSON values' });
      }
      for (const [key, val] of Object.entries(current)) {
        if (SENSITIVE_KEY_PATTERN.test(key) || AUDIT_EXTRA_FORBIDDEN_KEYS.test(key)) {
          throw new AppError({
            statusCode: 500,
            code: 'INTERNAL_ERROR',
            message: `Sensitive key "${key}" is forbidden in immutable audit metadata`,
          });
        }
        if (typeof val === 'string' && containsSensitiveStringValue(val)) {
          throw new AppError({
            statusCode: 500,
            code: 'INTERNAL_ERROR',
            message: `Sensitive value for key "${key}" is forbidden in immutable audit metadata`,
          });
        }
        if (val && typeof val === 'object') {
          stack.push(val);
        }
      }
    }
  }

  return metadata;
}

/**
 * Create a fail-closed Audit Writer interface binding to an active transaction executor.
 * Never truncates fields silently and never swallows DB write errors so the enclosing transaction rolls back on audit failure.
 */
export function createAuditWriter() {
  return Object.freeze({
    // An act by the sender of restricted feedback: no actor, no case, day precision.
    async recordAnonymous({ tx, organizationId = null, actionCode, outcome }) {
      if (!tx || typeof tx.execute !== 'function' || !AUDIT_ALLOWED_OUTCOMES.has(outcome)) {
        throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'AuditWriter requires a transaction and a valid outcome (fail-closed)' });
      }
      const safeActionCode = assertAuditFieldLength({ value: actionCode, fieldName: 'actionCode', maxLength: 80, requireAscii: true });
      return tx.execute(
        'INSERT INTO support_sender_events (organization_id, action_code, outcome, occurred_on) VALUES (?, ?, ?, UTC_DATE())',
        [organizationId, safeActionCode, outcome],
      );
    },

    async record({
      tx,
      requestId = null,
      actorUserId = null,
      organizationId = null,
      actionCode,
      targetType,
      targetRef,
      outcome = 'success',
      reasonText = null,
      metadata = null,
      ...unexpectedArgs
    }) {
      if (Object.prototype.hasOwnProperty.call(unexpectedArgs, 'createdAt')) {
        throw new AppError({
          statusCode: 500,
          code: 'INTERNAL_ERROR',
          message: 'audit_logs.created_at is governed solely by MySQL UTC_TIMESTAMP(3) and must not be passed by callers',
        });
      }
      if (!tx || typeof tx.execute !== 'function') {
        throw new AppError({
          statusCode: 500,
          code: 'INTERNAL_ERROR',
          message: 'AuditWriter requires active transactional executor (fail-closed)',
        });
      }

      if (requestId !== null && requestId !== undefined) {
        const checkedReqId = assertAuditFieldLength({ value: String(requestId), fieldName: 'requestId', maxLength: 36, requireAscii: true });
        if (!UUID_CHAR36_REGEX.test(checkedReqId)) {
          throw new AppError({
            statusCode: 500,
            code: 'INTERNAL_ERROR',
            message: 'AuditWriter requestId must conform to CHAR(36) UUID format',
          });
        }
      }

      const safeActionCode = assertAuditFieldLength({ value: actionCode, fieldName: 'actionCode', maxLength: 80, requireAscii: true });
      const safeTargetType = assertAuditFieldLength({ value: targetType, fieldName: 'targetType', maxLength: 64, requireAscii: true });
      const safeTargetRef = assertAuditFieldLength({
        value: targetRef === null || targetRef === undefined ? targetRef : String(targetRef),
        fieldName: 'targetRef',
        maxLength: 128,
        requireAscii: true,
      });

      if (!AUDIT_ALLOWED_OUTCOMES.has(outcome)) {
        throw new AppError({
          statusCode: 500,
          code: 'INTERNAL_ERROR',
          message: `Invalid audit_logs.outcome enum value: ${String(outcome)}`,
        });
      }

      const safeReasonText = assertAuditFieldLength({
        value: reasonText,
        fieldName: 'reasonText',
        maxLength: 500,
        requireAscii: false,
        required: false,
      });
      if (safeReasonText !== null && containsSensitiveStringValue(safeReasonText)) {
        throw new AppError({
          statusCode: 500,
          code: 'INTERNAL_ERROR',
          message: 'Sensitive credential/PII value is forbidden in immutable audit reason_text',
        });
      }

      const safeMetadata = assertAuditMetadataSafe(metadata);
      const metadataJson = safeMetadata === null ? null : JSON.stringify(safeMetadata);

      return tx.execute(
        'INSERT INTO audit_logs (request_id, actor_user_id, organization_id, action_code, target_type, target_ref, outcome, reason_text, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          requestId ?? null,
          actorUserId,
          organizationId,
          safeActionCode,
          safeTargetType,
          safeTargetRef,
          outcome,
          safeReasonText,
          metadataJson,
        ],
      );
    },
  });
}
