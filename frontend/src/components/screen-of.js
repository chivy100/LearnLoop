/** Addresses that are one screen (tabs, a detail drawer, a picked row) share a name; moving between them keeps the place. */
const SAME_SCREEN = [
  [/^\/growth\/(?!pulses)[^/]*$|^\/growth$/, 'growth'],
  [/^\/market\/jobs(\/[^/]+)?$/, 'jobs'],
  [/^\/community(\/charter|\/groups)?$/, 'community'],
  [/^(\/orgs\/[^/]+\/support\/cases)(\/[^/]+)?$/, '$1'],
  [/^(\/orgs\/[^/]+\/support\/feedback)(\/new)?$/, '$1'],
  [/^(\/orgs\/[^/]+\/shared-journals)(\/[^/]+)?$/, null],
];

export function screenOf(pathname) {
  const path = pathname.replace(/\/+$/, '') || '/';
  for (const [pattern, name] of SAME_SCREEN) {
    const match = name && pattern.exec(path);
    if (match) return name.replace('$1', match[1] ?? '');
  }
  return path;
}
