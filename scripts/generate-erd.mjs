/**
 * Draws docs/erd.png from the live schema (read-only).
 * Usage: node --env-file=.env scripts/generate-erd.mjs
 * Run it with a database account that can see every table (the runtime account cannot see the
 * restricted support identity tables): set MYSQL_USER and MYSQL_PASSWORD for that one run.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mysql = createRequire(path.join(root, 'backend', 'package.json'))('mysql2/promise');
const env = process.env;
const conn = await mysql.createConnection({
  host: env.MYSQL_HOST, port: Number(env.MYSQL_PORT), user: env.MYSQL_USER, password: env.MYSQL_PASSWORD, database: env.MYSQL_DATABASE,
  ssl: { ca: readFileSync(env.MYSQL_SSL_CA), rejectUnauthorized: true, verifyIdentity: false },
});
const read = async (sql) => (await conn.query(sql))[0];
const columns = await read(`SELECT TABLE_NAME t, COLUMN_NAME c, COLUMN_KEY k FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION`);
const keys = await read(`SELECT TABLE_NAME t, CONSTRAINT_NAME n, COLUMN_NAME c, REFERENCED_TABLE_NAME rt, REFERENCED_COLUMN_NAME rc
  FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL
  ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION`);
await conn.end();

const DOMAINS = [
  ['Identity, organisation, audit', /^(users|credentials|user_security_tokens|auth_sessions|platform_role_grants|account_status_history|account_closure_requests|organizations|org_memberships|membership_roles|org_share_grants|audit_logs|email_outbox|user_notifications)$/],
  ['Market intelligence and AI', /^(ai_|data_sources|canonical_|skill_aliases|role_skill|taxonomy_|import_|job_|market_|watchlist)/],
  ['Personal growth', /^(learner_|career_|user_skills|skill_|membership_scoped|roadmap|learning_journals|consent_)/],
  ['Learning support and privacy', /^(learning_pulses|feedback_|support_|case_)/],
  ['Education and improvement', /^(education_|programs|cohort|instructor_|aggregate_|improvement_|proposal_|you_said)/],
  ['Community and moderation', /^(study_|group_|community_|post_|content_|moderation_)/],
  ['Onboarding and migration ledger', /./],
];
const tables = [...new Set(columns.map((row) => row.t))];
const domainOf = (table) => DOMAINS.findIndex(([, pattern]) => pattern.test(table));
const constraints = new Map();
for (const key of keys) {
  const id = `${key.t}.${key.n}`;
  if (!constraints.has(id)) constraints.set(id, { from: key.t, to: key.rt, columns: [] });
  constraints.get(id).columns.push(key.c);
}
const foreign = [...constraints.values()];

const WIDTH = 330; const GAP = 130; const HEAD = 24; const ROW = 16; const SPACE = 14;
const esc = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const panels = DOMAINS.map(([title], index) => {
  const own = tables.filter((table) => domainOf(table) === index);
  const boxes = new Map();
  const height = [44, 44];
  for (const table of own) {
    const rows = columns.filter((row) => row.t === table).map((row) => {
      const targets = [...new Set(foreign.filter((f) => f.from === table && f.columns.includes(row.c)).map((f) => f.to))];
      return { name: row.c, primary: row.k === 'PRI', unique: row.k === 'UNI', targets };
    }).filter((row) => row.primary || row.unique || row.targets.length);
    const side = height[0] <= height[1] ? 0 : 1;
    boxes.set(table, { side, x: side * (WIDTH + GAP), y: height[side], rows });
    height[side] += HEAD + rows.length * ROW + SPACE;
  }
  let svg = `<text x="0" y="22" class="title">${esc(title)} (${own.length})</text>`;
  // Lines only inside a panel; a reference to another domain is named on its column.
  for (const f of foreign) {
    const a = boxes.get(f.from); const b = boxes.get(f.to);
    if (!a || !b || f.from === f.to) continue;
    const ay = a.y + HEAD + Math.max(0, a.rows.findIndex((row) => f.columns.includes(row.name))) * ROW + ROW / 2;
    const by = b.y + HEAD / 2;
    const ax = a.side === 0 ? a.x + WIDTH : a.x;
    const bx = b.side === 0 ? b.x + WIDTH : b.x;
    const bend = (side) => (side === 0 ? 1 : -1) * (a.side === b.side ? 45 + Math.abs(ay - by) / 40 : GAP / 2);
    svg += `<path d="M${ax},${ay} C${ax + bend(a.side)},${ay} ${bx + bend(b.side)},${by} ${bx},${by}" class="link"/><circle cx="${bx}" cy="${by}" r="3" class="end"/>`;
  }
  for (const [table, box] of boxes) {
    svg += `<rect x="${box.x}" y="${box.y}" width="${WIDTH}" height="${HEAD + box.rows.length * ROW + 4}" rx="6" class="box"/>`
      + `<text x="${box.x + 10}" y="${box.y + 17}" class="name">${table}</text>`;
    box.rows.forEach((row, i) => {
      const tag = row.primary ? 'PK' : row.targets.length ? 'FK' : 'UK';
      const to = row.targets.filter((target) => !boxes.has(target));
      svg += `<text x="${box.x + 10}" y="${box.y + HEAD + i * ROW + 12}" class="row">${tag}  ${row.name}${to.length ? ` <tspan class="ref">→ ${to.join(', ')}</tspan>` : ''}</text>`;
    });
  }
  return { svg, width: WIDTH * 2 + GAP, height: Math.max(...height) };
});

const MARGIN = 60; const COLUMNS = 4;
const tops = Array(COLUMNS).fill(100);
let body = '';
for (const panel of [...panels].sort((a, b) => b.height - a.height)) {
  const column = tops.indexOf(Math.min(...tops));
  body += `<g transform="translate(${MARGIN + column * (panel.width + 2 * MARGIN)},${tops[column]})">${panel.svg}</g>`;
  tops[column] += panel.height + 40;
}
const width = COLUMNS * (WIDTH * 2 + GAP + 2 * MARGIN);
const height = Math.max(...tops) + 20;
const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff}svg{display:block;font-family:Segoe UI,Arial,sans-serif}
.h{font-size:34px;font-weight:700;fill:#0f3d3e}.title{font-size:19px;font-weight:700;fill:#0f3d3e}.box{fill:#eef6fb;stroke:#2b6c8f}
.name{font:700 13px Consolas,monospace;fill:#10324a}.row{font:11.5px Consolas,monospace;fill:#334155}.ref{fill:#9a3412}
.link{fill:none;stroke:#64748b;stroke-width:1.1;opacity:.75}.end{fill:#64748b}</style>
<svg width="${width}" height="${height}"><text x="${MARGIN}" y="56" class="h">LearnLoop entity relationships: ${tables.length} tables, ${foreign.length} foreign keys</text>${body}</svg>`;

const work = mkdtempSync(path.join(os.tmpdir(), 'learnloop-erd-'));
const page = path.join(work, 'erd.html');
writeFileSync(page, html);
const chrome = [env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((file) => file && existsSync(file));
if (!chrome) throw new Error('Set CHROME_PATH to a Chrome or Edge executable');
spawnSync(chrome, ['--headless', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${path.join(work, 'profile')}`, `--window-size=${width},${height}`, `--screenshot=${path.join(root, 'docs', 'erd.png')}`, pathToFileURL(page).href], { timeout: 120000 });
rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });

console.log(`${tables.length} tables, ${foreign.length} foreign keys, image ${width}x${height}`);
