export function safeInternalDestination(value, fallback = '/app') {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return fallback;
  try {
    const destination = new URL(value, 'http://learnloop.local');
    if (destination.origin !== 'http://learnloop.local' || value.startsWith('/\\')) return fallback;
    return `${destination.pathname}${destination.search}${destination.hash}`;
  } catch {
    return fallback;
  }
}
