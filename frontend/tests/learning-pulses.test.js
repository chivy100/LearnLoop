import test from 'node:test';
import assert from 'node:assert/strict';
import { createLearningPulseApi } from '../src/api/learning-pulse-api-core.js';

test('Learning Pulse API maps personal/org routes and preserves optional DTO values', async () => {
  const calls = [];
  const client = {
    async get(path, config) { calls.push({ method: 'get', path, config }); return { data: { data: { items: [] } } }; },
    async post(path, body) { calls.push({ method: 'post', path, body }); return { data: { data: { id: 'test-id', ...body } } }; },
  };
  const api = createLearningPulseApi(client);
  const personal = await api.create({
    confidenceLevel: null, progressNote: null, difficultTopic: null, needsHelp: false,
  });
  assert.equal(personal.needsHelp, false);
  assert.equal(personal.confidenceLevel, null);
  await api.list();
  const org = await api.create({ confidenceLevel: 5, needsHelp: null }, 'mock/org-01');
  assert.equal(org.confidenceLevel, 5);
  assert.equal(org.needsHelp, null);
  assert.deepEqual(calls.map(({ method, path }) => [method, path]), [
    ['post', '/growth/pulses'],
    ['get', '/growth/pulses'],
    ['post', '/orgs/mock%2Forg-01/pulses'],
  ]);
});
