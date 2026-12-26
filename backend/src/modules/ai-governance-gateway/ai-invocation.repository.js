/**
 * Persistence adapter for AI invocation telemetry logs (`ai_invocation_logs`).
 */
export function createAiInvocationRepository({ dbGateway } = {}) {
  if (typeof dbGateway?.withTransaction !== 'function') {
    throw new Error('createAiInvocationRepository requires a transaction-capable DbGateway');
  }

  return Object.freeze({
    insertLog({
      requestId,
      useCaseId,
      actorUserId = null,
      providerName,
      modelName,
      status,
      latencyMs,
      promptTokens = null,
      completionTokens = null,
    }) {
      return dbGateway.withTransaction((tx) => tx.execute(
        `INSERT INTO ai_invocation_logs (request_id, use_case_id, user_id, organization_id, provider_name, model_name, status, latency_ms, prompt_tokens, completion_tokens) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
        [requestId, useCaseId, actorUserId, providerName, modelName, status, latencyMs, promptTokens, completionTokens],
      ));
    },
  });
}
