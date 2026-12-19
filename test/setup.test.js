import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createLogChannelService, LOG_TYPES } from '../src/services/logChannels.js';

test('Auto Setup log categories have persistent per-guild destinations', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-setup-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const logs = createLogChannelService(db);
  for (const [index, type] of LOG_TYPES.entries()) {
    logs.set('20000000000000001', type, String(40000000000000001 + index), '30000000000000001');
  }
  assert.equal(logs.list('20000000000000001').length, LOG_TYPES.length);
  assert.equal(logs.list('50000000000000001').length, 0);
  db.close();
  rmSync(directory, { recursive: true, force: true });
});
