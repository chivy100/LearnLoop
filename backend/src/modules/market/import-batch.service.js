import { randomUUID } from 'node:crypto';
import { AppError } from '../../shared/errors/app-error.js';
import {
  assertImportCreateReplay,
  classifyImportPayloadReplay,
  createImportPayloadFingerprint,
  IMPORT_PAYLOAD_FINGERPRINT_VERSION,
  classifyImportCancel,
  classifyImportConfirm,
  normalizeImportIdempotencyKey,
  normalizeImportOriginalFilename,
} from './import-idempotency.js';
import { mapMarketImportRows } from './import-mapping.js';
import { normalizeMarketSourceId } from './import-source-preflight.js';
import {
  buildImportReport,
  buildImportTaxonomyResolver,
  hasImportTaxonomyText,
  importTaxonomyErrors,
} from './import-taxonomy.js';
import {
  classifyInFileImportRows,
  parseImportTimestampToMysqlUtc3,
  validateMarketImportRow,
} from './import-row-validation.js';

function duplicateKey(error) {
  return error?.code === 'ER_DUP_ENTRY' || error?.errno === 1062;
}

function notImportable() {
  return new AppError({
    statusCode: 409,
    code: 'DATA_SOURCE_NOT_IMPORTABLE',
    message: 'Market data source is not verified and active',
  });
}

/** A spreadsheet would run a cell that begins like this as a formula; the text is kept, the row is flagged. */
const FORMULA_START = /^[=+@\t\r]|^-(?![\s\d])/u;
function withFormulaWarnings(row, matched) {
  if (row.status !== 'new_eligible') return matched;
  const warnings = Object.entries(row.mapped)
    .filter(([, value]) => typeof value === 'string' && FORMULA_START.test(value))
    .map(([field]) => ({ code: 'FORMULA_CELL', field, message: 'The cell begins like a spreadsheet formula; it is stored as plain text' }));
  return warnings.length ? { ...matched, warnings: [...matched.warnings, ...warnings] } : matched;
}

const CAREER_LEVELS = new Set(['intern', 'fresher', 'junior', 'mid', 'senior', 'lead_other', 'unspecified']);

function normalizeSqlTimestamp(value) {
  if (value === undefined || value === null || value === '') return null;
  return parseImportTimestampToMysqlUtc3(value);
}

function projectionErrorsForMappedRow(mapped, rowNumber = null) {
  const errors = [];
  const prefix = rowNumber !== null ? { rowNumber } : {};
  for (const issue of importTaxonomyErrors(mapped)) errors.push({ ...prefix, ...issue });
  const level = mapped.level;
  if (level !== undefined && level !== null && level !== '' && !CAREER_LEVELS.has(level)) {
    errors.push({
      ...prefix,
      code: 'INVALID_CAREER_LEVEL',
      field: 'level',
      issue: 'INVALID_CAREER_LEVEL',
      message: 'Level must match a supported V1 career level',
    });
  }
  for (const [field, maxLength] of [['company', 200], ['location', 120], ['description', 2000]]) {
    const value = mapped[field];
    if (value !== undefined && value !== null && typeof value !== 'string') {
      errors.push({ ...prefix, code: 'INVALID_TYPE', field, issue: 'INVALID_TYPE', message: 'Field must be text' });
    } else if (typeof value === 'string' && [...value].length > maxLength) {
      errors.push({ ...prefix, code: 'FIELD_TOO_LONG', field, issue: 'FIELD_TOO_LONG', message: `Field exceeds ${maxLength} characters` });
    }
  }
  if (mapped.collected_at && !normalizeSqlTimestamp(mapped.collected_at)) {
    errors.push({ ...prefix, code: 'INVALID_TIMESTAMP', field: 'collected_at', issue: 'INVALID_TIMESTAMP', message: 'Collected timestamp is invalid' });
  }
  if (mapped.source_published_at && !normalizeSqlTimestamp(mapped.source_published_at)) {
    errors.push({ ...prefix, code: 'INVALID_TIMESTAMP', field: 'source_published_at', issue: 'INVALID_TIMESTAMP', message: 'Published timestamp is invalid' });
  }
  return errors;
}

