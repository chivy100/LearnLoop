import Busboy from '@fastify/busboy';
import { parse } from 'csv-parse';
import { createHash } from 'node:crypto';
import { Transform } from 'node:stream';
import { TextDecoder } from 'node:util';
import { AppError } from '../../shared/errors/app-error.js';

export const CSV_IMPORT_LIMITS = Object.freeze({
  // 5 MB as the operating system counts it, so a file shown as under 5 MB is accepted.
  csvBytes: 5 * 1024 * 1024,
  dataRows: 5_000,
  multipartFieldBytes: 262_144,
  multipartOverheadBytes: 65_536,
  columns: 256,
  requestBytes: 5 * 1024 * 1024 + 262_144 + 65_536,
});

const ALLOWED_FIELDS = new Set(['mapping']);

function httpError(statusCode, code, message, field = undefined) {
  return new AppError({
    statusCode,
    code,
    message,
    details: field ? [{ field, issue: code, message }] : undefined,
  });
}

function invalidMultipart(message = 'Multipart request is malformed') {
  return httpError(400, 'INVALID_MULTIPART_SYNTAX', message);
}

function validateBoundary(contentType) {
  const mediaType = String(contentType ?? '').split(';', 1)[0].trim().toLowerCase();
  if (mediaType !== 'multipart/form-data') {
    throw httpError(400, 'INVALID_CONTENT_TYPE', 'Expected Content-Type: multipart/form-data', 'Content-Type');
  }

  const match = /(?:^|;)\s*boundary\s*=\s*(?:"([^"]*)"|([^;\s]*))/i.exec(String(contentType));
  const boundary = match?.[1] ?? match?.[2];
  if (!boundary || /[\r\n]/.test(boundary) || Buffer.byteLength(boundary, 'utf8') > 70) {
    throw invalidMultipart('Multipart boundary is invalid');
  }
}

function validateHeaders(headers) {
  if (!Array.isArray(headers) || headers.length === 0) {
    throw httpError(422, 'CSV_MAPPING_INVALID', 'CSV must contain a header row', 'file');
  }
  if (headers.length > CSV_IMPORT_LIMITS.columns) {
    throw httpError(413, 'PAYLOAD_TOO_LARGE', 'CSV contains too many columns', 'file');
  }

  const seen = new Set();
  for (const header of headers) {
    const normalized = String(header).normalize('NFC').trim().toLocaleLowerCase('en-US');
    if (!normalized || seen.has(normalized)) {
      throw httpError(422, 'CSV_MAPPING_INVALID', 'CSV headers must be non-empty and unique', 'file');
    }
    seen.add(normalized);
  }
}

