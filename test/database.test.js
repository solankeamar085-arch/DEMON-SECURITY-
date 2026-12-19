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
  assert.ok(tables.includes('guild_module_settings'));
  assert.ok(tables.includes('staff_grants'));
  assert.ok(tables.includes('whitelist_entries'));
  assert.ok(tables.includes('moderation_cases'));
  assert.ok(tables.includes('security_incidents'));
  assert.ok(tables.includes('role_panels'));
  assert.ok(tables.includes('role_panel_roles'));
  assert.ok(tables.includes('auto_roles'));
  assert.ok(tables.includes('log_channels'));
  assert.ok(tables.includes('reaction_roles'));
  assert.ok(tables.includes('member_messages'));
  db.close();
  rmSync(directory, { recursive: true, force: true });
});
