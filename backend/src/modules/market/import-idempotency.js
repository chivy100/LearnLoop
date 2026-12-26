import { createHash } from 'node:crypto';
import { AppError } from '../../shared/errors/app-error.js';
import { canonicalizeMarketImportTarget } from './import-mapping.js';
import { normalizeMarketSourceId } from './import-source-preflight.js';

export const IMPORT_PAYLOAD_FINGERPRINT_VERSION = 1;

export function normalizeImportIdempotencyKey(value) {
  if (typeof value !== 'string' || !/^[\x21-\x7e]{1,128}$/.test(value)) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Import idempotency key is invalid',
      details: [{ field: 'Idempotency-Key', issue: 'INVALID_IDEMPOTENCY_KEY', message: 'Use 1–128 visible ASCII characters' }],
    });
  }
  return value;
}

function idText(value) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 1) return null;
    return String(value);
  }
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function conflict() {
  return new AppError({
    statusCode: 409,
    code: 'IDEMPOTENCY_CONFLICT',
    message: 'The idempotency key is already bound to a different request',
  });
}

function notFound() {
  return new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Import batch not found' });
}

export function normalizeImportOriginalFilename(value) {
  if (typeof value !== 'string') {
    throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'CSV filename is invalid' });
  }
  const normalized = value.normalize('NFC').trim();
  const codePointLength = [...normalized].length;
  if (codePointLength < 1 || codePointLength > 255 || /[\u0000-\u001f\u007f]/u.test(normalized)) {
    throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'CSV filename is invalid' });
  }
  const basename = normalized.replaceAll('\\', '/').split('/').at(-1);
  if (!basename || basename === '.' || basename === '..') {
    throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'CSV filename is invalid' });
  }
  return basename;
}

function canonicalMapping(mapping) {
  if (mapping === undefined || mapping === null) return null;
  if (typeof mapping !== 'object' || Array.isArray(mapping) || Object.getPrototypeOf(mapping) !== Object.prototype) {
    throw new AppError({ statusCode: 422, code: 'CSV_MAPPING_INVALID', message: 'CSV mapping must be a plain object' });
  }
  const entries = Object.entries(mapping);
  if (entries.length > 256 || entries.some(([key, value]) => (
    typeof key !== 'string' || key.length === 0 || typeof value !== 'string' || value.length === 0
  ))) {
    throw new AppError({ statusCode: 422, code: 'CSV_MAPPING_INVALID', message: 'CSV mapping contains invalid fields' });
  }
  const normalized = entries.map(([key, value]) => [
    key.normalize('NFC'),
    canonicalizeMarketImportTarget(value),
  ]);
  if (new Set(normalized.map(([key]) => key)).size !== normalized.length) {
    throw new AppError({ statusCode: 422, code: 'CSV_MAPPING_INVALID', message: 'CSV mapping contains duplicate normalized headers' });
  }
  normalized.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return normalized;
}

/** Stable semantic digest over raw file bytes and the import choices that affect its outcome. */
export function createImportPayloadFingerprint({ sourceId, fileSha256, mapping = null, duplicatePolicy = 'create_only' } = {}) {
  const normalizedSourceId = normalizeMarketSourceId(sourceId);
  if (!/^[a-f0-9]{64}$/.test(fileSha256 ?? '')) {
    throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'CSV file digest is invalid' });
  }
  if (duplicatePolicy !== 'create_only') {
    throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Duplicate policy is invalid' });
  }

  const canonicalPayload = JSON.stringify({
    version: IMPORT_PAYLOAD_FINGERPRINT_VERSION,
    sourceId: normalizedSourceId,
    fileSha256,
    mapping: canonicalMapping(mapping),
    duplicatePolicy,
  });
  return createHash('sha256')
    .update('learnloop:market-import-payload:v1\n', 'utf8')
    .update(canonicalPayload, 'utf8')
    .digest('hex');
}

/** Check the stage-one retry: source and actor are bound before CSV bytes are available. */
export function assertImportCreateReplay(existingBatch, { actorUserId, sourceId, originalFilename } = {}) {
  const requestedFilename = normalizeImportOriginalFilename(originalFilename);
  const currentFilename = existingBatch?.originalFilename ?? existingBatch?.original_filename;
  if (!existingBatch
    || idText(existingBatch.uploadedByUserId ?? existingBatch.uploaded_by_user_id) !== idText(actorUserId)
    || idText(existingBatch.dataSourceId ?? existingBatch.data_source_id) !== normalizeMarketSourceId(sourceId)
    || currentFilename !== requestedFilename) {
    throw conflict();
  }
  return Object.freeze({ kind: 'EXISTING_BATCH', batchId: idText(existingBatch.id) });
}