function parseCsvFile(file) {
  return new Promise((resolve, reject) => {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const fileHash = createHash('sha256');
    let byteLength = 0;
    let headers;
    let rowCount = 0;
    const rows = [];
    let settled = false;

    const validator = new Transform({
      transform(chunk, _encoding, callback) {
        byteLength += chunk.length;
        if (byteLength > CSV_IMPORT_LIMITS.csvBytes) {
          callback(httpError(413, 'CSV_FILE_TOO_LARGE', 'CSV file exceeds the 5 MB limit', 'file'));
          return;
        }
        fileHash.update(chunk);
        try {
          decoder.decode(chunk, { stream: true });
          callback(null, chunk);
        } catch {
          callback(httpError(422, 'VALIDATION_ERROR', 'CSV file must be valid UTF-8', 'file'));
        }
      },
      flush(callback) {
        try {
          decoder.decode();
          callback();
        } catch {
          callback(httpError(422, 'VALIDATION_ERROR', 'CSV file must be valid UTF-8', 'file'));
        }
      },
    });

    const csv = parse({
      bom: true,
      skip_empty_lines: true,
      info: true,
      max_record_size: CSV_IMPORT_LIMITS.csvBytes,
      relax_column_count: true,
    });

    const stopAndDrain = () => {
      file.unpipe(validator);
      validator.unpipe(csv);
      if (!validator.destroyed) validator.destroy();
      if (!csv.destroyed) csv.destroy();
      file.resume();
    };

    const fail = (error) => {
      if (settled) return;
      settled = true;
      stopAndDrain();
      reject(error instanceof AppError ? error : httpError(422, 'VALIDATION_ERROR', 'CSV could not be parsed', 'file'));
    };

    // Says which line of the file is wrong and why, so that it can be found and fixed.
    const failAtLine = (issue, message, line) => fail(new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message,
      details: [{ field: 'file', issue, message, ...(Number.isInteger(line) ? { rowNumber: line } : {}) }],
    }));

    csv.on('data', ({ record, info }) => {
      if (settled) return;
      if (!headers) {
        headers = record;
        try {
          validateHeaders(headers);
        } catch (error) {
          fail(error);
        }
        return;
      }
      if (record.length !== headers.length) {
        failAtLine('CSV_COLUMN_COUNT', 'CSV rows must have the same number of fields as the header', info?.lines);
        return;
      }
      if (rowCount >= CSV_IMPORT_LIMITS.dataRows) {
        fail(httpError(413, 'CSV_ROW_LIMIT_EXCEEDED', 'CSV exceeds the 5,000 data row limit', 'file'));
        return;
      }
      rowCount += 1;
      rows.push(record);
    });

    csv.once('error', (error) => {
      if (error instanceof AppError) {
        fail(error);
      } else if (error?.code === 'CSV_RECORD_INCONSISTENT_FIELDS_LENGTH') {
        failAtLine('CSV_COLUMN_COUNT', 'CSV rows must have a consistent field count', error.lines);
      } else if (error?.code === 'CSV_QUOTE_NOT_CLOSED') {
        failAtLine('CSV_QUOTE_NOT_CLOSED', 'A quoted field is not closed', error.lines);
      } else if (['INVALID_OPENING_QUOTE', 'CSV_INVALID_CLOSING_QUOTE'].includes(error?.code)) {
        failAtLine('CSV_QUOTE_MISPLACED', 'A quote mark is in the wrong place', error.lines);
      } else if (error?.code === 'CSV_MAX_RECORD_SIZE') {
        fail(httpError(413, 'PAYLOAD_TOO_LARGE', 'CSV record exceeds the supported size', 'file'));
      } else {
        failAtLine('CSV_SYNTAX', 'CSV syntax is invalid', error?.lines);
      }
    });

    validator.once('error', fail);
    file.once('error', () => fail(httpError(400, 'INVALID_MULTIPART_SYNTAX', 'Multipart file stream ended unexpectedly')));
    file.once('limit', () => fail(httpError(413, 'CSV_FILE_TOO_LARGE', 'CSV file exceeds the 5 MB limit', 'file')));
    csv.once('end', () => {
      if (settled) return;
      if (!headers) {
        fail(httpError(422, 'CSV_MAPPING_INVALID', 'CSV must contain a header row', 'file'));
        return;
      }
      settled = true;
      resolve({ headers, rows, rowCount, byteLength, fileSha256: fileHash.digest('hex') });
    });

    file.pipe(validator).pipe(csv);
  });
}

/**
 * Parse the bounded multipart preview payload without disk writes.
 * On success, req.csvImport contains a bounded CSV preview and string form fields.
 */
