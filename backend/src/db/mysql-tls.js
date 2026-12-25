import fs from 'node:fs';
import { X509Certificate } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

const PLACEHOLDER_TOKENS = ['REPLACE_WITH_', 'CHANGEME', 'TODO_SECRET'];

function isPlaceholderValue(value) {
  return PLACEHOLDER_TOKENS.some((token) => value.includes(token));
}

function extractPemCertificates(pemText) {
  return pemText.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
}

/**
 * Build mysql2 options with separate TCP routing and TLS identity names.
 * The TCP socket connects to networkHost; mysql2 verifies the certificate
 * against tlsServerName. The server certificate must contain that DNS SAN.
 */
export function createMysqlTlsConnectionOptions({
  networkHost,
  port,
  tlsServerName,
  caPath,
  connect = net.connect,
}) {
  if (typeof networkHost !== 'string' || networkHost.trim() === '') {
    throw new Error('MYSQL_HOST must be configured for the MySQL TCP connection.');
  }
  if (!Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('MYSQL_PORT must be a valid TCP port.');
  }
  const normalizedServerName = typeof tlsServerName === 'string' ? tlsServerName.trim() : '';
  if (!normalizedServerName || net.isIP(normalizedServerName) || isPlaceholderValue(normalizedServerName)) {
    throw new Error('MYSQL_TLS_SERVER_NAME must be a DNS name covered by the server certificate SAN.');
  }
  const normalizedCaPath = typeof caPath === 'string' ? caPath.trim() : '';
  if (!normalizedCaPath || isPlaceholderValue(normalizedCaPath)) {
    throw new Error('MYSQL_SSL_CA must be set to the MySQL CA certificate path.');
  }

  let ca;
  try {
    ca = fs.readFileSync(normalizedCaPath, 'utf8');
    if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i.test(ca)) {
      throw new Error('MYSQL_SSL_CA must point to a public CA certificate, never a private key.');
    }
    const certBlocks = extractPemCertificates(ca);
    if (certBlocks.length === 0) {
      throw new Error('MYSQL_SSL_CA does not contain any PEM certificate blocks.');
    }
    const now = Date.now();
    for (const block of certBlocks) {
      const caCertificate = new X509Certificate(block);
      if (!caCertificate.ca || now < Date.parse(caCertificate.validFrom) || now > Date.parse(caCertificate.validTo)) {
        throw new Error('CA certificate is not a currently valid CA certificate.');
      }
    }
    tls.createSecureContext({ ca, minVersion: 'TLSv1.2' });
  } catch {
    throw new Error('MYSQL_SSL_CA could not be read as a valid CA certificate.');
  }

  return {
    host: normalizedServerName,
    port: Number(port),
    stream: () => connect({ host: networkHost.trim(), port: Number(port) }),
    ssl: {
      ca,
      rejectUnauthorized: true,
      verifyIdentity: true,
      minVersion: 'TLSv1.2',
    },
  };
}