/**
 * Must be called after locking the batch row in the transaction that binds the first
 * preview digest. A duplicate request cannot stage rows or confirm without matching
 * the digest and the original uploader/source binding.
 */
export function classifyImportPayloadReplay(existingBatch, {
  actorUserId,
  sourceId,
  payloadFingerprint,
  fingerprintVersion = IMPORT_PAYLOAD_FINGERPRINT_VERSION,
} = {}) {
  if (!existingBatch
    || idText(existingBatch.uploadedByUserId ?? existingBatch.uploaded_by_user_id) !== idText(actorUserId)
    || idText(existingBatch.dataSourceId ?? existingBatch.data_source_id) !== normalizeMarketSourceId(sourceId)) {
    throw conflict();
  }
  if (!/^[a-f0-9]{64}$/.test(payloadFingerprint ?? '')
    || fingerprintVersion !== IMPORT_PAYLOAD_FINGERPRINT_VERSION) {
    throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'CSV payload fingerprint is invalid' });
  }

  const currentFingerprint = existingBatch.payloadFingerprint ?? existingBatch.payload_fingerprint ?? null;
  const currentVersion = existingBatch.payloadFingerprintVersion ?? existingBatch.payload_fingerprint_version ?? null;
  if (currentFingerprint === null && currentVersion === null
    && (existingBatch.status === 'created')
    && Number(existingBatch.fileSizeBytes ?? existingBatch.file_size_bytes) === 0) {
    return Object.freeze({ kind: 'BIND_FIRST_PAYLOAD', batchId: idText(existingBatch.id) });
  }
  if (currentFingerprint === payloadFingerprint && Number(currentVersion) === fingerprintVersion) {
    return Object.freeze({ kind: 'REPLAY', batchId: idText(existingBatch.id) });
  }
  throw conflict();
}

/** Check the confirm stage after the batch row has been locked in its transaction. */
export function classifyImportConfirm({ batch, actorUserId, idempotencyKey } = {}) {
  if (!batch || idText(batch.uploadedByUserId ?? batch.uploaded_by_user_id) !== idText(actorUserId)) {
    throw notFound();
  }
  const normalizedKey = normalizeImportIdempotencyKey(idempotencyKey);
  const storedKey = batch.idempotencyKey ?? batch.idempotency_key;
  if (storedKey !== normalizedKey) throw conflict();
  if (['confirmed', 'committed'].includes(batch.status)) {
    return Object.freeze({ kind: 'REPLAY', batchId: idText(batch.id), status: batch.status });
  }
  if (batch.status !== 'validated') {
    throw new AppError({ statusCode: 409, code: 'BATCH_NOT_CONFIRMABLE', message: 'Import batch is not ready to confirm' });
  }
  return Object.freeze({ kind: 'CONFIRM', batchId: idText(batch.id) });
}

/** Check cancellation after the owned batch has been locked in the authorization transaction. */
export function classifyImportCancel({ batch, actorUserId, idempotencyKey } = {}) {
  if (!batch || idText(batch.uploadedByUserId ?? batch.uploaded_by_user_id) !== idText(actorUserId)) {
    throw notFound();
  }
  const normalizedKey = normalizeImportIdempotencyKey(idempotencyKey);
  const storedKey = batch.idempotencyKey ?? batch.idempotency_key;
  if (storedKey !== normalizedKey) throw conflict();
  if (batch.status === 'cancelled') {
    return Object.freeze({ kind: 'REPLAY', batchId: idText(batch.id), status: 'cancelled' });
  }
  if (['confirmed', 'committed'].includes(batch.status)) {
    throw new AppError({ statusCode: 409, code: 'BATCH_ALREADY_COMMITTED', message: 'A committed import batch cannot be cancelled' });
  }
  if (!['created', 'uploaded', 'mapped', 'validated'].includes(batch.status)) {
    throw new AppError({ statusCode: 409, code: 'BATCH_NOT_CANCELLABLE', message: 'Import batch cannot be cancelled in its current state' });
  }
  return Object.freeze({ kind: 'CANCEL', batchId: idText(batch.id) });
}