export function createCsvUploadParser() {
  return function csvUploadParser(req, _res, next) {
    try {
      validateBoundary(req.headers?.['content-type']);
    } catch (error) {
      req.resume();
      next(error);
      return;
    }

    const contentLength = req.headers?.['content-length'];
    if (contentLength !== undefined && (!/^\d+$/.test(String(contentLength)) || Number(contentLength) > CSV_IMPORT_LIMITS.requestBytes)) {
      req.resume();
      next(httpError(413, 'PAYLOAD_TOO_LARGE', 'Multipart request exceeds the supported size'));
      return;
    }

    let busboy;
    try {
      busboy = new Busboy({
        headers: req.headers,
        preservePath: false,
        limits: {
          fieldNameSize: 100,
          fieldSize: CSV_IMPORT_LIMITS.multipartFieldBytes,
          fields: ALLOWED_FIELDS.size,
          fileSize: CSV_IMPORT_LIMITS.csvBytes + 1,
          files: 1,
          parts: 1 + ALLOWED_FIELDS.size,
          headerPairs: 32,
        },
      });
    } catch {
      req.resume();
      next(invalidMultipart());
      return;
    }

    let requestBytes = 0;
    let fileCount = 0;
    let fieldBytes = 0;
    let csvResult;
    let csvTask = Promise.resolve();
    let failure;
    let completed = false;
    const fields = Object.create(null);
    const fileStreams = new Set();

    const finish = (error, value = undefined) => {
      if (completed) return;
      completed = true;
      req.removeListener('data', countRequestBytes);
      req.removeListener('aborted', onAborted);
      req.removeListener('error', onRequestError);
      if (!error) {
        req.csvImport = value;
        next();
      } else {
        next(error);
      }
    };

    const fail = (error) => {
      if (failure || completed) return;
      failure = error instanceof AppError ? error : invalidMultipart();
      for (const stream of fileStreams) stream.resume();
      if (busboy && !busboy.destroyed) busboy.destroy();
      if (!req.complete) req.resume();
      finish(failure);
    };

    function countRequestBytes(chunk) {
      requestBytes += chunk.length;
      if (requestBytes > CSV_IMPORT_LIMITS.requestBytes) {
        fail(httpError(413, 'PAYLOAD_TOO_LARGE', 'Multipart request exceeds the supported size'));
      }
    }

    function onAborted() {
      fail(httpError(400, 'INVALID_MULTIPART_SYNTAX', 'Multipart request was interrupted'));
    }

    function onRequestError() {
      fail(httpError(400, 'INVALID_MULTIPART_SYNTAX', 'Multipart request stream failed'));
    }

    req.on('data', countRequestBytes);
    req.once('aborted', onAborted);
    req.once('error', onRequestError);

    busboy.on('file', (fieldName, file, fileInfo) => {
      fileStreams.add(file);
      fileCount += 1;
      if (fieldName !== 'file' || fileCount !== 1) {
        file.resume();
        fail(httpError(422, 'VALIDATION_ERROR', 'Multipart request must contain exactly one file field named file'));
        return;
      }
      const filename = String(fileInfo?.filename ?? '').trim().toLowerCase();
      const mimeType = String(fileInfo?.mimeType ?? '').trim().toLowerCase().split(';')[0].trim();
      const hasCsvExtension = !filename || filename.endsWith('.csv');
      const allowedMime = !mimeType || [
        'text/csv',
        'text/plain',
        'application/csv',
        'application/vnd.ms-excel',
        'application/octet-stream',
      ].includes(mimeType);
      if (!hasCsvExtension || !allowedMime) {
        file.resume();
        fail(httpError(422, 'VALIDATION_ERROR', 'Only UTF-8 .csv files are supported for market imports', 'file'));
        return;
      }
      csvTask = parseCsvFile(file).then((result) => {
        csvResult = result;
      }).catch(fail);
    });

    busboy.on('field', (fieldName, value, nameTruncated, valueTruncated) => {
      if (failure) return;
      const size = Buffer.byteLength(value, 'utf8');
      fieldBytes += size;
      if (nameTruncated || valueTruncated || fieldBytes > CSV_IMPORT_LIMITS.multipartFieldBytes) {
        fail(httpError(413, 'PAYLOAD_TOO_LARGE', 'Multipart form fields exceed the supported size'));
        return;
      }
      if (!ALLOWED_FIELDS.has(fieldName) || Object.hasOwn(fields, fieldName)) {
        fail(httpError(422, 'VALIDATION_ERROR', 'Multipart request contains an unsupported or repeated field'));
        return;
      }
      fields[fieldName] = value;
    });

    busboy.once('filesLimit', () => fail(httpError(422, 'VALIDATION_ERROR', 'Multipart request must contain one CSV file')));
    busboy.once('fieldsLimit', () => fail(httpError(413, 'PAYLOAD_TOO_LARGE', 'Multipart request contains too many fields')));
    busboy.once('partsLimit', () => fail(httpError(422, 'VALIDATION_ERROR', 'Multipart request contains too many parts')));
    busboy.once('error', () => fail(invalidMultipart()));
    busboy.once('finish', async () => {
      if (failure) return;
      await csvTask;
      if (failure || completed) return;
      if (fileCount !== 1 || !csvResult) {
        fail(httpError(422, 'CSV_MAPPING_INVALID', 'Multipart request must contain one CSV file named file', 'file'));
        return;
      }
      finish(null, { fields, ...csvResult, requestBytes });
    });

    req.pipe(busboy);
  };
}
