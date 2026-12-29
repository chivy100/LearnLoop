import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import test, { after, before } from 'node:test';
import express from 'express';
import { createGlobalErrorHandler } from '../../src/http/error-handler.js';
import { CSV_IMPORT_LIMITS, createCsvUploadParser } from '../../src/modules/market/csv-upload-parser.js';

const BOUNDARY = 'learnloop-unit-boundary';
let server;
let baseUrl;

function multipart(parts, boundary = BOUNDARY) {
  const chunks = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"${part.filename === undefined ? '' : `; filename="${part.filename}"`}\r\n${part.contentType ? `Content-Type: ${part.contentType}\r\n` : ''}\r\n`));
    chunks.push(Buffer.isBuffer(part.value) ? part.value : Buffer.from(String(part.value), 'utf8'));
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(chunks);
}

function filePart(value, options = {}) {
  return {
    name: options.name ?? 'file',
    filename: options.filename ?? 'untrusted-name.csv',
    contentType: options.contentType ?? 'application/octet-stream',
    value,
  };
}

function post(body, { contentType = `multipart/form-data; boundary=${BOUNDARY}`, contentLength, chunked = false } = {}) {
  return new Promise((resolve, reject) => {
    let request;
    const timeout = setTimeout(() => {
      request?.destroy();
      reject(new Error('Test request timed out'));
    }, 5_000);
    request = httpRequest(baseUrl, {
      method: 'POST',
      headers: {
        'content-type': contentType,
        ...(contentLength === undefined ? {} : { 'content-length': String(contentLength) }),
        ...(chunked ? { 'transfer-encoding': 'chunked' } : {}),
      },
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.once('end', () => {
        clearTimeout(timeout);
        try {
          resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
        } catch (error) {
          reject(error);
        }
      });
    });
    request.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    request.end(body);
  });
}

