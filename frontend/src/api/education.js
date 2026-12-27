import { apiClient } from './client.js';
import { listOf } from './list-response.js';
import { organizationResourcePath } from './contexts.js';

function dataOf(response) {
  return response.data.data;
}

function cleanParams(params = {}) {
  const cleaned = {};
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

/**
 * Thin API client for Education Intelligence under `/orgs/:orgId/...`.
 * All server mutations compute aggregates, contributor Sets, and suppression strictly server-side.
 */
export const educationApi = Object.freeze({
  // Aggregate analytics reports
  getEducationReport: (organizationPublicId, params = {}, { signal } = {}) =>
    apiClient
      .get(organizationResourcePath(organizationPublicId, 'education/reports'), {
        params: cleanParams(params),
        signal,
      })
      .then(dataOf),

  // Feedback topic insights (non-employer)
  getEducationTopics: (organizationPublicId, params = {}, { signal } = {}) =>
    apiClient
      .get(organizationResourcePath(organizationPublicId, 'education/topics'), {
        params: cleanParams(params),
        signal,
      })
      .then(dataOf),

  // Persist server-computed proposal-linked snapshot
  persistEducationSnapshot: (organizationPublicId, payload = {}, { signal } = {}) =>
    apiClient
      .post(organizationResourcePath(organizationPublicId, 'education/snapshots'), payload, { signal })
      .then(dataOf),

  listSnapshots: (organizationPublicId, { signal } = {}) =>
    apiClient.get(organizationResourcePath(organizationPublicId, 'education/snapshots'), { signal }).then(dataOf),

  listReportCohorts: (organizationPublicId, { signal } = {}) =>
    apiClient.get(organizationResourcePath(organizationPublicId, 'education/report-cohorts'), { signal }).then(dataOf),

  addProposalProgress: (organizationPublicId, proposalId, payload) =>
    apiClient.post(organizationResourcePath(organizationPublicId, `improvement-proposals/${encodeURIComponent(proposalId)}/progress`), payload).then(dataOf),

  changeProposalOwner: (organizationPublicId, proposalId, payload) =>
    apiClient.post(organizationResourcePath(organizationPublicId, `improvement-proposals/${encodeURIComponent(proposalId)}/owner`), payload).then(dataOf),

  restoreStructure: (organizationPublicId, kind, id) =>
    apiClient.post(organizationResourcePath(organizationPublicId, `education/${kind}/${encodeURIComponent(id)}/restore`), {}).then(dataOf),

  // Improvement Proposals
  listProposals: (organizationPublicId, params = {}, { signal } = {}) =>
    apiClient
      .get(organizationResourcePath(organizationPublicId, 'improvement-proposals'), {
        params: cleanParams(params),
        signal,
      })
      .then(listOf),

  getProposal: (organizationPublicId, proposalId, { signal } = {}) =>
    apiClient
      .get(
        organizationResourcePath(organizationPublicId, `improvement-proposals/${encodeURIComponent(proposalId)}`),
        { signal },
      )
      .then(dataOf),

  createProposal: (organizationPublicId, payload = {}, { signal } = {}) =>
    apiClient
      .post(organizationResourcePath(organizationPublicId, 'improvement-proposals'), payload, { signal })
      .then(dataOf),

  transitionProposal: (organizationPublicId, proposalId, payload = {}, { signal } = {}) =>
    apiClient
      .patch(
        organizationResourcePath(organizationPublicId, `improvement-proposals/${encodeURIComponent(proposalId)}`),
        payload,
        { signal },
      )
      .then(dataOf),

  // A proposal whose author is not recorded needs two independent reviews before approval.
  reviewProposal: (organizationPublicId, proposalId, payload) =>
    apiClient.post(organizationResourcePath(organizationPublicId, `improvement-proposals/${encodeURIComponent(proposalId)}/reviews`), payload).then(dataOf),

  // Academic hierarchy (org_admin): units, programs, cohorts and their rosters
  listStructure: (organizationPublicId, kind, params = {}, { signal } = {}) =>
    apiClient.get(organizationResourcePath(organizationPublicId, `education/${kind}`), { params: cleanParams(params), signal }).then(listOf),

  createStructure: (organizationPublicId, kind, payload) =>
    apiClient.post(organizationResourcePath(organizationPublicId, `education/${kind}`), payload).then(dataOf),

  updateStructure: (organizationPublicId, kind, id, payload) =>
    apiClient.patch(organizationResourcePath(organizationPublicId, `education/${kind}/${encodeURIComponent(id)}`), payload).then(dataOf),

  archiveStructure: (organizationPublicId, kind, id) =>
    apiClient.post(organizationResourcePath(organizationPublicId, `education/${kind}/${encodeURIComponent(id)}/archive`), {}).then(dataOf),

  listRoster: (organizationPublicId, cohortId, kind, { signal } = {}) =>
    apiClient.get(organizationResourcePath(organizationPublicId, `education/cohorts/${encodeURIComponent(cohortId)}/${kind}`), { signal }).then(listOf),

  addToRoster: (organizationPublicId, cohortId, kind, payload) =>
    apiClient.post(organizationResourcePath(organizationPublicId, `education/cohorts/${encodeURIComponent(cohortId)}/${kind}`), payload).then(dataOf),

  revokeFromRoster: (organizationPublicId, cohortId, kind, id) =>
    apiClient.post(organizationResourcePath(organizationPublicId, `education/cohorts/${encodeURIComponent(cohortId)}/${kind}/${encodeURIComponent(id)}/revoke`), {}).then(dataOf),

  // You Said-We Did Board
  listYswd: (organizationPublicId, params = {}, { signal } = {}) =>
    apiClient
      .get(organizationResourcePath(organizationPublicId, 'you-said-we-did'), {
        params: cleanParams(params),
        signal,
      })
      .then(listOf),

  createYswd: (organizationPublicId, payload = {}, { signal } = {}) =>
    apiClient
      .post(organizationResourcePath(organizationPublicId, 'you-said-we-did'), payload, { signal })
      .then(dataOf),

  updateYswd: (organizationPublicId, itemId, payload = {}, { signal } = {}) =>
    apiClient
      .patch(
        organizationResourcePath(organizationPublicId, `you-said-we-did/${encodeURIComponent(itemId)}`),
        payload,
        { signal },
      )
      .then(dataOf),
});
