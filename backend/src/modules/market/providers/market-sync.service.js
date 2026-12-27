import crypto from 'node:crypto';
import { createArbeitnowAdapter } from './arbeitnow.adapter.js';
import { createEscoAdapter } from './esco.adapter.js';
import { createJobicyAdapter } from './jobicy.adapter.js';
import { createRemotiveAdapter } from './remotive.adapter.js';
import { createWorldBankAdapter } from './worldbank.adapter.js';
import { buildSkillMatcher } from './skill-matching.js';
import { createMarketSyncRepository } from './market-sync.repository.js';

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

function countRecords(jobRecords) {
  const trackCounts = {};
  const levelCounts = {};
  let freshnessKnownCount = 0;
  for (const job of jobRecords) {
    if (job.freshnessStatus === 'known') freshnessKnownCount += 1;
    if (job.domainTrack) trackCounts[job.domainTrack] = (trackCounts[job.domainTrack] ?? 0) + 1;
    levelCounts[job.careerLevel] = (levelCounts[job.careerLevel] ?? 0) + 1;
  }
  return { trackCounts, levelCounts, freshnessKnownCount, freshnessUnknownCount: jobRecords.length - freshnessKnownCount };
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
        snapshotComplete: result.snapshotComplete === true,
        snapshotCompletenessReason: result.snapshotCompletenessReason ?? (result.snapshotComplete === true ? 'COMPLETE' : 'INCOMPLETE_OR_UNVERIFIED_FEED'),
        seenExternalIds: result.snapshotComplete === true && Array.isArray(result.seenExternalIds)
          ? result.seenExternalIds
          : null,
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
        rejectedExternalIds: [],
        snapshotComplete: false,
        snapshotCompletenessReason: 'PROVIDER_FETCH_FAILED',
        seenExternalIds: null,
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
  const { trackCounts, levelCounts, freshnessKnownCount, freshnessUnknownCount } = countRecords(jobRecords);
  const skillCounts = {};

  for (const job of jobRecords) {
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
export async function persistMarketSyncToDb({
  dbGateway,
  syncResult,
  actorUserId = null,
  repository = null,
}) {
  if (!repository && (!dbGateway || typeof dbGateway.withTransaction !== 'function')) {
    throw new Error('persistMarketSyncToDb requires dbGateway.withTransaction');
  }
  if (!syncResult || syncResult.dataMode !== 'real') {
    throw new Error('persistMarketSyncToDb requires a real-data syncResult');
  }

  const repo = repository ?? createMarketSyncRepository({ dbGateway });
  const runTransaction = typeof repo.withTransaction === 'function'
    ? (callback) => repo.withTransaction(callback)
    : (callback) => dbGateway.withTransaction(callback);

  const counters = {
    dataSourcesUpserted: 0,
    skippedUnverifiedSources: [],
    canonicalRolesCreated: 0,
    jobsInserted: 0,
    jobsUpdated: 0,
    jobsDeactivated: 0,
    reportsUpserted: 0,
    staleDeactivationSkippedProviders: [],
  };

  return runTransaction(async (tx) => {
    let resolvedActorId = actorUserId;
    if (!resolvedActorId) {
      const adminId = await repo.findActivePlatformAdminId(tx);
      if (!adminId) {
        const err = new Error('No active platform_admin user found to own real data_sources rows');
        err.code = 'MISSING_PLATFORM_ADMIN_OWNER';
        throw err;
      }
      resolvedActorId = adminId;
    }

    const sourceIdsByKey = new Map();
    const allSources = syncResult.providerResults.map((r) => {
      const matchingJob = syncResult.jobRecords.find((j) => j.sourceKey === r.sourceKey);
      return { result: r, sourceKey: r.sourceKey, hasJobs: Boolean(matchingJob) };
    });

    for (const entry of allSources) {
      const r = entry.result;
      const existing = await repo.findDataSourceRecordByKey(tx, r.sourceKey);
      const generatedName = r.provider.toUpperCase() + ' Verified Real Source';
      const sourceName = (r.sourceName ?? generatedName).slice(0, 150);
      if (existing) {
        await repo.updateDataSourceNameIfMatches(tx, { id: existing.id, sourceName, previousName: generatedName });
        if (existing.status === 'verified_active') {
          sourceIdsByKey.set(r.sourceKey, existing.id);
        } else {
          counters.skippedUnverifiedSources.push({ sourceKey: r.sourceKey, status: existing.status });
        }
        continue;
      }
      // A source found by the sync starts as 'candidate': its data is stored only after the nine-criteria
      // review and activation by a second Platform Admin.
      await repo.insertDataSource(tx, {
        sourceKey: r.sourceKey,
        sourceName,
        publisherOwner: r.provider,
        referenceUrl: r.referenceUrl ?? null,
        evidenceReferenceUrl: r.evidenceReferenceUrl ?? null,
        geographyDefault: r.sourceKey === 'worldbank-vnm-labor-stats' ? 'vn_onsite_hybrid'
          : (r.sourceKey === 'arbeitnow-job-board' || r.sourceKey === 'eu-esco-taxonomy') ? 'international_labeled'
            : 'vn_eligible_remote',
        legalBasis: r.attributionText.slice(0, 500),
        tosDataRightsNotes: `Registered as candidate by LearnLoop real-data sync (cadence: ${r.refreshCadence}). Requires 9-criteria review and second-admin activation.`,
        actorUserId: resolvedActorId,
      });
      counters.dataSourcesUpserted += 1;
      counters.skippedUnverifiedSources.push({ sourceKey: r.sourceKey, status: 'candidate' });
    }

    // Nothing from a source that is not active is stored: no posting, no role and no figure in the report.
    const fromActiveSource = (record) => sourceIdsByKey.has(record.sourceKey);
    const jobRecords = syncResult.jobRecords.filter(fromActiveSource);
    const taxonomyRecords = syncResult.taxonomyRecords.filter(fromActiveSource);
    const indicatorRecords = syncResult.indicatorRecords.filter(fromActiveSource);
    const activeCounts = countRecords(jobRecords);

    // Ensure canonical role rows for deterministic classification.
    const roleIdsByCode = new Map();
    for (const job of jobRecords) {
      if (!job.roleCode || roleIdsByCode.has(job.roleCode)) continue;
      // An active role with the same name is reused, so a role is never listed twice.
      const existingRoleId = await repo.findCanonicalRoleByCodeOrName(tx, {
        code: job.roleCode,
        name: job.roleName || job.roleCode,
      });
      if (existingRoleId) {
        roleIdsByCode.set(job.roleCode, existingRoleId);
      } else {
        const insertedRoleId = await repo.insertCanonicalRole(tx, {
          code: job.roleCode,
          name: job.roleName || job.roleCode,
          domainTrack: job.domainTrack || 'software_engineering',
        });
        roleIdsByCode.set(job.roleCode, insertedRoleId);
        counters.canonicalRolesCreated += 1;
      }
    }

    // Source tags are linked only to skills the taxonomy already holds (by name or alias).
    const skillNames = new Map();
    const skillTerms = [];
    if (jobRecords.length > 0) {
      const skills = await repo.listActiveSkillTerms(tx);
      for (const skill of skills) {
        skillNames.set(skill.id, skill.name);
        skillTerms.push({ id: skill.id, term: skill.term });
      }
    }
    const matchSkills = buildSkillMatcher(skillTerms);
    const postingsBySkill = new Map();

    const jobsContributedBySource = new Map();
    for (const job of jobRecords) {
      const dataSourceId = sourceIdsByKey.get(job.sourceKey);
      const roleId = job.roleCode ? (roleIdsByCode.get(job.roleCode) ?? null) : null;
      const existingJobId = await repo.findJobPostingId(tx, {
        dataSourceId,
        externalRecordId: job.externalRecordId,
      });
      const collectedAtUtc = toMysqlDatetimeUtc(job.collectedAt);
      const sourcePublishedAtUtc = toMysqlDatetimeUtc(job.sourcePublishedAt);
      const sourceUpdatedAtUtc = toMysqlDatetimeUtc(job.sourceUpdatedAt);
      let persistedJobId = existingJobId;
      if (existingJobId) {
        await repo.updateJobPosting(tx, {
          id: existingJobId,
          job,
          roleId,
          collectedAtUtc,
          sourcePublishedAtUtc,
          sourceUpdatedAtUtc,
        });
        counters.jobsUpdated += 1;
      } else {
        await repo.insertJobPosting(tx, {
          dataSourceId,
          job,
          roleId,
          collectedAtUtc,
          sourcePublishedAtUtc,
          sourceUpdatedAtUtc,
        });
        counters.jobsInserted += 1;
        persistedJobId = await repo.findJobPostingId(tx, {
          dataSourceId,
          externalRecordId: job.externalRecordId,
        });
      }
      // Distinguish absent skill payload (leave existing skills intact) from present payload (reconcile).
      const hasSkillPayload = job.matchText !== undefined || Array.isArray(job.skillsRaw);
      if (hasSkillPayload) {
        const skillIds = matchSkills(job.matchText ?? [job.title, ...(job.skillsRaw ?? [])].join('\n'), job.skillsRaw);
        if (existingJobId && persistedJobId && typeof repo.deleteStaleJobPostingSkills === 'function') {
          await repo.deleteStaleJobPostingSkills(tx, {
            jobPostingId: persistedJobId,
            keepSkillIds: skillIds,
          });
        }
        for (const skillId of skillIds) postingsBySkill.set(skillId, (postingsBySkill.get(skillId) ?? 0) + 1);
        for (const skillId of skillIds) {
          await repo.insertJobPostingSkillIgnore(tx, {
            dataSourceId,
            externalRecordId: job.externalRecordId,
            skillId,
          });
        }
      }
      jobsContributedBySource.set(dataSourceId, (jobsContributedBySource.get(dataSourceId) ?? 0) + 1);
    }

    // Safe deactivation:
    // 1) Never touch sources whose fetch failed.
    // 2) Always withdraw postings still in the feed that the IT filter rejects.
    // 3) Reconcile absent postings ONLY when the provider explicitly guarantees a complete snapshot.
    for (const provider of syncResult.providerResults) {
      if (provider.category !== 'job_postings') continue;
      const dataSourceId = sourceIdsByKey.get(provider.sourceKey);
      if (!dataSourceId || provider.ok !== true) {
        counters.staleDeactivationSkippedProviders.push({
          provider: provider.provider,
          sourceKey: provider.sourceKey,
          reason: provider.ok === true ? 'SOURCE_NOT_ACTIVE' : (provider.snapshotCompletenessReason ?? 'PROVIDER_FETCH_FAILED'),
        });
        continue;
      }
      for (const externalId of (provider.rejectedExternalIds ?? [])) {
        counters.jobsDeactivated += await repo.deactivateJobPosting(tx, {
          dataSourceId,
          externalRecordId: externalId,
        });
      }
      if (
        provider.snapshotComplete === true
        && Array.isArray(provider.seenExternalIds)
        && typeof repo.deactivateAbsentProviderJobs === 'function'
      ) {
        counters.jobsDeactivated += await repo.deactivateAbsentProviderJobs(tx, {
          dataSourceId,
          keepExternalIds: provider.seenExternalIds,
        });
      } else {
        counters.staleDeactivationSkippedProviders.push({
          provider: provider.provider,
          sourceKey: provider.sourceKey,
          reason: provider.snapshotCompletenessReason ?? 'INCOMPLETE_OR_UNVERIFIED_FEED',
        });
      }
    }

    // Create/refresh one daily REAL-only market report snapshot (strictly excluding synthetic sources).
    if (jobRecords.length > 0) {
      const periodDate = syncResult.completedAt.slice(0, 10);
      const reportPublicId = deterministicUuidFromSeed(`learnloop-real-market-report:${periodDate}`);
      const snapshotJson = JSON.stringify({
        dataMode: 'real',
        syntheticMixed: false,
        topMetrics: rankSkills(postingsBySkill, skillNames, jobRecords.length),
        trackCounts: activeCounts.trackCounts,
        levelCounts: activeCounts.levelCounts,
        dedupSummary: summarizeCrossSourceDuplicates(jobRecords),
        laborIndicators: indicatorRecords.slice(0, 5),
        escoSampleCount: taxonomyRecords.length,
        collectedRange: { start: syncResult.startedAt, end: syncResult.completedAt },
      });
      const contributing = syncResult.providerResults
        .filter((provider) => jobsContributedBySource.has(sourceIdsByKey.get(provider.sourceKey)))
        .map((provider) => provider.provider);
      const provenanceSummary = `Job postings from ${contributing.length} external source(s): ${contributing.join(', ')}. ESCO and World Bank results, when fetched, are reference data, not job postings. Zero synthetic demo records mixed.`;

      const existingReportId = await repo.findMarketReportByPublicId(tx, reportPublicId);
      let reportId;
      if (existingReportId) {
        reportId = existingReportId;
        await repo.updateMarketReport(tx, {
          reportId,
          sampleSize: jobRecords.length,
          freshnessUnknownCount: activeCounts.freshnessUnknownCount,
          provenanceSummary,
          snapshotJson,
        });
      } else {
        reportId = await repo.insertMarketReport(tx, {
          publicId: reportPublicId,
          periodDate,
          sampleSize: jobRecords.length,
          freshnessUnknownCount: activeCounts.freshnessUnknownCount,
          provenanceSummary,
          snapshotJson,
          actorUserId: resolvedActorId,
        });
      }

      for (const [dataSourceId, count] of jobsContributedBySource.entries()) {
        const existingMrsId = await repo.findMarketReportSource(tx, { reportId, dataSourceId });
        if (existingMrsId) {
          await repo.updateMarketReportSourceCount(tx, { id: existingMrsId, count });
        } else {
          await repo.insertMarketReportSource(tx, { reportId, dataSourceId, count });
        }
      }
      counters.reportsUpserted += 1;
    }

    return Object.freeze(counters);
  });
}
