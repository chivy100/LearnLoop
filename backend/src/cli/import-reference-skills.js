/**
 * Adds the reviewed reference list (db/reference/it-skills.json) to the skill taxonomy.
 * Without --apply it only reports what would be added. Every change goes through the same service
 * as the admin screen, so it needs an active platform_admin and is written to the audit log.
 */
import { readFile } from 'node:fs/promises';
import { parseEnv } from '../config/env.js';
import { createDbGateway } from '../db/gateway.js';
import { createTaxonomyRepository } from '../modules/market/taxonomy.repository.js';
import { createTaxonomyService } from '../modules/market/taxonomy.service.js';
import { planReferenceImport } from '../modules/market/reference-skills.js';
import { createAuditWriter } from '../modules/trust-governance/audit-writer.js';

async function main() {
  const apply = process.argv.includes('--apply');
  const reference = JSON.parse(await readFile(new URL('../../../db/reference/it-skills.json', import.meta.url), 'utf8'));
  const dbGateway = createDbGateway({ config: parseEnv(process.env) });
  try {
    const service = createTaxonomyService({ repository: createTaxonomyRepository({ dbGateway }), auditWriter: createAuditWriter() });
    const plan = planReferenceImport(await service.publicList(), reference);
    process.stdout.write(`Skills to add: ${plan.skills.map((s) => s.name).join(', ') || 'none'}\n`);
    process.stdout.write(`Aliases to add: ${plan.aliases.map((a) => `${a.alias} -> ${a.skillName}`).join(', ') || 'none'}\n`);
    if (!apply) {
      process.stdout.write('Nothing was changed. Run again with --apply to add them.\n');
      return;
    }
    const admin = await dbGateway.withTransaction(async (tx) => {
      const [rows] = await tx.execute(
        `SELECT u.id FROM users u JOIN platform_role_grants g ON g.user_id = u.id
          WHERE u.status = 'active' AND g.role_code = 'platform_admin' AND g.status = 'active' ORDER BY u.id LIMIT 1`,
      );
      return rows[0];
    });
    if (!admin) throw new Error('No active platform_admin account');
    const authContext = { userId: String(admin.id) };
    const requestId = crypto.randomUUID();
    for (const { code, name, category } of plan.skills) await service.createSkill({ authContext, requestId, payload: { code, name, category } });
    const ids = new Map((await service.publicList()).skills.map((s) => [s.name.toLowerCase(), s.id]));
    for (const { alias, skillName } of plan.aliases) {
      await service.addAlias({ authContext, requestId, payload: { canonicalSkillId: ids.get(skillName.toLowerCase()), alias } });
    }
    process.stdout.write(`Added ${plan.skills.length} skills and ${plan.aliases.length} aliases.\n`);
  } finally {
    await dbGateway.close();
  }
}

main().catch((error) => {
  process.stderr.write(`[SKILL IMPORT ERROR] ${error?.code ?? 'IMPORT_FAILED'}: ${error?.message ?? 'Unknown error'}\n`);
  process.exitCode = 1;
});
