// Once, after migration 016, on a database that already holds feedback: writes the sender
// pseudonym for existing linkages. Needs an account that may read the linkage table
// (SUPPORT_ADMIN_DB_USER / SUPPORT_ADMIN_DB_PASSWORD), never the runtime account.
import mysql from 'mysql2/promise';
import { createMysqlTlsConnectionOptions } from '../db/mysql-tls.js';
import { createSenderRefFactory } from '../modules/support/sender-ref.js';

const env = process.env;
if (!env.SUPPORT_ADMIN_DB_USER || !env.SUPPORT_ADMIN_DB_PASSWORD) {
  process.stderr.write('Set SUPPORT_ADMIN_DB_USER and SUPPORT_ADMIN_DB_PASSWORD.\n');
  process.exit(1);
}
const senderRef = createSenderRefFactory(env.SUPPORT_SENDER_REF_KEY);
const connection = await mysql.createConnection({
  host: env.MYSQL_HOST, port: Number(env.MYSQL_PORT), database: env.MYSQL_DATABASE,
  user: env.SUPPORT_ADMIN_DB_USER, password: env.SUPPORT_ADMIN_DB_PASSWORD,
  ...createMysqlTlsConnectionOptions({ networkHost: env.MYSQL_HOST, port: Number(env.MYSQL_PORT), caPath: env.MYSQL_SSL_CA, tlsServerName: env.MYSQL_TLS_SERVER_NAME }),
});
try {
  const [rows] = await connection.execute(
    `SELECT frl.feedback_id AS feedbackId, frl.sender_user_id AS senderId FROM feedback_restricted_linkages frl
     LEFT JOIN feedback_sender_refs fsr ON fsr.feedback_id = frl.feedback_id
     WHERE frl.linkage_status = 'active' AND fsr.feedback_id IS NULL`,
  );
  for (const row of rows) {
    await connection.execute('INSERT INTO feedback_sender_refs (feedback_id, sender_ref) VALUES (?, ?)', [row.feedbackId, senderRef(row.senderId)]);
  }
  process.stdout.write(`sender pseudonyms written: ${rows.length}\n`);
} finally {
  await connection.end();
}
