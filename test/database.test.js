import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';

test('database creates isolated guild settings and audit tables', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-test-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name);
  assert.ok(tables.includes('guild_settings'));
  assert.ok(tables.includes('audit_events'));
  db.close();
  rmSync(directory, { recursive: true, force: true });
});
