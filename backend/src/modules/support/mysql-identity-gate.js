import { AppError } from '../../shared/errors/app-error.js';

// Routine missing, or not executable by the runtime account: the deployment has no identity boundary.
const NOT_PROVISIONED = new Set(['ER_SP_DOES_NOT_EXIST', 'ER_PROCACCESS_DENIED_ERROR']);

/**
 * The only path from the runtime to a feedback sender's identity.
 * The routine checks the approval, consumes it and writes the audit row, and commits all
 * three before it returns anything, so it runs on its own connection, never inside a
 * caller transaction.
 */
export function createMysqlIdentityGate({ dbGateway } = {}) {
  if (typeof dbGateway?.withConnection !== 'function') {
    throw new TypeError('createMysqlIdentityGate requires a database gateway');
  }
  return Object.freeze({
    async reveal({ approvalRefSha256, caseRef, actorUserId, reason, requestId }) {
      let results;
      try {
        [results] = await dbGateway.withConnection((connection) => connection.execute(
          'CALL sp_reveal_feedback_identity(?, ?, ?, ?, ?)',
          [approvalRefSha256, caseRef, actorUserId, reason, requestId],
        ));
      } catch (error) {
        if (NOT_PROVISIONED.has(error?.code) || NOT_PROVISIONED.has(error?.cause?.code)) {
          throw new AppError({
            statusCode: 503,
            code: 'APPROVAL_STORE_NOT_CONFIGURED',
            message: 'Exceptional access is not provisioned on this deployment',
          });
        }
        throw error;
      }
      const row = results?.[0]?.[0];
      if (!row) {
        throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Exceptional access returned no outcome' });
      }
      return row;
    },
  });
}
