import crypto from 'node:crypto';
import { createArbeitnowAdapter } from './arbeitnow.adapter.js';
import { createEscoAdapter } from './esco.adapter.js';
import { createJobicyAdapter } from './jobicy.adapter.js';
import { createRemotiveAdapter } from './remotive.adapter.js';
import { createWorldBankAdapter } from './worldbank.adapter.js';
import { buildSkillMatcher } from './skill-matching.js';

export function createDefaultProviderRegistry(options = {}) {
  return Object.freeze([
    createRemotiveAdapter(options),
    createArbeitnowAdapter(options),
    createJobicyAdapter(options),
    createEscoAdapter(options),
    createWorldBankAdapter(options),
  ]);
}

function toMysqlDatetimeUtc(isoString) {
  if (!isoString) return null;
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 23).replace('T', ' ');
}

function deterministicUuidFromSeed(seed) {
  const hash = crypto.createHash('sha256').update(seed, 'utf8').digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

/**
 * Analyze cross-source duplicate fingerprints across job records without removing provenance.
 */
export function summarizeCrossSourceDuplicates(jobRecords) {
  const groups = new Map();
  for (const job of jobRecords) {
    if (!job.dedupFingerprint) continue;
    const list = groups.get(job.dedupFingerprint) ?? [];
    list.push(job);
    groups.set(job.dedupFingerprint, list);
  }
  let duplicateGroups = 0;
  let crossSourceOverlapCount = 0;
  for (const list of groups.values()) {
    if (list.length > 1) {
      duplicateGroups += 1;
      const distinctSources = new Set(list.map((j) => j.sourceKey));
      if (distinctSources.size > 1) crossSourceOverlapCount += list.length;
    }
  }
  return Object.freeze({
    uniqueFingerprints: groups.size,
    duplicateGroups,
    crossSourceOverlapCount,
  });
}

/** Share of the synced postings that mention each approved skill. */
function rankSkills(postingsBySkill, skillNames, sampleSize) {
  return [...postingsBySkill]
    .map(([skillId, count]) => ({ label: skillNames.get(skillId), count, ratioPct: ((count / sampleSize) * 100).toFixed(1) }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, 12);
}

/**
 * Run isolated sync across selected verified providers.
 * Partial failure of one provider NEVER aborts other providers and NEVER falls back to Demo Data.
 */
export async function runMarketProviderSync({
  providers = null,
  selectedIds = null,
  limit = 25,
  timeoutMs = 12_000,
  maxRetries = 2,
  now = () => new Date(),
  fetchImpl = globalThis.fetch,
} = {}) {
  const registry = providers ?? createDefaultProviderRegistry({ now, fetchImpl });
  const filterSet = Array.isArray(selectedIds) && selectedIds.length > 0
    ? new Set(selectedIds.map((id) => String(id).trim().toLowerCase()))
    : null;
  const targets = filterSet
    ? registry.filter((adapter) => filterSet.has(adapter.id.toLowerCase()))
    : registry;

  const startedAt = now().toISOString();
  const providerResults = [];
  const jobRecords = [];
  const taxonomyRecords = [];
  const indicatorRecords = [];

  for (const adapter of targets) {
    try {
      const result = await adapter.fetch({ limit, timeoutMs, maxRetries });
      providerResults.push({
        provider: adapter.id,
        category: adapter.category,
        sourceKey: adapter.source.sourceKey,
        sourceName: adapter.source.name ?? adapter.source.sourceName ?? null,
        referenceUrl: adapter.source.referenceUrl ?? null,
        evidenceReferenceUrl: adapter.source.evidenceReferenceUrl ?? null,
        status: 'VERIFIED_ACTIVE',
        ok: true,
        httpStatus: result.httpStatus,
        durationMs: result.durationMs,
        attempts: result.attempts,
        rawCount: result.rawCount,
        normalizedCount: result.records.length,
        rejectedExternalIds: result.rejectedExternalIds ?? [],
        sourceLastUpdate: result.sourceLastUpdate ?? null,
        collectedAt: result.collectedAt,
        refreshCadence: adapter.source.refreshCadence,
        attributionText: adapter.source.attributionText,
        errorCode: null,
        errorMessage: null,
      });

      if (adapter.category === 'job_postings') jobRecords.push(...result.records);
      else if (adapter.category === 'taxonomy_reference') taxonomyRecords.push(...result.records);
      else if (adapter.category === 'labor_statistics') indicatorRecords.push(...result.records);
    } catch (err) {
      providerResults.push({
        provider: adapter.id,
        category: adapter.category,
        sourceKey: adapter.source.sourceKey,
        referenceUrl: adapter.source.referenceUrl ?? null,
        evidenceReferenceUrl: adapter.source.evidenceReferenceUrl ?? null,
        status: err?.code === 'PROVIDER_RATE_LIMITED' ? 'TEMPORARILY_UNAVAILABLE' : 'ERROR',
        ok: false,
        httpStatus: err?.httpStatus ?? null,
        durationMs: null,
        attempts: null,
        rawCount: 0,
        normalizedCount: 0,
        sourceLastUpdate: null,
        collectedAt: now().toISOString(),
        refreshCadence: adapter.source.refreshCadence,
        attributionText: adapter.source.attributionText,
        errorCode: err?.code || err?.name || 'PROVIDER_FETCH_FAILED',
        errorMessage: err?.message || 'Provider fetch failed',
      });
    }
  }

  const dedupSummary = summarizeCrossSourceDuplicates(jobRecords);
  const trackCounts = {};
  const levelCounts = {};
  const skillCounts = {};
  let freshnessKnownCount = 0;
  let freshnessUnknownCount = 0;

  for (const job of jobRecords) {
    if (job.freshnessStatus === 'known') freshnessKnownCount += 1;
    else freshnessUnknownCount += 1;
    if (job.domainTrack) trackCounts[job.domainTrack] = (trackCounts[job.domainTrack] ?? 0) + 1;
    levelCounts[job.careerLevel] = (levelCounts[job.careerLevel] ?? 0) + 1;
    for (const rawSkill of job.skillsRaw ?? []) {
      const k = rawSkill.trim();
      if (k) skillCounts[k] = (skillCounts[k] ?? 0) + 1;
    }
  }

  const topSkills = Object.entries(skillCounts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([label, count]) => ({
      label,
      count,
      ratioPct: jobRecords.length ? ((count / jobRecords.length) * 100).toFixed(1) : '0.0',
    }));

  return Object.freeze({
    startedAt,
    completedAt: now().toISOString(),
    dataMode: 'real',
    syntheticMixed: false,
    providersSucceeded: providerResults.filter((p) => p.ok).length,
    providersFailed: providerResults.filter((p) => !p.ok).length,
    providerResults,
    totals: Object.freeze({
      jobRecords: jobRecords.length,
      taxonomyRecords: taxonomyRecords.length,
      indicatorRecords: indicatorRecords.length,
      freshnessKnownCount,
      freshnessUnknownCount,
    }),
    dedupSummary,
    trackCounts,
    levelCounts,
    topSkills,
    jobRecords,
    taxonomyRecords,
    indicatorRecords,
  });
}

/**
 * Idempotently persist synced REAL provider records into MySQL using existing schema (002 + 012).
 * Keeps source_kind='real' strictly separated from 'synthetic' demo data.
 */
export async function persistMarketSyncToDb({ dbGateway, syncResult, actorUserId = null }) {
  if (!dbGateway || typeof dbGateway.withTransaction !== 'function') {
    throw new Error('persistMarketSyncToDb requires dbGateway.withTransaction');
  }
  if (!syncResult || syncResult.dataMode !== 'real') {
    throw new Error('persistMarketSyncToDb requires a real-data syncResult');
  }

  const counters = {
    dataSourcesUpserted: 0,
    canonicalRolesCreated: 0,
    jobsInserted: 0,
    jobsUpdated: 0,
    jobsDeactivated: 0,
    reportsUpserted: 0,
  };

  return dbGateway.withTransaction(async (tx) => {
    let resolvedActorId = actorUserId;
    if (!resolvedActorId) {
      const [admins] = await tx.execute(
        `SELECT u.id FROM users u
         JOIN platform_role_grants prg ON prg.user_id = u.id
         WHERE u.status = 'active' AND prg.role_code = 'platform_admin' AND prg.status = 'active'
         ORDER BY u.id ASC LIMIT 1`,
      );
      if (!admins[0]) {
        const err = new Error('No active platform_admin user found to own real data_sources rows');
        err.code = 'MISSING_PLATFORM_ADMIN_OWNER';
        throw err;
      }
      resolvedActorId = admins[0].id;
    }

    const sourceIdsByKey = new Map();
    const allSources = syncResult.providerResults.map((r) => {
      const matchingJob = syncResult.jobRecords.find((j) => j.sourceKey === r.sourceKey);
      return { result: r, sourceKey: r.sourceKey, hasJobs: Boolean(matchingJob) };
    });

    for (const entry of allSources) {
      const r = entry.result;
      const [existing] = await tx.execute('SELECT id FROM data_sources WHERE source_key = ? LIMIT 1', [r.sourceKey]);
      const generatedName = r.provider.toUpperCase() + ' Verified Real Source';
      const sourceName = (r.sourceName ?? generatedName).slice(0, 150);
      if (existing[0]) {
        await tx.execute('UPDATE data_sources SET name = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND name = ?', [sourceName, existing[0].id, generatedName]);
        sourceIdsByKey.set(r.sourceKey, existing[0].id);
        continue;
      }
      const [ins] = await tx.execute(
        `INSERT INTO data_sources
          (source_key, name, publisher_owner, reference_url, evidence_reference_url,
           source_kind, geography_default, tos_legal_basis, tos_data_rights_notes,
           status, created_by_user_id, verified_by_user_id, verified_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'real', ?, ?, ?, 'verified_active', ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [
          r.sourceKey,
          sourceName,
          r.provider,
          r.referenceUrl ?? null,
          r.evidenceReferenceUrl ?? null,
          r.sourceKey === 'worldbank-vnm-labor-stats' ? 'vn_onsite_hybrid'
            : (r.sourceKey === 'arbeitnow-job-board' || r.sourceKey === 'eu-esco-taxonomy') ? 'international_labeled'
              : 'vn_eligible_remote',
          r.attributionText.slice(0, 500),
          `Auto-registered by LearnLoop real-data sync (cadence: ${r.refreshCadence}).`,
          resolvedActorId,
          resolvedActorId,
        ],
      );
      sourceIdsByKey.set(r.sourceKey, ins.insertId);
      counters.dataSourcesUpserted += 1;
    }

    // Ensure canonical role rows for deterministic classification.
    const roleIdsByCode = new Map();
    for (const job of syncResult.jobRecords) {
      if (!job.roleCode || roleIdsByCode.has(job.roleCode)) continue;
      // An active role with the same name is reused, so a role is never listed twice.
      const [existingRole] = await tx.execute(
        "SELECT id FROM canonical_roles WHERE code = ? OR (name = ? AND status = 'active') ORDER BY code = ? DESC, id LIMIT 1",
        [job.roleCode, job.roleName || job.roleCode, job.roleCode],
      );
      if (existingRole[0]) {
        roleIdsByCode.set(job.roleCode, existingRole[0].id);
      } else {
        const [insRole] = await tx.execute(
          `INSERT INTO canonical_roles (code, name, domain_track, status, created_at, updated_at)
           VALUES (?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          [job.roleCode, job.roleName || job.roleCode, job.domainTrack || 'software_engineering'],
        );
        roleIdsByCode.set(job.roleCode, insRole.insertId);
        counters.canonicalRolesCreated += 1;
      }
    }

    // Source tags are linked only to skills the taxonomy already holds (by name or alias).
    const skillNames = new Map();
    const skillTerms = [];
    if (syncResult.jobRecords.length > 0) {
      const [skills] = await tx.execute(
        `SELECT name AS term, id, name FROM canonical_skills WHERE status = 'active'
         UNION SELECT a.alias_display, s.id, s.name FROM skill_aliases a JOIN canonical_skills s ON s.id = a.canonical_skill_id AND s.status = 'active'`,
      );
      for (const skill of skills) {
        skillNames.set(skill.id, skill.name);
        skillTerms.push({ id: skill.id, term: skill.term });
      }
    }
    const matchSkills = buildSkillMatcher(skillTerms);
    const postingsBySkill = new Map();

    const jobsContributedBySource = new Map();
    for (const job of syncResult.jobRecords) {
      const dataSourceId = sourceIdsByKey.get(job.sourceKey);
      if (!dataSourceId) continue;
      const roleId = job.roleCode ? (roleIdsByCode.get(job.roleCode) ?? null) : null;
      const [existing] = await tx.execute(
        'SELECT id FROM job_postings WHERE data_source_id = ? AND external_record_id = ? LIMIT 1',
        [dataSourceId, job.externalRecordId],
      );
      if (existing[0]) {
        await tx.execute(
          `UPDATE job_postings
           SET title = ?, company_name = ?, canonical_role_id = ?, career_level = ?,
               geography_scope = ?, location_label = ?, salary_min = ?, salary_max = ?, currency_code = ?,
               description_summary = ?, source_url = ?, collected_at = ?, source_published_at = ?,
               source_updated_at = ?, freshness_status = ?, dedup_fingerprint = ?, fingerprint_version = ?,
               is_active = 1, updated_at = UTC_TIMESTAMP(3)
           WHERE id = ?`,
          [
            job.title, job.companyName, roleId, job.careerLevel,
            job.geographyScope, job.locationLabel, job.salaryMin, job.salaryMax, job.currencyCode,
            job.descriptionSummary, job.sourceUrl, toMysqlDatetimeUtc(job.collectedAt),
            toMysqlDatetimeUtc(job.sourcePublishedAt), toMysqlDatetimeUtc(job.sourceUpdatedAt),
            job.freshnessStatus, job.dedupFingerprint, job.fingerprintVersion, existing[0].id,
          ],
        );
        counters.jobsUpdated += 1;
      } else {
        await tx.execute(
          `INSERT INTO job_postings
            (data_source_id, external_record_id, title, company_name, canonical_role_id, career_level,
             geography_scope, location_label, salary_min, salary_max, currency_code, description_summary,
             source_url, collected_at, source_published_at, source_updated_at, freshness_status,
             dedup_fingerprint, fingerprint_version, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          [
            dataSourceId, job.externalRecordId, job.title, job.companyName, roleId, job.careerLevel,
            job.geographyScope, job.locationLabel, job.salaryMin, job.salaryMax, job.currencyCode,
            job.descriptionSummary, job.sourceUrl, toMysqlDatetimeUtc(job.collectedAt),
            toMysqlDatetimeUtc(job.sourcePublishedAt), toMysqlDatetimeUtc(job.sourceUpdatedAt),
            job.freshnessStatus, job.dedupFingerprint, job.fingerprintVersion,
          ],
        );
        counters.jobsInserted += 1;
      }
      const skillIds = matchSkills(job.matchText ?? [job.title, ...(job.skillsRaw ?? [])].join('\n'));
      for (const skillId of skillIds) postingsBySkill.set(skillId, (postingsBySkill.get(skillId) ?? 0) + 1);
      for (const skillId of skillIds) {
        await tx.execute(
          `INSERT IGNORE INTO job_posting_skills (job_posting_id, canonical_skill_id, extraction_source)
           SELECT id, ?, 'import' FROM job_postings WHERE data_source_id = ? AND external_record_id = ?`,
          [skillId, dataSourceId, job.externalRecordId],
        );
      }
      jobsContributedBySource.set(dataSourceId, (jobsContributedBySource.get(dataSourceId) ?? 0) + 1);
    }

    // A posting the source still lists but the IT filter now rejects is withdrawn, not deleted.
    for (const provider of syncResult.providerResults) {
      const dataSourceId = sourceIdsByKey.get(provider.sourceKey);
      for (const externalId of (dataSourceId ? provider.rejectedExternalIds ?? [] : [])) {
        const [result] = await tx.execute(
          'UPDATE job_postings SET is_active = 0, updated_at = UTC_TIMESTAMP(3) WHERE data_source_id = ? AND external_record_id = ? AND is_active = 1',
          [dataSourceId, externalId],
        );
        counters.jobsDeactivated += result?.affectedRows ?? 0;
      }
    }

    // Create/refresh one daily REAL-only market report snapshot (strictly excluding synthetic sources).
    if (syncResult.totals.jobRecords > 0) {
      const periodDate = syncResult.completedAt.slice(0, 10);
      const reportPublicId = deterministicUuidFromSeed(`learnloop-real-market-report:${periodDate}`);
      const snapshotJson = JSON.stringify({
        dataMode: 'real',
        syntheticMixed: false,
        topMetrics: rankSkills(postingsBySkill, skillNames, syncResult.totals.jobRecords),
        trackCounts: syncResult.trackCounts,
        levelCounts: syncResult.levelCounts,
        dedupSummary: syncResult.dedupSummary,
        laborIndicators: syncResult.indicatorRecords.slice(0, 5),
        escoSampleCount: syncResult.taxonomyRecords.length,
        collectedRange: { start: syncResult.startedAt, end: syncResult.completedAt },
      });
      const contributing = syncResult.providerResults
        .filter((provider) => jobsContributedBySource.has(sourceIdsByKey.get(provider.sourceKey)))
        .map((provider) => provider.provider);
      const provenanceSummary = `Job postings from ${contributing.length} external source(s): ${contributing.join(', ')}. ESCO and World Bank results, when fetched, are reference data, not job postings. Zero synthetic demo records mixed.`;

      const [existingReport] = await tx.execute(
        'SELECT id FROM market_reports WHERE public_id = ? LIMIT 1',
        [reportPublicId],
      );
      let reportId;
      if (existingReport[0]) {
        reportId = existingReport[0].id;
        await tx.execute(
          `UPDATE market_reports
           SET sample_size = ?, freshness_unknown_count = ?, provenance_summary = ?,
               metrics_snapshot_json = ?, generated_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
           WHERE id = ?`,
          [syncResult.totals.jobRecords, syncResult.totals.freshnessUnknownCount, provenanceSummary, snapshotJson, reportId],
        );
      } else {
        const [insReport] = await tx.execute(
          `INSERT INTO market_reports
            (public_id, canonical_role_id, geography_scope, period_start_date, period_end_date,
             sample_size, freshness_unknown_count, provenance_summary, metrics_snapshot_json,
             generated_by_user_id, generated_at, created_at, updated_at)
           VALUES (?, NULL, 'all_v1_separated', ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          [
            reportPublicId, periodDate, periodDate,
            syncResult.totals.jobRecords, syncResult.totals.freshnessUnknownCount,
            provenanceSummary, snapshotJson, resolvedActorId,
          ],
        );
        reportId = insReport.insertId;
      }

      for (const [dataSourceId, count] of jobsContributedBySource.entries()) {
        const [mrs] = await tx.execute(
          'SELECT id FROM market_report_sources WHERE market_report_id = ? AND data_source_id = ? LIMIT 1',
          [reportId, dataSourceId],
        );
        if (mrs[0]) {
          await tx.execute(
            'UPDATE market_report_sources SET record_count_contributed = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?',
            [count, mrs[0].id],
          );
        } else {
          await tx.execute(
            `INSERT INTO market_report_sources (market_report_id, data_source_id, record_count_contributed, created_at, updated_at)
             VALUES (?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
            [reportId, dataSourceId, count],
          );
        }
      }
      counters.reportsUpserted += 1;
    }

    return Object.freeze(counters);
  });
}
