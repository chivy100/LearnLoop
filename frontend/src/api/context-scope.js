let generation = 0;
let controller = new AbortController();

export function getOrganizationRequestSignal() {
  return controller.signal;
}

export function getOrganizationContextGeneration() {
  return generation;
}

export function invalidateOrganizationRequests() {
  controller.abort();
  controller = new AbortController();
  generation += 1;
  return generation;
}
