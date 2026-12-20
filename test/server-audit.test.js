import test from 'node:test';
import assert from 'node:assert/strict';
import { runServerAudit } from '../src/services/serverAudit.js';

function makeDb() {
  return {
    prepare(sql) {
      const placeholders = (sql.match(/\?/g) || []).length;
      return {
        all(...args) {
          assert.equal(args.length, placeholders, 'SQL bind count mismatch: ' + sql);
          return [];
        },
        get(...args) {
          assert.equal(args.length, placeholders, 'SQL bind count mismatch: ' + sql);
          if (sql.includes('COUNT(*)')) return { count: 0 };
          return null;
        }
      };
    }
  };
}

test('server audit checks missing setup references without changing configuration', async () => {
  const guild = {
    id: '12345678901234567',
    channels: { cache: new Map(), fetch: async () => new Map() },
    roles: { cache: new Map(), fetch: async () => new Map() },
    members: { me: { id: '23456789012345678' }, fetchMe: async () => ({ id: '23456789012345678' }) }
  };
  const audit = await runServerAudit(guild, { database: makeDb() });
  assert.ok(audit.summary.total > 0);
  assert.equal(audit.summary.enabledModules, 0);
  assert.equal(audit.summary.openIncidents, 0);
  assert.ok(audit.checks.some(item => item.area === 'Logs' && item.severity === 'medium'));
  assert.ok(audit.checks.some(item => item.area === 'Tickets' && item.severity === 'medium'));
});

test('server audit requires a guild and database-backed client', async () => {
  await assert.rejects(() => runServerAudit(null, { database: makeDb() }), /guild and database-backed client/);
});
