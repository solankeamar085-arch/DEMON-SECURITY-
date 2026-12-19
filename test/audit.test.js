import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { listAuditEvents, recordAuditEvent } from '../src/services/audit.js';

test('audit events are recorded and returned newest-first within a guild', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-audit-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  const guildId = '20000000000000001';
  recordAuditEvent(db, { guildId, actorId: '30000000000000001', eventType: 'moderation.warn', details: { reason: 'test' } });
  assert.equal(listAuditEvents(db, guildId)[0].details.reason, 'test');
  assert.equal(listAuditEvents(db, '40000000000000001').length, 0);
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

test('audit writer rejects malformed IDs and event names', () => {
  const directory = mkdtempSync(join(tmpdir(), 'demon-audit-invalid-'));
  const db = createDatabase(join(directory, 'test.sqlite'));
  assert.throws(() => recordAuditEvent(db, { guildId: 'bad', eventType: 'security.scan' }), /guild ID/);
  assert.throws(() => recordAuditEvent(db, { guildId: '20000000000000001', eventType: 'bad event' }), /event type/);
  db.close();
  rmSync(directory, { recursive: true, force: true });
});