function projectionErrors(rows) {
  const errors = [];
  for (const row of rows) {
    errors.push(...projectionErrorsForMappedRow(row.mapped ?? {}, row.rowNumber));
  }
  return errors;
}

export function createMarketImportBatchService({ repository, auditWriter, now = () => new Date() } = {}) {
  if (!repository?.withPlatformAdmin || !repository?.findByIdempotencyKey
    || !repository?.findSource || !repository?.insertCreated
    || !repository?.findBatchById || !repository?.stageMappedRows
    || !repository?.findExistingPostingsBySourceUrls || !repository?.cancelBatch
    || !repository?.findStagedRows || !repository?.insertPostings || !repository?.commitBatch
    || !repository?.loadTaxonomy || !repository?.linkPostingSkills || !repository?.insertImportReport
    || typeof auditWriter?.record !== 'function') {
    throw new Error('createMarketImportBatchService requires an import repository and transactional audit writer');
  }

  /** The preview showed which role and skills would be linked; a term retired since then needs a new preview. */
  async function assertTaxonomyStillActive(tx, rows) {
    if (!rows.some((row) => row.taxonomy?.role || row.taxonomy?.skills?.length > 0)) return;
    const { roles, skillTerms } = await repository.loadTaxonomy(tx);
    const roleIds = new Set(roles.map((role) => String(role.id)));
    const skillIds = new Set(skillTerms.map((skill) => String(skill.id)));
    const changed = rows.some((row) => (row.taxonomy?.role && !roleIds.has(row.taxonomy.role.id))
      || (row.taxonomy?.skills ?? []).some((skill) => !skillIds.has(skill.id)));
    if (changed) {
      throw new AppError({
        statusCode: 409,
        code: 'IMPORT_TAXONOMY_CHANGED',
        message: 'A role or skill in this preview is no longer active; cancel this batch and preview the file again',
      });
    }
  }

  async function create({ authContext, payload, idempotencyKey } = {}) {
    const actorUserId = authContext?.userId;
    if (actorUserId === undefined || actorUserId === null) {
      throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)
      || Object.getPrototypeOf(payload) !== Object.prototype
      || Object.keys(payload).sort().join(',') !== 'originalFilename,sourceId') {
      throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Import batch request is invalid' });
    }
    const sourceId = normalizeMarketSourceId(payload.sourceId);
    const originalFilename = normalizeImportOriginalFilename(payload?.originalFilename);
    const key = normalizeImportIdempotencyKey(idempotencyKey);

    const run = () => repository.withPlatformAdmin(actorUserId, async (tx, liveActorId) => {
      const source = await repository.findSource(tx, sourceId, { forUpdate: true });
      if (!source) {
        throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Market data source not found' });
      }
      if (source.status !== 'verified_active') throw notImportable();

      const existing = await repository.findByIdempotencyKey(tx, key, { forUpdate: true });
      if (existing) {
        const replay = assertImportCreateReplay(existing, {
          actorUserId: liveActorId,
          sourceId,
          originalFilename,
        });
        return Object.freeze({ batchId: replay.batchId, replayed: true, status: existing.status });
      }

      const batchId = await repository.insertCreated(tx, {
        sourceId,
        actorUserId: liveActorId,
        idempotencyKey: key,
        originalFilename,
      });
      return Object.freeze({ batchId, replayed: false, status: 'created' });
    }, { retrySafe: true });

    try {
      return await run();
    } catch (error) {
      // A concurrent request can win the unique idempotency key after our lookup.
      // Re-read in a fresh authorized transaction; never convert a mismatched key into success.
      if (!duplicateKey(error)) throw error;
      return repository.withPlatformAdmin(actorUserId, async (tx, liveActorId) => {
        const existing = await repository.findByIdempotencyKey(tx, key, { forUpdate: true });
        const replay = assertImportCreateReplay(existing, { actorUserId: liveActorId, sourceId, originalFilename });
        return Object.freeze({ batchId: replay.batchId, replayed: true, status: existing.status });
      }, { retrySafe: true });
    }
  }

  async function preview({ authContext, batchId, idempotencyKey, csvImport } = {}) {
    const actorUserId = authContext?.userId;
    if (actorUserId === undefined || actorUserId === null) {
      throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
    }
    const normalizedBatchId = normalizeMarketSourceId(batchId);
    const key = normalizeImportIdempotencyKey(idempotencyKey);
    if (!csvImport || !Array.isArray(csvImport.headers) || !Array.isArray(csvImport.rows)) {
      throw new AppError({ statusCode: 422, code: 'CSV_MAPPING_INVALID', message: 'CSV preview payload is invalid' });
    }

    const mappingText = csvImport.fields?.mapping;
    if (mappingText === undefined) {
      return repository.withPlatformAdmin(actorUserId, async (tx, liveActorId) => {
        const batch = await repository.findBatchById(tx, normalizedBatchId, { forUpdate: true });
        if (!batch || batch.uploadedByUserId !== liveActorId || batch.idempotencyKey !== key || batch.status !== 'created') {
          throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Import batch not found' });
        }
        const source = await repository.findSource(tx, batch.dataSourceId, { forUpdate: true });
        if (!source) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Import batch not found' });
        if (source.status !== 'verified_active') throw notImportable();
        return Object.freeze({
          batchId: batch.id,
          status: batch.status,
          headers: Object.freeze([...csvImport.headers]),
          sampleRows: Object.freeze(csvImport.rows.slice(0, 10).map((row) => Object.freeze([...row]))),
          totalRows: csvImport.rowCount,
          requiresMapping: true,
          replayed: false,
        });
      }, { retrySafe: true });
    }

    let mapping;
    try {
      mapping = JSON.parse(mappingText);
    } catch {
      throw new AppError({
        statusCode: 422,
        code: 'CSV_MAPPING_INVALID',
        message: 'CSV mapping is invalid',
        details: [{ field: 'mapping', issue: 'CSV_MAPPING_INVALID', message: 'Mapping must be valid JSON' }],
      });
    }
    const duplicatePolicy = 'create_only';
    const mappedRows = mapMarketImportRows({ headers: csvImport.headers, rows: csvImport.rows, mapping });
    const firstPass = mappedRows.map((mapped, index) => {
      const validation = validateMarketImportRow(mapped);
      const projectionIssues = validation.valid ? projectionErrorsForMappedRow(mapped, index + 1) : [];
      const rowErrors = [...validation.errors, ...projectionIssues];
      const isValid = validation.valid && projectionIssues.length === 0;
      return {
        raw: Object.freeze([...csvImport.rows[index]]),
        mapped,
        validation,
        status: isValid ? 'new_eligible' : 'invalid',
        errors: rowErrors,
      };
    });
    const inFileClassified = classifyInFileImportRows(firstPass);

    return repository.withPlatformAdmin(actorUserId, async (tx, liveActorId) => {
      const batch = await repository.findBatchById(tx, normalizedBatchId, { forUpdate: true });
      if (!batch || batch.uploadedByUserId !== liveActorId) {
        throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Import batch not found' });
      }
      if (batch.idempotencyKey !== key) {
        throw new AppError({ statusCode: 409, code: 'IDEMPOTENCY_CONFLICT', message: 'The idempotency key is already bound to a different request' });
      }
      const source = await repository.findSource(tx, batch.dataSourceId, { forUpdate: true });
      if (!source) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Import batch not found' });
      if (source.status !== 'verified_active') throw notImportable();

      const urls = [...new Set(inFileClassified
        .filter((row) => row.validation.valid)
        .map((row) => row.validation.canonicalUrl))];
      const existing = await repository.findExistingPostingsBySourceUrls(tx, batch.dataSourceId, urls);
      const existingByUrl = new Map(existing.map((posting) => [String(posting.sourceUrl ?? '').toLowerCase(), posting]));
      const resolveTaxonomy = mappedRows.some(hasImportTaxonomyText)
        ? buildImportTaxonomyResolver(await repository.loadTaxonomy(tx)) : null;
      const classifiedRows = inFileClassified.map((row) => {
        if (row.status !== 'new_eligible') return row;
        const posting = existingByUrl.get(String(row.validation.canonicalUrl ?? '').toLowerCase());
        if (!posting) return row;
        const knownContentDiffers = posting.title !== String(row.mapped.title ?? '').trim()
          || (row.mapped.company !== undefined && (posting.companyName ?? null) !== (String(row.mapped.company).trim() || null))
          || (posting.locationLabel ?? null) !== (String(row.mapped.location ?? '').trim() || null)
          || (posting.descriptionSummary ?? null) !== (String(row.mapped.description ?? '').trim() || null);
        const comparisonComplete = !['role', 'level', 'skills_raw'].some((field) => String(row.mapped[field] ?? '').trim());
        const contentDiffers = knownContentDiffers ? true : comparisonComplete ? false : null;
        return {
          ...row,
          status: 'duplicate_existing',
          contentDiffers,
          contentComparisonComplete: comparisonComplete,
          errors: [...row.errors, {
            code: contentDiffers === true ? 'DUPLICATE_EXISTING_CONTENT_DIFFERS' : 'DUPLICATE_EXISTING',
            field: 'external_ref',
            message: contentDiffers === true
              ? 'This source URL already exists with different posting content; existing data was not changed'
              : comparisonComplete
                ? 'This source URL already exists; existing data was not changed'
                : 'This source URL already exists; some mapped content could not be compared and existing data was not changed',
          }],
        };
      });
      const stagedRows = classifiedRows.map((row) => ({
        raw: row.raw,
        mapped: row.mapped,
        canonicalUrl: row.validation.canonicalUrl,
        urlFingerprint: row.validation.urlFingerprint,
        contentFingerprint: row.validation.contentFingerprint,
        status: row.status,
        contentDiffers: row.contentDiffers === undefined ? false : row.contentDiffers,
        contentComparisonComplete: row.contentComparisonComplete ?? true,
        errors: row.errors,
        // Only rows that will be written carry a match, so a warning always describes a real import.
        ...withFormulaWarnings(row, resolveTaxonomy && row.status === 'new_eligible'
          ? resolveTaxonomy(row.mapped) : { taxonomy: { role: null, skills: [] }, warnings: [] }),
        validationStatus: row.status === 'new_eligible' ? 'valid'
          : row.status === 'invalid' ? 'invalid' : 'duplicate_skipped',
      }));

      const payloadFingerprint = createImportPayloadFingerprint({
        sourceId: batch.dataSourceId,
        fileSha256: csvImport.fileSha256,
        mapping,
        duplicatePolicy,
      });
      const replay = classifyImportPayloadReplay(batch, {
        actorUserId: liveActorId,
        sourceId: batch.dataSourceId,
        payloadFingerprint,
      });
      if (replay.kind === 'BIND_FIRST_PAYLOAD') {
        await repository.stageMappedRows(tx, batch.id, {
          fileSizeBytes: csvImport.byteLength,
          rowCount: csvImport.rowCount,
          // The column stores the mapping plus the selected duplicate policy so a later
          // validation/confirm slice can honor the exact fingerprinted preview choices.
          columnMapping: { mapping, duplicatePolicy },
          payloadFingerprint,
          fingerprintVersion: IMPORT_PAYLOAD_FINGERPRINT_VERSION,
          rows: stagedRows,
          validRowCount: stagedRows.filter((row) => row.validationStatus === 'valid').length,
          errorRowCount: stagedRows.filter((row) => row.validationStatus !== 'valid').length,
        });
      }
      const previewRows = replay.kind === 'REPLAY'
        ? await repository.findStagedRows(tx, batch.id)
        : stagedRows;
      return Object.freeze({
        batchId: batch.id,
        status: replay.kind === 'REPLAY' ? batch.status : 'validated',
        headers: Object.freeze([...csvImport.headers]),
        sampleRows: Object.freeze(mappedRows.slice(0, 10)),
        totalRows: csvImport.rowCount,
        stagedRows: replay.kind === 'REPLAY' ? batch.rowCount : mappedRows.length,
        previewRows: Object.freeze(previewRows),
        counts: Object.freeze({
          newEligible: previewRows.filter((row) => (row.status ?? row.previewStatus) === 'new_eligible').length,
          duplicateExisting: previewRows.filter((row) => (row.status ?? row.previewStatus) === 'duplicate_existing').length,
          duplicateInFile: previewRows.filter((row) => (row.status ?? row.previewStatus) === 'duplicate_in_file').length,
          duplicateConflict: previewRows.filter((row) => (row.status ?? row.previewStatus) === 'duplicate_conflict').length,
          invalid: previewRows.filter((row) => (row.status ?? row.previewStatus) === 'invalid').length,
        }),
        requiresMapping: false,
        replayed: replay.kind === 'REPLAY',
      });
    }, { retrySafe: true });
  }

  async function cancel({ authContext, batchId, idempotencyKey, requestId } = {}) {
    const actorUserId = authContext?.userId;
    if (actorUserId === undefined || actorUserId === null) {
      throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
    }
    const normalizedBatchId = normalizeMarketSourceId(batchId);
    const key = normalizeImportIdempotencyKey(idempotencyKey);
    return repository.withPlatformAdmin(actorUserId, async (tx, liveActorId) => {
      const batch = await repository.findBatchById(tx, normalizedBatchId, { forUpdate: true });
      const decision = classifyImportCancel({ batch, actorUserId: liveActorId, idempotencyKey: key });
      if (decision.kind === 'REPLAY') return Object.freeze({ batchId: decision.batchId, status: 'cancelled', replayed: true });

      const previousStatus = batch.status;
      const result = await repository.cancelBatch(tx, batch.id, previousStatus);
      await auditWriter.record({
        tx,
        requestId,
        actorUserId: liveActorId,
        actionCode: 'MARKET_IMPORT_BATCH_CANCELLED',
        targetType: 'market_import_batch',
        targetRef: batch.id,
        metadata: { sourceId: batch.dataSourceId, previousStatus },
      });
      return Object.freeze({ ...result, replayed: false });
    }, { retrySafe: true });
  }

  async function confirm({ authContext, batchId, idempotencyKey, requestId, sourceKind } = {}) {
    const actorUserId = authContext?.userId;
    if (actorUserId === undefined || actorUserId === null) {
      throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
    }
    const normalizedBatchId = normalizeMarketSourceId(batchId);
    const key = normalizeImportIdempotencyKey(idempotencyKey);
    return repository.withPlatformAdmin(actorUserId, async (tx, liveActorId) => {
      const batch = await repository.findBatchById(tx, normalizedBatchId, { forUpdate: true });
      const decision = classifyImportConfirm({ batch, actorUserId: liveActorId, idempotencyKey: key });
      if (decision.kind === 'REPLAY') {
        return Object.freeze({ batchId: decision.batchId, status: decision.status, replayed: true });
      }
      if (!/^[a-f0-9]{64}$/u.test(batch.payloadFingerprint ?? '') || batch.payloadFingerprintVersion !== IMPORT_PAYLOAD_FINGERPRINT_VERSION) {
        throw new AppError({ statusCode: 409, code: 'BATCH_NOT_CONFIRMABLE', message: 'Import batch has no valid bound preview fingerprint' });
      }

      const source = await repository.findSource(tx, batch.dataSourceId, { forUpdate: true });
      if (!source || source.status !== 'verified_active') throw notImportable();
      // The admin approved the import as real or demo data; never write it to the other kind.
      if (sourceKind !== source.sourceKind) {
        throw new AppError({
          statusCode: 409,
          code: 'IMPORT_SOURCE_KIND_MISMATCH',
          message: 'The source is not of the kind this import was approved for; cancel this batch and choose the source again',
        });
      }
      if (!['vn_onsite_hybrid', 'vn_eligible_remote', 'international_labeled'].includes(source.geographyDefault)) {
        throw new AppError({ statusCode: 409, code: 'DATA_SOURCE_NOT_IMPORTABLE', message: 'Market data source geography is unavailable' });
      }

      const stagedRows = await repository.findStagedRows(tx, batch.id);
      const eligibleRows = stagedRows.filter((row) => row.status === 'new_eligible');
      const confirmableRows = stagedRows.some((row) => [
        'new_eligible', 'duplicate_existing', 'duplicate_in_file', 'duplicate_conflict',
      ].includes(row.status));
      if (!confirmableRows) {
        throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Import batch has no confirmable rows' });
      }
      const errors = projectionErrors(eligibleRows);
      if (errors.length > 0) {
        throw new AppError({
          statusCode: 422,
          code: 'VALIDATION_ERROR',
          message: 'Import rows require corrections before confirmation',
          details: errors,
        });
      }

      const existing = await repository.findExistingPostingsBySourceUrls(
        tx,
        batch.dataSourceId,
        eligibleRows.map((row) => row.canonicalUrl),
        { forUpdate: true },
      );
      const existingUrls = new Set(existing.map((posting) => String(posting.sourceUrl ?? '').toLowerCase()));
      const racedDuplicates = eligibleRows.filter((row) => existingUrls.has(String(row.canonicalUrl ?? '').toLowerCase()));
      const rowsToInsert = eligibleRows.filter((row) => !existingUrls.has(String(row.canonicalUrl ?? '').toLowerCase()));
      await assertTaxonomyStillActive(tx, rowsToInsert);
      const postings = rowsToInsert.map((row) => {
        const collectedAt = normalizeSqlTimestamp(row.mapped.collected_at);
        const sourcePublishedAt = normalizeSqlTimestamp(row.mapped.source_published_at);
        return {
          dataSourceId: batch.dataSourceId,
          importBatchId: batch.id,
          title: row.mapped.title.trim(),
          companyName: String(row.mapped.company ?? '').trim() || null,
          canonicalRoleId: row.taxonomy?.role?.id ?? null,
          careerLevel: row.mapped.level || 'unspecified',
          geographyScope: source.geographyDefault,
          locationLabel: row.mapped.location || null,
          descriptionSummary: row.mapped.description || null,
          sourceUrl: row.canonicalUrl,
          collectedAt,
          sourcePublishedAt,
          freshnessStatus: sourcePublishedAt ? 'known' : 'unknown',
          dedupFingerprint: row.urlFingerprint,
          sourceUrlFingerprint: row.urlFingerprint,
        };
      });

      await repository.insertPostings(tx, postings);
      const skillLinks = rowsToInsert
        .filter((row) => (row.taxonomy?.skills ?? []).length > 0)
        .map((row) => ({ urlFingerprint: row.urlFingerprint, skillIds: row.taxonomy.skills.map((skill) => skill.id) }));
      if (skillLinks.length > 0) {
        await repository.linkPostingSkills(tx, batch.id, skillLinks);
        // Without a recognised skill there is nothing to chart, so no report is made.
        const importedAt = now().toISOString();
        const collected = postings.map((posting) => posting.collectedAt ?? importedAt.slice(0, 23).replace('T', ' ')).sort();
        await repository.insertImportReport(tx, {
          publicId: randomUUID(),
          sourceId: batch.dataSourceId,
          geographyScope: source.geographyDefault,
          generatedByUserId: liveActorId,
          ...buildImportReport(rowsToInsert, {
            sourceKind: source.sourceKind,
            collectedDates: collected.map((value) => value.slice(0, 10)),
            collectedRange: { start: `${collected[0].replace(' ', 'T')}Z`, end: `${collected.at(-1).replace(' ', 'T')}Z` },
          }),
        });
      }
      const result = await repository.commitBatch(tx, batch.id, {
        committedRowNumbers: rowsToInsert.map((row) => row.rowNumber),
        duplicateRowNumbers: racedDuplicates.map((row) => row.rowNumber),
      });
      await auditWriter.record({
        tx,
        requestId,
        actorUserId: liveActorId,
        actionCode: 'MARKET_IMPORT_BATCH_COMMITTED',
        targetType: 'market_import_batch',
        targetRef: batch.id,
        metadata: {
          sourceId: batch.dataSourceId,
          committedRowCount: result.committedRowCount,
          duplicateRowCount: result.duplicateRowCount,
        },
      });
      return Object.freeze({
        batchId: batch.id,
        status: 'committed',
        committedRowCount: result.committedRowCount,
        duplicateRowCount: result.duplicateRowCount,
        ...(skillLinks.length > 0 ? { reportCreated: true } : {}),
        replayed: false,
      });
    }, { retrySafe: true });
  }

  return Object.freeze({ create, preview, confirm, cancel });
}
