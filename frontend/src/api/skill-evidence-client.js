function dataOf(response) {
  return response.data.data;
}

export function submitSkillEvidence(client, userSkillId, payload) {
  return client.post(`/growth/skills/${encodeURIComponent(userSkillId)}/evidences`, payload).then(dataOf);
}
