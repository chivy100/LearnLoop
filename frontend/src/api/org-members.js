import { t } from '../i18n/locale.js';
import { validateEmailOnlyForm } from '../auth/form-validation.js';
import { localizeValidationMessage } from '../i18n/vi.js';

const ASSIGNABLE_ROLES = Object.freeze(['learner', 'instructor', 'mentor', 'employer']);

export function validateDirectAssignmentForm({ email = '', roles = [], reason = '' } = {}) {
  const errors = {};
  const emailError = validateEmailOnlyForm({ email }).email;
  if (emailError) errors.email = localizeValidationMessage(emailError);
  if (!Array.isArray(roles) || roles.length === 0) errors.roles = t('Vui lòng chọn ít nhất một vai trò trong tổ chức.');
  else if (roles.some((role) => !ASSIGNABLE_ROLES.includes(role))) errors.roles = t('Chỉ được chọn vai trò tổ chức được phép.');
  const cleanReason = String(reason).trim();
  if (!cleanReason) errors.reason = t('Vui lòng nhập lý do để ghi vào nhật ký kiểm toán.');
  else if (cleanReason.length > 500 || /[\u0000-\u001f\u007f]/u.test(cleanReason)) errors.reason = t('Lý do tối đa 500 ký tự và không chứa ký tự điều khiển.');
  return errors;
}

export function buildDirectAssignmentPayload({ email, roles, reason }) {
  const errors = validateDirectAssignmentForm({ email, roles, reason });
  if (Object.keys(errors).length) return { errors };
  return { errors: {}, payload: { email: String(email).trim().toLowerCase(), roles: [...roles], reason: String(reason).trim() } };
}

export async function assignOrganizationMember(apiClient, organizationPublicId, payload) {
  if (!apiClient || typeof apiClient.post !== 'function') throw new TypeError('An authenticated API client is required');
  if (typeof organizationPublicId !== 'string' || organizationPublicId.length === 0) throw new TypeError('Organization context is required');
  const response = await apiClient.post(`/orgs/${encodeURIComponent(organizationPublicId)}/members`, payload);
  return response.data.data;
}

export async function listOrganizationMembers(apiClient, organizationPublicId, { limit = 20, offset = 0, roleCounts = false, signal, q, sortBy, sortOrder } = {}) {
  const search = new URLSearchParams(Object.entries({ q, sortBy, sortOrder }).filter(([, value]) => value)).toString();
  const response = await apiClient.get(`/orgs/${encodeURIComponent(organizationPublicId)}/members?limit=${limit}&offset=${offset}${roleCounts ? '&roleCounts=1' : ''}${search ? `&${search}` : ''}`, { signal });
  return { items: response.data.data, pagination: response.data.pagination, roleCounts: response.data.meta?.roleCounts ?? null };
}

export async function updateOrganizationMemberRoles(apiClient, organizationPublicId, membershipId, payload) {
  const response = await apiClient.patch(`/orgs/${encodeURIComponent(organizationPublicId)}/members/${encodeURIComponent(membershipId)}/roles`, payload);
  return response.data.data;
}

const withSuccessors = (successors) => (successors?.length ? { communityOwnerSuccessors: successors } : {});

export async function removeOrganizationMember(apiClient, organizationPublicId, membershipId, { reason, successors }) {
  const response = await apiClient.delete(`/orgs/${encodeURIComponent(organizationPublicId)}/members/${encodeURIComponent(membershipId)}`, { data: { reason, ...withSuccessors(successors) } });
  return response.data.data;
}

export async function setOrganizationShare(apiClient, organizationPublicId, membershipId, { shareCode, shared, reason }) {
  const base = `/orgs/${encodeURIComponent(organizationPublicId)}/members/${encodeURIComponent(membershipId)}/shares`;
  const response = await apiClient.post(shared ? base : `${base}/revoke`, { shareCode, reason });
  return response.data.data;
}

/** Groups of the organization that need a new owner before this person goes; without a membership id, the reader's own. */
export async function listGroupSuccessors(apiClient, organizationPublicId, membershipId, { q = '', signal } = {}) {
  const response = await apiClient.get(`/orgs/${encodeURIComponent(organizationPublicId)}/members/${encodeURIComponent(membershipId ?? 'me')}/group-successors`, { params: q ? { q } : {}, signal });
  return response.data.data;
}

export async function listOwnerlessGroups(apiClient, organizationPublicId, { q = '', signal } = {}) {
  const response = await apiClient.get(`/orgs/${encodeURIComponent(organizationPublicId)}/ownerless-groups`, { params: q ? { q } : {}, signal });
  return response.data.data;
}

export async function assignGroupOwner(apiClient, organizationPublicId, groupPublicId, { userPublicId, reason }) {
  const response = await apiClient.post(`/orgs/${encodeURIComponent(organizationPublicId)}/ownerless-groups/${encodeURIComponent(groupPublicId)}/owner`, { userPublicId, reason });
  return response.data.data;
}

export async function leaveOrganization(apiClient, organizationPublicId, { reason, successors }) {
  const response = await apiClient.post(`/orgs/${encodeURIComponent(organizationPublicId)}/members/me/leave`, { reason, ...withSuccessors(successors) });
  return response.data.data;
}

export { ASSIGNABLE_ROLES };
