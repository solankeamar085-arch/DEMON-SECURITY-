import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import { createRoleService } from '../src/services/roles.js';
import { listAuditEvents } from '../src/services/audit.js';

const ids = {
  guild: '20000000000000001',
  actor: '30000000000000001',
  user: '40000000000000001',
  role: '50000000000000001'
};

test('staff grants and revocations roll back when their audit event fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'demon-staff-audit-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  try {
    const service = createRoleService(db);
    db.exec("CREATE TRIGGER reject_role_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");
    assert.throws(() => service.grantStaff({
      guildId: ids.guild, subjectId: ids.user, grantType: 'user', level: 'high', actorId: ids.actor
    }), /audit unavailable/);
    assert.equal(service.listStaff(ids.guild).length, 0);

    db.exec('DROP TRIGGER reject_role_audit');
    service.grantStaff({ guildId: ids.guild, subjectId: ids.user, grantType: 'user', level: 'high', actorId: ids.actor });
    db.exec("CREATE TRIGGER reject_role_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");
    assert.throws(() => service.revokeStaff(ids.guild, ids.user, 'user', ids.actor), /audit unavailable/);
    assert.equal(service.listStaff(ids.guild).length, 1);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('protected role changes roll back when their audit event fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'demon-protected-role-audit-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  try {
    const service = createRoleService(db);
    db.exec("CREATE TRIGGER reject_role_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");
    assert.throws(() => service.protectRole(ids.guild, ids.role, 'critical role', ids.actor), /audit unavailable/);
    assert.equal(service.isRoleProtected(ids.guild, ids.role), false);

    db.exec('DROP TRIGGER reject_role_audit');
    service.protectRole(ids.guild, ids.role, 'critical role', ids.actor);
    db.exec("CREATE TRIGGER reject_role_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");
    assert.throws(() => service.unprotectRole(ids.guild, ids.role, ids.actor), /audit unavailable/);
    assert.equal(service.isRoleProtected(ids.guild, ids.role), true);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('staff and protected-role changes write scoped audit records and validate IDs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'demon-role-audit-records-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  try {
    const service = createRoleService(db);
    assert.throws(() => service.grantStaff({
      guildId: ids.guild, subjectId: 'bad', grantType: 'user', level: 'support', actorId: ids.actor
    }), /valid Discord user ID/);
    service.grantStaff({ guildId: ids.guild, subjectId: ids.user, grantType: 'user', level: 'support', actorId: ids.actor });
    service.revokeStaff(ids.guild, ids.user, 'user', ids.actor);
    service.protectRole(ids.guild, ids.role, 'critical role', ids.actor);
    service.unprotectRole(ids.guild, ids.role, ids.actor);
    assert.deepEqual(listAuditEvents(db, ids.guild, 10).map(event => event.event_type), [
      'role.unprotected', 'role.protected', 'staff.grant_revoked', 'staff.grant_changed'
    ]);
    assert.equal(listAuditEvents(db, '60000000000000001', 10).length, 0);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
