// A link other people are asked to open must not point back into their own network.
const PRIVATE_V4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./];
const PRIVATE_NAMES = /(^|\.)(localhost|local|internal|lan|home\.arpa)$/;

export function isInternalHost(hostname) {
  const host = String(hostname).toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[')) {
    const address = host.slice(1, -1);
    // Loopback, unspecified, unique-local, link-local, and IPv4 written inside IPv6.
    return /^(::1?$|::ffff:|f[cd]|fe[89ab])/.test(address);
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return PRIVATE_V4.some((range) => range.test(host));
  return !host.includes('.') || PRIVATE_NAMES.test(host);
}
