import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Duplex } from 'node:stream';
import test, { after } from 'node:test';
import tls from 'node:tls';
import mysql from 'mysql2/promise';
import { parseEnv } from '../../src/config/env.js';
import { createMysqlTlsConnectionOptions } from '../../src/db/mysql-tls.js';

function findOpenssl() {
  const candidates = [
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
  ];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // try next candidate
    }
  }
  return null;
}

const openssl = findOpenssl();
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'll-mysql-tls-e2e-'));
after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

function generateCertSet(dir, { caCn, serverCn, san, days = 2, caKeyPath = null, caCertPath = null, caDays = 30 }) {
  fs.mkdirSync(dir, { recursive: true });
  const outCaKey = caKeyPath ?? path.join(dir, 'ca-key.pem');
  const outCaCert = caCertPath ?? path.join(dir, 'ca-cert.pem');
  const extPath = path.join(dir, 'server-ext.cnf');
  const caExtPath = path.join(dir, 'ca-ext.cnf');
  const serverKey = path.join(dir, 'server-key.pem');
  const serverCsr = path.join(dir, 'server.csr');
  const serverCert = path.join(dir, 'server-cert.pem');

  if (!caKeyPath) {
    fs.writeFileSync(
      caExtPath,
      [
        '[req]',
        'distinguished_name=dn',
        'x509_extensions=v3_ca',
        'prompt=no',
        '[dn]',
        `CN=${caCn}`,
        '[v3_ca]',
        'basicConstraints=critical,CA:TRUE,pathlen:0',
        'keyUsage=critical,keyCertSign,cRLSign',
        '',
      ].join('\n'),
      'ascii',
    );
    execFileSync(openssl, ['genrsa', '-out', outCaKey, '2048'], { stdio: 'ignore' });
    execFileSync(openssl, [
      'req', '-x509', '-new', '-nodes', '-key', outCaKey, '-sha256',
      '-days', String(caDays), '-config', caExtPath, '-out', outCaCert,
    ], { stdio: 'pipe', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
  }

  fs.writeFileSync(
    extPath,
    `[server_cert]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=${san}\n`,
    'ascii',
  );
  execFileSync(openssl, ['genrsa', '-out', serverKey, '2048'], { stdio: 'ignore' });
  execFileSync(openssl, ['req', '-new', '-key', serverKey, '-subj', `/CN=${serverCn}`, '-out', serverCsr], {
    stdio: 'pipe',
    env: { ...process.env, MSYS_NO_PATHCONV: '1' },
  });
  execFileSync(openssl, [
    'x509', '-req', '-in', serverCsr, '-CA', outCaCert, '-CAkey', outCaKey,
    '-CAcreateserial', '-days', String(days), '-sha256',
    '-extfile', extPath, '-extensions', 'server_cert', '-out', serverCert,
  ], { stdio: 'ignore' });

  return {
    caKey: outCaKey,
    caCert: outCaCert,
    serverKey,
    serverCert,
    serverKeyPem: fs.readFileSync(serverKey, 'utf8'),
    serverCertPem: fs.readFileSync(serverCert, 'utf8'),
  };
}

/**
 * Minimal MySQL v10 TCP mock supporting SSLRequest -> Node TLS upgrade.
 * After TLS succeeds, responds with an OK packet or terminates cleanly so
 * mysql2 exercises its REAL startTLS + rejectUnauthorized + verifyIdentity path.
 */
function buildMysqlHandshakeV10Packet() {
  const version = Buffer.from('8.0.44-mock\0', 'ascii');
  const connId = Buffer.alloc(4);
  connId.writeUInt32LE(42, 0);
  const salt1 = Buffer.alloc(8, 0x31);
  const filler = Buffer.from([0x00]);
  // Lower capabilities: CLIENT_LONG_PASSWORD|CLIENT_PROTOCOL_41|CLIENT_SSL|CLIENT_SECURE_CONNECTION
  const capLow = Buffer.from([0x01 | 0x02, 0x02 | 0x08 | 0x80]); // includes CLIENT_SSL (0x0800)
  const charset = Buffer.from([0x2d]);
  const status = Buffer.from([0x02, 0x00]);
  const capHigh = Buffer.from([0x00, 0x00]);
  const authLen = Buffer.from([21]);
  const reserved = Buffer.alloc(10, 0);
  const salt2 = Buffer.alloc(13, 0x32);
  salt2[12] = 0x00;
  const plugin = Buffer.from('mysql_native_password\0', 'ascii');
  const payload = Buffer.concat([Buffer.from([0x0a]), version, connId, salt1, filler, capLow, charset, status, capHigh, authLen, reserved, salt2, plugin]);
  const header = Buffer.alloc(4);
  header.writeUIntLE(payload.length, 0, 3);
  header[3] = 0;
  return Buffer.concat([header, payload]);
}

function buildOkPacket(seq) {
  const payload = Buffer.from([0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00]);
  const header = Buffer.alloc(4);
  header.writeUIntLE(payload.length, 0, 3);
  header[3] = seq;
  return Buffer.concat([header, payload]);
}

async function startMockMysqlTlsServer({ certPem, keyPem, t }) {
  let tlsEstablished = false;
  let lastServerError = null;
  const activeSockets = new Set();
  const server = net.createServer((socket) => {
    activeSockets.add(socket);
    socket.on('close', () => activeSockets.delete(socket));
    socket.on('error', (err) => { lastServerError = err; });
    socket.write(buildMysqlHandshakeV10Packet());
    let pending = Buffer.alloc(0);
    const onHandshakeData = (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      if (pending.length < 4) return;
      const packetLength = pending.readUIntLE(0, 3);
      const totalLength = 4 + packetLength;
      if (pending.length < totalLength) return;
      socket.off('data', onHandshakeData);
      const remainder = pending.subarray(totalLength);
      // Bridge raw bytes into a Duplex because mysql2 coalesces SSLRequest + TLS ClientHello
      // and Node's TLSSocket reads raw TCP handles directly (ignoring socket.unshift).
      const bridge = new Duplex({
        read() {},
        write(data, enc, cb) {
          if (socket.destroyed) { cb(); return; }
          socket.write(data, enc, cb);
        },
        final(cb) {
          if (socket.destroyed) { cb(); return; }
          socket.end(cb);
        },
      });
      bridge.on('error', (err) => { lastServerError = err; });
      if (remainder.length > 0) bridge.push(remainder);
      socket.on('data', (data) => bridge.push(data));
      socket.on('end', () => bridge.push(null));
      socket.on('close', () => { if (!bridge.destroyed) bridge.destroy(); });

      const tlsSocket = new tls.TLSSocket(bridge, {
        isServer: true,
        cert: certPem,
        key: keyPem,
        minVersion: 'TLSv1.2',
      });
      tlsSocket.on('error', (err) => { lastServerError = err; });
      tlsSocket.once('secure', () => {
        tlsEstablished = true;
        tlsSocket.once('data', (pkt) => {
          const seq = pkt.length >= 4 ? pkt[3] : 2;
          tlsSocket.write(buildOkPacket((seq + 1) & 0xff));
        });
      });
    };
    socket.on('data', onHandshakeData);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    for (const s of activeSockets) s.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return {
    port: server.address().port,
    get tlsEstablished() { return tlsEstablished; },
    get lastServerError() { return lastServerError; },
  };
}

test('[PURE UNIT] createMysqlTlsConnectionOptions enforces TLSv1.2+, trims caPath, rejects private keys, non-CA, IP, and placeholders', {
  skip: openssl ? false : 'openssl binary unavailable',
}, () => {
  const good = generateCertSet(path.join(tmpDir, 'opts-good'), {
    caCn: 'LearnLoop Test Root CA',
    serverCn: 'ChivasV',
    san: 'DNS:ChivasV,IP:127.0.0.1',
  });

  // Trimmed valid CA path succeeds and pins TLSv1.2+
  const opts = createMysqlTlsConnectionOptions({
    networkHost: '127.0.0.1',
    port: 3307,
    tlsServerName: ' ChivasV ',
    caPath: `  ${good.caCert}  `,
  });
  assert.equal(opts.host, 'ChivasV');
  assert.equal(opts.ssl.rejectUnauthorized, true);
  assert.equal(opts.ssl.verifyIdentity, true);
  assert.equal(opts.ssl.minVersion, 'TLSv1.2');

  // Private key PEM passed as CA must fail closed
  assert.throws(() => createMysqlTlsConnectionOptions({
    networkHost: '127.0.0.1', port: 3307, tlsServerName: 'ChivasV', caPath: good.caKey,
  }), /could not be read as a valid CA certificate/);

  // Non-CA leaf cert passed as CA must fail closed
  assert.throws(() => createMysqlTlsConnectionOptions({
    networkHost: '127.0.0.1', port: 3307, tlsServerName: 'ChivasV', caPath: good.serverCert,
  }), /could not be read as a valid CA certificate/);

  // Mixed bundle containing valid CA + non-CA leaf cert must fail closed
  const mixedBundle = path.join(tmpDir, 'mixed-bundle.pem');
  fs.writeFileSync(mixedBundle, `${fs.readFileSync(good.caCert, 'utf8')}\n${good.serverCertPem}`, 'utf8');
  assert.throws(() => createMysqlTlsConnectionOptions({
    networkHost: '127.0.0.1', port: 3307, tlsServerName: 'ChivasV', caPath: mixedBundle,
  }), /could not be read as a valid CA certificate/);

  // IP, blank, and placeholder values rejected
  for (const badServerName of ['', '127.0.0.1', '::1', 'REPLACE_WITH_DNS_NAME_IN_SERVER_CERT_SAN']) {
    assert.throws(() => createMysqlTlsConnectionOptions({
      networkHost: '127.0.0.1', port: 3307, tlsServerName: badServerName, caPath: good.caCert,
    }), /must be a DNS name/);
  }
  for (const badCa of ['', '   ', 'REPLACE_WITH_LOCAL_MYSQL_CA_PEM_PATH', 'CHANGEME_CA']) {
    assert.throws(() => createMysqlTlsConnectionOptions({
      networkHost: '127.0.0.1', port: 3307, tlsServerName: 'ChivasV', caPath: badCa,
    }), /MYSQL_SSL_CA must be set/);
  }
});

test('[PURE UNIT] parseEnv fails closed when MYSQL_SSL_CA or MYSQL_TLS_SERVER_NAME are missing or IP', () => {
  const baseEnv = {
    NODE_ENV: 'test',
    APP_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '3000',
    TRUST_PROXY: 'false',
    CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
    MYSQL_HOST: '127.0.0.1',
    MYSQL_PORT: '3307',
    MYSQL_USER: 'learnloop_app',
    MYSQL_PASSWORD: 'synthetic_password_only',
    MYSQL_DATABASE: 'learnloop_test',
    MYSQL_SSL_CA: 'C:/synthetic/ca.pem',
    MYSQL_TLS_SERVER_NAME: 'ChivasV',
    JWT_SIGNING_SECRET: Buffer.alloc(32, 0x33).toString('base64url'),
  };
  assert.equal(parseEnv(baseEnv).MYSQL_TLS_SERVER_NAME, 'ChivasV');
  assert.throws(() => parseEnv({ ...baseEnv, MYSQL_SSL_CA: '' }), /MYSQL_SSL_CA/);
  assert.throws(() => parseEnv({ ...baseEnv, MYSQL_TLS_SERVER_NAME: '' }), /MYSQL_TLS_SERVER_NAME/);
  assert.throws(() => parseEnv({ ...baseEnv, MYSQL_TLS_SERVER_NAME: '127.0.0.1' }), /DNS SAN name/);
});

test('[LIVE LOOPBACK TLS] mysql2@3.26.7 enforces strict CA chain and DNS SAN verifyIdentity during STARTTLS', {
  skip: openssl ? false : 'openssl binary unavailable',
}, async (t) => {
  const validSet = generateCertSet(path.join(tmpDir, 'hs-valid'), {
    caCn: 'LearnLoop Mock Root CA A',
    serverCn: 'ChivasV',
    san: 'DNS:ChivasV,IP:127.0.0.1',
  });
  const wrongCaSet = generateCertSet(path.join(tmpDir, 'hs-wrong-ca'), {
    caCn: 'LearnLoop Mock Root CA B',
    serverCn: 'ChivasV',
    san: 'DNS:ChivasV,IP:127.0.0.1',
  });
  const wrongSanSet = generateCertSet(path.join(tmpDir, 'hs-wrong-san'), {
    caCn: 'LearnLoop Mock Root CA A',
    serverCn: 'other-host.local',
    san: 'DNS:other-host.local',
    caKeyPath: validSet.caKey,
    caCertPath: validSet.caCert,
  });

  // 1. Valid CA + matching DNS SAN -> connects cleanly over TLS
  const okSrv = await startMockMysqlTlsServer({ certPem: validSet.serverCertPem, keyPem: validSet.serverKeyPem, t });
  const okOpts = createMysqlTlsConnectionOptions({
    networkHost: '127.0.0.1', port: okSrv.port, tlsServerName: 'ChivasV', caPath: validSet.caCert,
  });
  const okConn = await mysql.createConnection({ ...okOpts, user: 'learnloop_app', password: 'synthetic', database: 'learnloop_test' });
  assert.equal(okSrv.tlsEstablished, true);
  await okConn.end();

  // 2. Wrong CA (valid SAN but untrusted root) -> MUST reject
  const badCaSrv = await startMockMysqlTlsServer({ certPem: validSet.serverCertPem, keyPem: validSet.serverKeyPem, t });
  const badCaOpts = createMysqlTlsConnectionOptions({
    networkHost: '127.0.0.1', port: badCaSrv.port, tlsServerName: 'ChivasV', caPath: wrongCaSet.caCert,
  });
  await assert.rejects(
    () => mysql.createConnection({ ...badCaOpts, user: 'learnloop_app', password: 'synthetic', database: 'learnloop_test' }),
    (err) => err.code === 'HANDSHAKE_SSL_ERROR'
      && /unable to verify the first certificate|self-signed certificate|invalid signature/i.test(err.message),
  );
  assert.equal(badCaSrv.tlsEstablished, false);

  // 3. Trusted CA + WRONG DNS SAN -> verifyIdentity MUST reject with hostname mismatch
  const badSanSrv = await startMockMysqlTlsServer({ certPem: wrongSanSet.serverCertPem, keyPem: wrongSanSet.serverKeyPem, t });
  const badSanOpts = createMysqlTlsConnectionOptions({
    networkHost: '127.0.0.1', port: badSanSrv.port, tlsServerName: 'ChivasV', caPath: validSet.caCert,
  });
  await assert.rejects(
    () => mysql.createConnection({ ...badSanOpts, user: 'learnloop_app', password: 'synthetic', database: 'learnloop_test' }),
    (err) => err.code === 'HANDSHAKE_SSL_ERROR'
      && /Hostname\/IP does not match certificate's altnames/i.test(err.message),
  );

  // 4. Self-signed server cert -> MUST reject
  const selfSignedKey = path.join(tmpDir, 'ss-key.pem');
  const selfSignedCert = path.join(tmpDir, 'ss-cert.pem');
  const ssExt = path.join(tmpDir, 'ss-ext.cnf');
  fs.writeFileSync(
    ssExt,
    [
      '[req]',
      'distinguished_name=dn',
      'x509_extensions=v3',
      'prompt=no',
      '[dn]',
      'CN=ChivasV',
      '[v3]',
      'subjectAltName=DNS:ChivasV',
      '',
    ].join('\n'),
    'ascii',
  );
  execFileSync(openssl, ['genrsa', '-out', selfSignedKey, '2048'], { stdio: 'ignore' });
  execFileSync(openssl, [
    'req', '-x509', '-new', '-nodes', '-key', selfSignedKey, '-sha256', '-days', '2',
    '-config', ssExt, '-out', selfSignedCert,
  ], { stdio: 'pipe', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
  const ssSrv = await startMockMysqlTlsServer({
    certPem: fs.readFileSync(selfSignedCert, 'utf8'),
    keyPem: fs.readFileSync(selfSignedKey, 'utf8'),
    t,
  });
  const ssOpts = createMysqlTlsConnectionOptions({
    networkHost: '127.0.0.1', port: ssSrv.port, tlsServerName: 'ChivasV', caPath: validSet.caCert,
  });
  await assert.rejects(
    () => mysql.createConnection({ ...ssOpts, user: 'learnloop_app', password: 'synthetic', database: 'learnloop_test' }),
    (err) => err.code === 'HANDSHAKE_SSL_ERROR'
      && /self-signed certificate|unable to verify the first certificate/i.test(err.message),
  );
  assert.equal(ssSrv.tlsEstablished, false);
});
