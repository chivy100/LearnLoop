import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Static check: a missing privilege only shows up at run time, as a rolled back request.
const root = fileURLToPath(new URL('../../../', import.meta.url));
const sources = (directory) => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(directory, entry.name);
  if (entry.isDirectory()) return sources(full);
  return entry.name.endsWith('.js') && !/cli|migrator/u.test(full.slice(root.length)) ? [full] : [];
});

const everySource = (directory) => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(directory, entry.name);
  if (entry.isDirectory()) return everySource(full);
  return entry.name.endsWith('.js') ? [full] : [];
});

test('the runtime account is granted every operation the backend performs on a table', () => {
  const grantSql = readFileSync(path.join(root, 'db/provision/03_app_grants.sql'), 'utf8');
  const grants = new Map();
  for (const [, operations, table] of grantSql.matchAll(/GRANT (.+?) ON learnloop_dev\.(\w+)/gu)) {
    // Column grants read `UPDATE (a, b)`; only the operation matters here.
    const names = operations.replace(/\s*\([^)]*\)/gu, '').split(',').map((item) => item.trim());
    grants.set(table, new Set([...(grants.get(table) ?? []), ...names]));
  }
  const patterns = [
    ['SELECT', /\b(?:FROM|JOIN)\s+`?(\w+)`?/gu],
    ['INSERT', /\bINSERT\s+(?:IGNORE\s+)?INTO\s+`?(\w+)`?/gu],
    ['UPDATE', /\bUPDATE\s+`?(\w+)`?(?:\s+(?:AS\s+)?\w+)?(?:\s+(?:INNER |LEFT )?JOIN[\s\S]{0,200}?)?\s+SET\b/gu],
    ['DELETE', /\bDELETE\s+FROM\s+`?(\w+)`?/gu],
  ];
  const missing = [];
  for (const file of sources(path.join(root, 'backend/src'))) {
    const code = readFileSync(file, 'utf8');
    for (const [operation, pattern] of patterns) {
      for (const [, table] of code.matchAll(pattern)) {
        if (grants.has(table) && !grants.get(table).has(operation)) missing.push(`${operation} ${table} (${path.basename(file)})`);
      }
    }
  }
  assert.ok(grants.size > 50);
  assert.deepEqual(missing, []);
});

test('the runtime account holds no privilege that the code never uses', () => {
  const grantSql = readFileSync(path.join(root, 'db/provision/03_app_grants.sql'), 'utf8');
  const shape = /^GRANT ((?:SELECT|INSERT|UPDATE|DELETE)(?:, (?:SELECT|INSERT|UPDATE|DELETE))*(?: \([a-z_, ]+\))?) ON learnloop_dev\.(\w+) TO 'learnloop_app'@'localhost';$/u;
  const statements = grantSql.split(/\r?\n/u).filter((line) => line.trim() && !line.startsWith('--'));
  // One table per statement: no schema or global grants, no DDL, no GRANT OPTION.
  assert.deepEqual(statements.filter((line) => !shape.test(line)), []);

  // Everything that connects as the runtime account. The migration runner has its own account
  // and db-status tolerates a denied table.
  const code = [...everySource(path.join(root, 'backend/src')), ...everySource(path.join(root, 'db/seeds'))]
    .filter((file) => !/migrate|db-status/u.test(file.slice(root.length)))
    .map((file) => readFileSync(file, 'utf8'));
  const literals = code.flatMap((text) => text.match(/`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\\n])*'/gu) ?? []);
  const joined = code.join('\n');
  const locking = code.filter((text) => text.includes('FOR UPDATE'));
  const used = {
    SELECT: (table) => new RegExp(`\\b(?:FROM|JOIN)\\s+\`?${table}\\b|'${table}'`, 'u').test(joined),
    INSERT: (table) => new RegExp(`\\bINSERT\\s+(?:IGNORE\\s+)?INTO\\s+\`?${table}\\b`, 'u').test(joined),
    DELETE: (table) => new RegExp(`\\bDELETE\\s+FROM\\s+\`?${table}\\b`, 'u').test(joined),
    // A locking read needs UPDATE too; the lock clause is often appended to the statement.
    UPDATE: (table) => new RegExp(`\\bUPDATE\\s+\`?${table}\\b`, 'u').test(joined)
      || literals.some((sql) => new RegExp(`\\bINTO\\s+${table}\\b[\\s\\S]*ON DUPLICATE KEY UPDATE`, 'u').test(sql))
      || locking.some((text) => new RegExp(`\\b(?:FROM|JOIN)\\s+${table}\\b|'${table}'`, 'u').test(text)),
  };
  const unused = statements.flatMap((line) => {
    const [, operations, table] = shape.exec(line);
    return operations.replace(/ \([^)]*\)/u, '').split(', ').filter((operation) => !used[operation](table)).map((operation) => `${operation} ${table}`);
  });
  assert.deepEqual(unused, []);
  // the runtime account cannot read the identity linkage or touch approvals.
  assert.match(grantSql, /^GRANT INSERT ON learnloop_dev\.feedback_restricted_linkages /mu);
  assert.doesNotMatch(grantSql, /ON learnloop_dev\.support_exceptional_approvals /u);
  assert.equal((grantSql.match(/ON learnloop_dev\.feedback_restricted_linkages /gu) ?? []).length, 1);
});
