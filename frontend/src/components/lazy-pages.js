const loaders = [];

/** Notes a split-off page, so it can be fetched ahead once the browser is idle. */
export function ahead(load) {
  loaders.push(load);
  return load;
}

/** Fetches the pages one at a time, so the first screen is never slowed and a click does not wait. */
export function preloadPages() {
  let cancelled = false;
  const idle = window.requestIdleCallback || ((run) => window.setTimeout(run, 200));
  const next = (index) => {
    if (cancelled || index >= loaders.length) return;
    idle(() => { loaders[index]().catch(() => {}).finally(() => next(index + 1)); });
  };
  next(0);
  return () => { cancelled = true; };
}
