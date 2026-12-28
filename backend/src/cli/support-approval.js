// Out-of-app tool of the independent Security & Privacy Approver.
// Runs as learnloop_approver, which can only execute the issue, revoke and release routines.
// Run from backend/ with APPROVER_DB_PASSWORD set; the database address comes from the root .env.
//   node --env-file=../.env src/cli/support-approval.js issue --case <caseRef> --executor <userPublicId> --approver <name> [--ttl 15]
//        [--defer-reason "<why the sender is not told yet>" --follow-up-days 30]
//   node --env-file=../.env src/cli/support-approval.js revoke --id <approvalId> --reason-code <CODE> --approver <name>
//   node --env-file=../.env src/cli/support-approval.js release-notice --id <approvalId> --approver <name>
import { createHash, randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import mysql from 'mysql2/promise';
import { createMysqlTlsConnectionOptions } from '../db/mysql-tls.js';

const USAGE = 'Usage: support-approval.js <issue|revoke|release-notice> [options]; see the header of this file';

export function createApproval() {
  const token = randomBytes(32).toString('base64url');
  return { token, sha256: createHash('sha256').update(token, 'utf8').digest('hex') };
}

export function parseApprovalCommand(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      case: { type: 'string' }, executor: { type: 'string' }, approver: { type: 'string' }, ttl: { type: 'string', default: '15' },
      'defer-reason': { type: 'string' }, 'follow-up-days': { type: 'string' }, id: { type: 'string' }, 'reason-code': { type: 'string' },
    },
  });
  const [command] = positionals;
  const need = (name) => {
    if (!values[name]) throw new Error(`--${name} is required. ${USAGE}`);
    return values[name];
  };
  if (command === 'issue') {
    const defer = Boolean(values['defer-reason']);
    return { command, params: [need('case'), need('executor'), Number(values.ttl), need('approver'), defer ? 'defer' : 'notify',
      defer ? values['defer-reason'] : null, defer ? Number(need('follow-up-days')) : null] };
  }
  if (command === 'revoke') return { command, params: [need('id'), need('reason-code'), need('approver')] };
  if (command === 'release-notice') return { command, params: [need('id'), need('approver')] };
  throw new Error(USAGE);
}

async function main() {
  const { command, params } = parseApprovalCommand(process.argv.slice(2));
  const env = process.env;
  if (!env.APPROVER_DB_PASSWORD) throw new Error('Set APPROVER_DB_PASSWORD for the learnloop_approver account.');
  const connection = await mysql.createConnection({
    host: env.MYSQL_HOST, port: Number(env.MYSQL_PORT), database: env.MYSQL_DATABASE,
    user: env.APPROVER_DB_USER || 'learnloop_approver', password: env.APPROVER_DB_PASSWORD,
    ...createMysqlTlsConnectionOptions({ networkHost: env.MYSQL_HOST, port: Number(env.MYSQL_PORT), caPath: env.MYSQL_SSL_CA, tlsServerName: env.MYSQL_TLS_SERVER_NAME }),
  });
  try {
    if (command === 'issue') {
      const approval = createApproval();
      const [results] = await connection.execute('CALL sp_issue_support_approval(?, ?, ?, ?, ?, ?, ?, ?)', [approval.sha256, ...params]);
      const row = results[0][0];
      // The only time the reference exists in clear; only its hash is stored.
      process.stdout.write(`approval id: ${row.approval_id}\nexpires (UTC): ${new Date(row.expires_at).toISOString()}\n`
        + `approval reference (hand to the executing administrator over a secure channel, shown once):\n${approval.token}\n`);
    } else if (command === 'revoke') {
      const [results] = await connection.execute('CALL sp_revoke_support_approval(?, ?, ?)', params);
      if (Number(results[0][0].revoked) !== 1) throw new Error('Nothing revoked: the approval is unknown, already used or already revoked.');
      process.stdout.write('revoked\n');
    } else {
      const [results] = await connection.execute('CALL sp_release_disclosure_notice(?, ?)', params);
      if (Number(results[0][0].released) !== 1) throw new Error('Nothing released: no deferred notice for that approval.');
      process.stdout.write('sender notice released\n');
    }
  } finally {
    await connection.end();
  }
}

if (process.argv[1]?.endsWith('support-approval.js')) {
  main().catch((error) => {
    process.stderr.write(`support-approval: ${error.message}\n`);
    process.exit(1);
  });
}
