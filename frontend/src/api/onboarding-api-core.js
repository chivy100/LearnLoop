const dataOf = (response) => response?.data?.data ?? response?.data;

function toScopeParams(scopeOrOrgId) {
  if (!scopeOrOrgId) return undefined;
  if (typeof scopeOrOrgId === 'string') return { orgId: scopeOrOrgId };
  const params = {};
  if (scopeOrOrgId.contextType) params.context = scopeOrOrgId.contextType;
  if (scopeOrOrgId.organizationPublicId) params.orgId = scopeOrOrgId.organizationPublicId;
  if (scopeOrOrgId.groupPublicId) params.groupId = scopeOrOrgId.groupPublicId;
  if (scopeOrOrgId.role) params.role = scopeOrOrgId.role;
  return Object.keys(params).length > 0 ? params : undefined;
}

export function createOnboardingApi(apiClient) {
  if (!apiClient || typeof apiClient.get !== 'function' || typeof apiClient.patch !== 'function' || typeof apiClient.post !== 'function') {
    throw new TypeError('Onboarding API requires the shared API client');
  }
  return Object.freeze({
    active: (scopeOrOrgId = null) =>
      apiClient.get('/onboarding/active', { params: toScopeParams(scopeOrOrgId) }).then(dataOf),
    update: (payload, scopeOrOrgId = null) =>
      apiClient.patch('/onboarding/progress', payload, { params: toScopeParams(scopeOrOrgId) }).then(dataOf),
    dismissHint: (contextKey, organizationPublicId = null) =>
      apiClient.post(
        '/onboarding/contextual-dismissals',
        { contextKey },
        { params: organizationPublicId ? { orgId: organizationPublicId } : undefined },
      ).then(dataOf),
  });
}