before(async () => {
  const parser = createCsvUploadParser();
  const globalErrorHandler = createGlobalErrorHandler();
  const app = express();
  app.use((req, _res, next) => {
    req.requestId = 'import-test';
    next();
  });
  app.post('/preview', parser, (req, res) => {
    const { headers, rows, rowCount, byteLength, fileSha256, requestBytes, fields } = req.csvImport;
    res.json({
      headers,
      firstRow: byteLength < 1_000 ? rows[0] : undefined,
      rowCount,
      byteLength,
      fileSha256,
      requestBytes,
      fields,
    });
  });
  app.use(globalErrorHandler);
  server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/preview`;
});

after(async () => {
  if (server?.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test('parses UTF-8 BOM, quoted commas, escaped quotes, multiline values, and ignores blank physical lines', async () => {
  const csv = '\uFEFFtitle,description\r\n"Engineer, AI","She said ""hello""\nand left"\r\n\r\n';
  const body = multipart([filePart(csv)]);
  const response = await post(body);

  assert.equal(response.status, 200);
  assert.deepEqual(response.body.headers, ['title', 'description']);
  assert.deepEqual(response.body.firstRow, ['Engineer, AI', 'She said "hello"\nand left']);
  assert.equal(response.body.rowCount, 1);
  assert.equal(response.body.byteLength, Buffer.byteLength(csv));
  assert.equal(response.body.fileSha256, createHash('sha256').update(Buffer.from(csv, 'utf8')).digest('hex'));
  assert.deepEqual(response.body.fields, {});
});

test('rejects client-selectable legacy duplicate policies', async () => {
  const response = await post(multipart([
    filePart('title,external_ref\nEngineer,https://jobs.example.test/1\n'),
    { name: 'duplicatePolicy', value: 'update' },
  ]));
  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'VALIDATION_ERROR');
});

test('accepts exactly 5 MB of CSV and rejects one byte over the cap', async () => {
  assert.equal(CSV_IMPORT_LIMITS.csvBytes, 5_242_880);
  const exactCsv = Buffer.concat([Buffer.from('h\n'), Buffer.alloc(CSV_IMPORT_LIMITS.csvBytes - 2, 0x61)]);
  const exact = await post(multipart([filePart(exactCsv)]));
  assert.equal(exact.status, 200);
  assert.equal(exact.body.byteLength, CSV_IMPORT_LIMITS.csvBytes);
  assert.equal(exact.body.rowCount, 1);

  const oversizedCsv = Buffer.concat([exactCsv, Buffer.from('a')]);
  const oversized = await post(multipart([filePart(oversizedCsv)]));
  assert.equal(oversized.status, 413);
  assert.equal(oversized.body.error.code, 'CSV_FILE_TOO_LARGE');
});

test('counts logical data rows without counting the header and stops at 5,001', async () => {
  const atLimitCsv = `id\n${Array.from({ length: CSV_IMPORT_LIMITS.dataRows }, (_, index) => index + 1).join('\n')}\n`;
  const atLimit = await post(multipart([filePart(atLimitCsv)]));
  assert.equal(atLimit.status, 200);
  assert.equal(atLimit.body.rowCount, 5_000);

  const overLimitCsv = `${atLimitCsv}5001\n`;
  const overLimit = await post(multipart([filePart(overLimitCsv)]));
  assert.equal(overLimit.status, 413);
  assert.equal(overLimit.body.error.code, 'CSV_ROW_LIMIT_EXCEEDED');
});

test('rejects invalid UTF-8 and malformed CSV with canonical errors', async () => {
  const invalidUtf8 = await post(multipart([filePart(Buffer.from([0x68, 0x0a, 0xc3, 0x28]))]));
  assert.equal(invalidUtf8.status, 422);
  assert.equal(invalidUtf8.body.error.code, 'VALIDATION_ERROR');

  const malformedCsv = await post(multipart([filePart('header\n"unterminated')])) ;
  assert.equal(malformedCsv.status, 422);
  assert.equal(malformedCsv.body.error.code, 'VALIDATION_ERROR');

  const malformedMultipart = await post(multipart([filePart('id\n1\n')], 'different-boundary'));
  assert.equal(malformedMultipart.status, 400);
  assert.equal(malformedMultipart.body.error.code, 'INVALID_MULTIPART_SYNTAX');
});

test('rejects empty/duplicate/inconsistent headers and preserves the parser column boundary', async () => {
  for (const csv of ['\n', 'name, NAME\na,b\n', ',id\na,b\n']) {
    const response = await post(multipart([filePart(csv)]));
    assert.equal(response.status, 422);
    assert.equal(response.body.error.code, 'CSV_MAPPING_INVALID');
  }

  const inconsistent = await post(multipart([filePart('a,b\n1\n')]));
  assert.equal(inconsistent.status, 422);
  assert.equal(inconsistent.body.error.code, 'VALIDATION_ERROR');

  const canonicalMappingHeaders = 'title,role,level,location,skills_raw,collected_at,source_published_at,external_ref,description';
  const canonicalMapping = await post(multipart([filePart(`${canonicalMappingHeaders}\nEngineer,software_engineer,senior,Hanoi,Node.js,2026-12-20,,job-1,Backend role\n`)]));
  assert.equal(canonicalMapping.status, 200);
  assert.deepEqual(canonicalMapping.body.headers, canonicalMappingHeaders.split(','));

  const atColumnLimit = `${Array.from({ length: CSV_IMPORT_LIMITS.columns }, (_, i) => `h${i}`).join(',')}\n`;
  const acceptedColumnLimit = await post(multipart([filePart(atColumnLimit)]));
  assert.equal(acceptedColumnLimit.status, 200);
  assert.equal(acceptedColumnLimit.body.headers.length, CSV_IMPORT_LIMITS.columns);

  const manyColumns = `${Array.from({ length: CSV_IMPORT_LIMITS.columns + 1 }, (_, i) => `h${i}`).join(',')}\n`;
  const tooManyColumns = await post(multipart([filePart(manyColumns)]));
  assert.equal(tooManyColumns.status, 413);
  assert.equal(tooManyColumns.body.error.code, 'PAYLOAD_TOO_LARGE');

  const longButBoundedHeader = 'h'.repeat(65_537);
  const acceptedLongHeader = await post(multipart([filePart(`${longButBoundedHeader}\n`)]));
  assert.equal(acceptedLongHeader.status, 200);
  assert.deepEqual(acceptedLongHeader.body.headers, [longButBoundedHeader]);
});

test('enforces multipart boundary, total request, field, part-name and duplicate-field limits', async () => {
  const longBoundary = await post(Buffer.alloc(0), { contentType: `multipart/form-data; boundary=${'x'.repeat(71)}` });
  assert.equal(longBoundary.status, 400);
  assert.equal(longBoundary.body.error.code, 'INVALID_MULTIPART_SYNTAX');

  const oversizedDeclaredBody = await post(Buffer.alloc(CSV_IMPORT_LIMITS.requestBytes + 1), {
    contentLength: CSV_IMPORT_LIMITS.requestBytes + 1,
  });
  assert.equal(oversizedDeclaredBody.status, 413);
  assert.equal(oversizedDeclaredBody.body.error.code, 'PAYLOAD_TOO_LARGE');

  const streamOversized = await post(Buffer.alloc(CSV_IMPORT_LIMITS.requestBytes + 1), {
    contentType: `multipart/form-data; boundary=${BOUNDARY}`,
    chunked: true,
  });
  assert.equal(streamOversized.status, 413);
  assert.equal(streamOversized.body.error.code, 'PAYLOAD_TOO_LARGE');

  const largeField = await post(multipart([
    filePart('id\n1\n'),
    { name: 'mapping', value: 'x'.repeat(CSV_IMPORT_LIMITS.multipartFieldBytes + 1) },
  ]));
  assert.equal(largeField.status, 413);
  assert.equal(largeField.body.error.code, 'PAYLOAD_TOO_LARGE');

  const unexpectedField = await post(multipart([filePart('id\n1\n'), { name: 'unexpected', value: 'x' }]));
  assert.equal(unexpectedField.status, 422);
  assert.equal(unexpectedField.body.error.code, 'VALIDATION_ERROR');

  const duplicateField = await post(multipart([
    filePart('id\n1\n'),
    { name: 'mapping', value: '{}' },
    { name: 'mapping', value: '{}' },
  ]));
  assert.equal(duplicateField.status, 422);
  assert.equal(duplicateField.body.error.code, 'VALIDATION_ERROR');

  const duplicateFiles = await post(multipart([filePart('id\n1\n'), filePart('id\n2\n')]));
  assert.equal(duplicateFiles.status, 422);
  assert.equal(duplicateFiles.body.error.code, 'VALIDATION_ERROR');
});

test('client disconnect does not poison the next request', async () => {
  await new Promise((resolve) => {
    const request = httpRequest(baseUrl, {
      method: 'POST',
      headers: {
        'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
        'transfer-encoding': 'chunked',
      },
    });
    request.on('error', () => resolve());
    request.write(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="x.csv"\r\n\r\nid\n`);
    setTimeout(() => request.destroy(), 10);
  });

  const afterDisconnect = await post(multipart([filePart('id\n1\n')]));
  assert.equal(afterDisconnect.status, 200);
  assert.equal(afterDisconnect.body.rowCount, 1);
});
