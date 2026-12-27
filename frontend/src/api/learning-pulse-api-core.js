function dataOf(response) {
  return response.data.data;
}

export function createLearningPulseApi(apiClient) {
  if (!apiClient || typeof apiClient.get !== 'function' || typeof apiClient.post !== 'function') {
    throw new TypeError('Learning Pulse API requires the shared API client');
  }
  return Object.freeze({
    cohorts: ({ signal } = {}) => apiClient.get('/me/learning-cohorts', { signal }).then(dataOf),
    list: (organizationPublicId = null, { signal, params } = {}) => {
      const path = organizationPublicId
        ? `/orgs/${encodeURIComponent(organizationPublicId)}/pulses`
        : '/growth/pulses';
      return apiClient.get(path, { signal, params }).then(dataOf);
    },
    create: (input, organizationPublicId = null) => {
      const path = organizationPublicId
        ? `/orgs/${encodeURIComponent(organizationPublicId)}/pulses`
        : '/growth/pulses';
      return apiClient.post(path, input).then(dataOf);
    },
  });
}
