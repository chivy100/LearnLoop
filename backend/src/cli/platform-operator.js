import { createInterface } from 'node:readline/promises';
import { stdin as processStdin, stdout as processStdout, stderr as processStderr } from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseEnv } from '../config/env.js';
import { createDbGateway } from '../db/gateway.js';
import { AppError } from '../shared/errors/app-error.js';
import { createAuditWriter } from '../modules/trust-governance/audit-writer.js';
import { completeIfApproved, lockRequest, requestState } from '../modules/trust-governance/platform-governance.service.js';

/**
 * The operator channel: a person with server access who is not a party to the request. It does one
 * thing: provision the second or third Platform Admin while there are only one or two, by approving
 * the request an admin made. It never stands in for an approval of an ordinary appointment, and it creates no
 * account, no request and no grant of its own.
 *
 * Nothing here proves who the operator is. Server access and the written evidence are the control,
 * and both have to be checked by people.
 */
export const OPERATOR_CONFIRMATION = 'CONFIRM_OPERATOR_APPROVAL';

const stop = (code, message) => new AppError({ statusCode: 409, code, message });

/** The waiting request the operator channel may approve, or a refusal that says why not. */
async function operatorRequest(tx, requestPublicId) {
  const request = await lockRequest(tx, requestPublicId);
  if (!request || request.status !== 'pending' || Number(request.expired) === 1) throw stop('STATE_CONFLICT', 'No waiting request with this number');
  const state = await requestState(tx, request);
  if (!state.operatorMayApprove) throw stop('PROVISIONING_NOT_APPLICABLE', 'The operator channel only provisions a Platform Admin while there are fewer than three');
  return request;
}

/** Who a request concerns, so the operator sees it before approving anything. */
export async function describeOperatorRequest(tx, requestPublicId) {
  const request = await operatorRequest(tx, requestPublicId);
  const [[account]] = await tx.execute('SELECT display_name AS name, email_display AS email FROM users WHERE id = ?', [request.target_user_id]);
  return { roleCode: request.role_code, action: request.action, targetName: account.name, targetEmail: account.email };
}

export async function operatorApprove(tx, { auditWriter, operatorRef, requestPublicId }) {
  if (typeof operatorRef !== 'string' || operatorRef.trim().length < 6) throw stop('VALIDATION_ERROR', 'The operator and the evidence have to be named');
  const request = await operatorRequest(tx, requestPublicId);
  await tx.execute(
    "INSERT INTO platform_role_request_approvals (request_id, operator_ref, decision, decided_at) VALUES (?, ?, 'approve', UTC_TIMESTAMP(3))",
    [request.id, operatorRef.slice(0, 200)],
  );
  const after = await completeIfApproved(tx, request, { actorUserId: null, operatorRef: operatorRef.slice(0, 200) });
  await auditWriter.record({
    tx,
    actorUserId: null,
    actionCode: 'CLI_PLATFORM_ROLE_OPERATOR_APPROVAL',
    targetType: 'platform_role_request',
    targetRef: request.public_id,
    reasonText: operatorRef.slice(0, 200),
    metadata: { roleCode: request.role_code, action: request.action, approvalsReceived: after.received, approvalsRequired: after.required, status: after.status },
  });
  return { requestId: request.public_id, status: after.status, approvalsReceived: after.received, approvalsRequired: after.required };
}

export async function runPlatformOperatorCli({ env = process.env, argv = process.argv.slice(2), stdin = processStdin, stdout = processStdout } = {}) {
  if (argv.length > 0) throw new AppError({ statusCode: 400, code: 'BOOTSTRAP_ARGV_FORBIDDEN', message: 'This command accepts no command-line values' });
  const local = env.APP_ENV === 'development' && env.NODE_ENV === 'development' && env.MYSQL_DATABASE === 'learnloop_dev'
    && ['localhost', '127.0.0.1', '::1'].includes(env.MYSQL_HOST) && env.MYSQL_USER === 'learnloop_app';
  if (!local) throw new AppError({ statusCode: 403, code: 'BOOTSTRAP_LOCAL_ENV_REQUIRED', message: 'Local development environment is required' });
  if (!stdin.isTTY) throw new AppError({ statusCode: 400, code: 'BOOTSTRAP_TTY_REQUIRED', message: 'An interactive terminal is required' });
  const ask = async (prompt) => {
    const readline = createInterface({ input: stdin, output: stdout });
    try { return (await readline.question(prompt)).trim(); } finally { readline.close(); }
  };
  const requestPublicId = await ask('Request number to approve: ');
  const dbGateway = createDbGateway({ config: parseEnv(env) });
  try {
    const concerned = await dbGateway.withTransaction((tx) => describeOperatorRequest(tx, requestPublicId));
    stdout.write(`This request would ${concerned.action} ${concerned.roleCode} for ${concerned.targetName} <${concerned.targetEmail}>.\n`);
    const operator = await ask('Your name (the operator, who is neither the requester nor the account concerned): ');
    const evidence = await ask('Where the independent identity check is recorded (ticket or document number): ');
    const confirmation = await ask(`Type ${OPERATOR_CONFIRMATION} to continue: `);
    if (operator.length < 3 || evidence.length < 3 || confirmation !== OPERATOR_CONFIRMATION) {
      throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Operator, evidence reference and confirmation are required' });
    }
    const result = await dbGateway.withTransaction((tx) => operatorApprove(tx, { auditWriter: createAuditWriter(), operatorRef: `${operator} | ${evidence}`, requestPublicId }));
    stdout.write(`Recorded ${result.approvalsReceived} of ${result.approvalsRequired} approvals. Request is ${result.status}.\n`);
    return result;
  } finally {
    await dbGateway.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runPlatformOperatorCli().catch((error) => {
    processStderr.write(`Operator approval stopped${error?.code ? ` (${error.code})` : ''}.\n`);
    process.exitCode = 1;
  });
}
