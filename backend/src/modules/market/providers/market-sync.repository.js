function requireTransaction(tx) {
  if (!tx || typeof tx.execute !== 'function') {
    throw new TypeError('Market sync repository requires an active transaction');
  }
}

/**
 * Persistence repository for real-provider market sync (schema 002 + 012).
 * Keeps all parameterized SQL inside the repository layer.
 */
export function createMarketSyncRepository({ dbGateway } = {}) {
  if (typeof dbGateway?.withTransaction !== 'function') {
    throw new Error('createMarketSyncRepository requires dbGateway.withTransaction');
  }

  return Object.freeze({
    withTransaction(callback) {
      return dbGateway.withTransaction(callback);
    },

    async findActivePlatformAdminId(tx) {
      requireTransaction(tx);
      const [admins] = await tx.execute(
        `SELECT u.id FROM users u
         JOIN platform_role_grants prg ON prg.user_id = u.id
         WHERE u.status = 'active' AND prg.role_code = 'platform_admin' AND prg.status = 'active'
         ORDER BY u.id ASC LIMIT 1`,
      );
      return admins[0]?.id ?? null;
    },

    /** Locked, so a source cannot be suspended while its postings are being written. */
    async findDataSourceRecordByKey(tx, sourceKey) {
      requireTransaction(tx);
      const [existing] = await tx.execute(
        'SELECT id, status FROM data_sources WHERE source_key = ? LIMIT 1 FOR UPDATE',
        [sourceKey],
      );
      return existing[0] ? { id: existing[0].id, status: existing[0].status } : null;
    },

    async updateDataSourceNameIfMatches(tx, { id, sourceName, previousName }) {
      requireTransaction(tx);
      await tx.execute(
        'UPDATE data_sources SET name = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND name = ?',
        [sourceName, id, previousName],
      );
    },

    async insertDataSource(tx, {
      sourceKey,
      sourceName,
      publisherOwner,
      referenceUrl,
      evidenceReferenceUrl,
      geographyDefault,
      legalBasis,
      tosDataRightsNotes,
      actorUserId,
    }) {
      requireTransaction(tx);
      const [ins] = await tx.execute(
        `INSERT INTO data_sources
          (source_key, name, publisher_owner, reference_url, evidence_reference_url,
           source_kind, geography_default, tos_legal_basis, tos_data_rights_notes,
           rubric_score_json, status, created_by_user_id, verified_by_user_id, verified_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'real', ?, ?, ?, NULL, 'candidate', ?, NULL, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [
          sourceKey,
          sourceName,
          publisherOwner,
          referenceUrl,
          evidenceReferenceUrl,
          geographyDefault,
          legalBasis,
          tosDataRightsNotes,
          actorUserId,
        ],
      );
      return ins.insertId;
    },

    async findCanonicalRoleByCodeOrName(tx, { code, name }) {
      requireTransaction(tx);
      const [existingRole] = await tx.execute(
        "SELECT id FROM canonical_roles WHERE code = ? OR (name = ? AND status = 'active') ORDER BY code = ? DESC, id LIMIT 1",
        [code, name, code],
      );
      return existingRole[0]?.id ?? null;
    },

    async insertCanonicalRole(tx, { code, name, domainTrack }) {
      requireTransaction(tx);
      const [insRole] = await tx.execute(
        `INSERT INTO canonical_roles (code, name, domain_track, status, created_at, updated_at)
         VALUES (?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [code, name, domainTrack],
      );
      return insRole.insertId;
    },

    async listActiveSkillTerms(tx) {
      requireTransaction(tx);
      const [skills] = await tx.execute(
        `SELECT name AS term, id, name FROM canonical_skills WHERE status = 'active'
         UNION SELECT a.alias_display, s.id, s.name FROM skill_aliases a JOIN canonical_skills s ON s.id = a.canonical_skill_id AND s.status = 'active'`,
      );
      return skills;
    },

    async findJobPostingId(tx, { dataSourceId, externalRecordId }) {
      requireTransaction(tx);
      const [existing] = await tx.execute(
        'SELECT id FROM job_postings WHERE data_source_id = ? AND external_record_id = ? LIMIT 1',
        [dataSourceId, externalRecordId],
      );
      return existing[0]?.id ?? null;
    },

    async updateJobPosting(tx, { id, job, roleId, collectedAtUtc, sourcePublishedAtUtc, sourceUpdatedAtUtc }) {
      requireTransaction(tx);
      const explicitInactive = job.isActive === false || job.explicitStatus === 'inactive' || job.explicitStatus === 'expired';
      const activeClause = explicitInactive ? ', is_active = 0' : '';
      await tx.execute(
        `UPDATE job_postings
         SET title = ?, company_name = ?, canonical_role_id = ?, career_level = ?,
             geography_scope = ?, location_label = ?, salary_min = ?, salary_max = ?, currency_code = ?,
             description_summary = ?, source_url = ?, collected_at = ?, source_published_at = ?,
             source_updated_at = ?, freshness_status = ?, dedup_fingerprint = ?, fingerprint_version = ?${activeClause},
             updated_at = UTC_TIMESTAMP(3)
         WHERE id = ?`,
        [
          job.title, job.companyName, roleId, job.careerLevel,
          job.geographyScope, job.locationLabel, job.salaryMin, job.salaryMax, job.currencyCode,
          job.descriptionSummary, job.sourceUrl, collectedAtUtc,
          sourcePublishedAtUtc, sourceUpdatedAtUtc,
          job.freshnessStatus, job.dedupFingerprint, job.fingerprintVersion, id,
        ],
      );
    },

    async insertJobPosting(tx, { dataSourceId, job, roleId, collectedAtUtc, sourcePublishedAtUtc, sourceUpdatedAtUtc }) {
      requireTransaction(tx);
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
          job.descriptionSummary, job.sourceUrl, collectedAtUtc,
          sourcePublishedAtUtc, sourceUpdatedAtUtc,
          job.freshnessStatus, job.dedupFingerprint, job.fingerprintVersion,
        ],
      );
    },

    async insertJobPostingSkillIgnore(tx, { dataSourceId, externalRecordId, skillId }) {
      requireTransaction(tx);
      await tx.execute(
        `INSERT IGNORE INTO job_posting_skills (job_posting_id, canonical_skill_id, extraction_source)
         SELECT id, ?, 'import' FROM job_postings WHERE data_source_id = ? AND external_record_id = ?`,
        [skillId, dataSourceId, externalRecordId],
      );
    },

    async deleteStaleJobPostingSkills(tx, { jobPostingId, keepSkillIds }) {
      requireTransaction(tx);
      if (!Array.isArray(keepSkillIds) || keepSkillIds.length === 0) {
        const [result] = await tx.execute(
          "DELETE FROM job_posting_skills WHERE job_posting_id = ? AND extraction_source = 'import'",
          [jobPostingId],
        );
        return result?.affectedRows ?? 0;
      }
      const placeholders = keepSkillIds.map(() => '?').join(', ');
      const [result] = await tx.execute(
        `DELETE FROM job_posting_skills
         WHERE job_posting_id = ? AND extraction_source = 'import'
           AND canonical_skill_id NOT IN (${placeholders})`,
        [jobPostingId, ...keepSkillIds],
      );
      return result?.affectedRows ?? 0;
    },

    async deactivateJobPosting(tx, { dataSourceId, externalRecordId }) {
      requireTransaction(tx);
      const [result] = await tx.execute(
        'UPDATE job_postings SET is_active = 0, updated_at = UTC_TIMESTAMP(3) WHERE data_source_id = ? AND external_record_id = ? AND is_active = 1',
        [dataSourceId, externalRecordId],
      );
      return result?.affectedRows ?? 0;
    },

    async deactivateAbsentProviderJobs(tx, { dataSourceId, keepExternalIds }) {
      requireTransaction(tx);
      if (!Array.isArray(keepExternalIds)) {
        throw new TypeError('deactivateAbsentProviderJobs requires a complete external ID array');
      }
      if (keepExternalIds.length === 0) {
        const [result] = await tx.execute(
          'UPDATE job_postings SET is_active = 0, updated_at = UTC_TIMESTAMP(3) WHERE data_source_id = ? AND external_record_id IS NOT NULL AND is_active = 1',
          [dataSourceId],
        );
        return result?.affectedRows ?? 0;
      }
      const placeholders = keepExternalIds.map(() => '?').join(', ');
      const [result] = await tx.execute(
        `UPDATE job_postings
         SET is_active = 0, updated_at = UTC_TIMESTAMP(3)
         WHERE data_source_id = ? AND external_record_id IS NOT NULL AND is_active = 1
           AND external_record_id NOT IN (${placeholders})`,
        [dataSourceId, ...keepExternalIds],
      );
      return result?.affectedRows ?? 0;
    },

    async findMarketReportByPublicId(tx, publicId) {
      requireTransaction(tx);
      const [existingReport] = await tx.execute(
        'SELECT id FROM market_reports WHERE public_id = ? LIMIT 1',
        [publicId],
      );
      return existingReport[0]?.id ?? null;
    },

    async updateMarketReport(tx, { reportId, sampleSize, freshnessUnknownCount, provenanceSummary, snapshotJson }) {
      requireTransaction(tx);
      await tx.execute(
        `UPDATE market_reports
         SET sample_size = ?, freshness_unknown_count = ?, provenance_summary = ?,
             metrics_snapshot_json = ?, generated_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
         WHERE id = ?`,
        [sampleSize, freshnessUnknownCount, provenanceSummary, snapshotJson, reportId],
      );
    },

    async insertMarketReport(tx, {
      publicId,
      periodDate,
      sampleSize,
      freshnessUnknownCount,
      provenanceSummary,
      snapshotJson,
      actorUserId,
    }) {
      requireTransaction(tx);
      const [insReport] = await tx.execute(
        `INSERT INTO market_reports
          (public_id, canonical_role_id, geography_scope, period_start_date, period_end_date,
           sample_size, freshness_unknown_count, provenance_summary, metrics_snapshot_json,
           generated_by_user_id, generated_at, created_at, updated_at)
         VALUES (?, NULL, 'all_v1_separated', ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [
          publicId, periodDate, periodDate,
          sampleSize, freshnessUnknownCount,
          provenanceSummary, snapshotJson, actorUserId,
        ],
      );
      return insReport.insertId;
    },

    async findMarketReportSource(tx, { reportId, dataSourceId }) {
      requireTransaction(tx);
      const [mrs] = await tx.execute(
        'SELECT id FROM market_report_sources WHERE market_report_id = ? AND data_source_id = ? LIMIT 1',
        [reportId, dataSourceId],
      );
      return mrs[0]?.id ?? null;
    },

    async updateMarketReportSourceCount(tx, { id, count }) {
      requireTransaction(tx);
      await tx.execute(
        'UPDATE market_report_sources SET record_count_contributed = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?',
        [count, id],
      );
    },

    async insertMarketReportSource(tx, { reportId, dataSourceId, count }) {
      requireTransaction(tx);
      await tx.execute(
        `INSERT INTO market_report_sources (market_report_id, data_source_id, record_count_contributed, created_at, updated_at)
         VALUES (?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [reportId, dataSourceId, count],
      );
    },
  });
}
