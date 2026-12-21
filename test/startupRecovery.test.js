import test from 'node:test';
import assert from 'node:assert/strict';
import { runStartupRecovery } from '../src/services/startupRecovery.js';

test('startup recovery isolates synchronous failures and continues later tasks', async () => {
  const calls = [];
  const errors = [];
  const client = { logger: { error: (message, details) => errors.push({ message, details }) } };
  await runStartupRecovery(client, [
    { name: 'sync-failure', run: () => { calls.push('first'); throw new Error('sync failed'); } },
    { name: 'success', run: () => { calls.push('second'); } }
  ]);
  assert.deepEqual(calls, ['first', 'second']);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].details.task, 'sync-failure');
});

test('startup recovery catches rejected promises without blocking independent tasks', async () => {
  const calls = [];
  const errors = [];
  const client = { logger: { error: (message, details) => errors.push({ message, details }) } };
  await runStartupRecovery(client, [
    { name: 'async-failure', run: async () => { calls.push('first'); throw new Error('async failed'); } },
    { name: 'success', run: () => { calls.push('second'); } }
  ]);
  assert.deepEqual(calls, ['first', 'second']);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].details.task, 'async-failure');
});
