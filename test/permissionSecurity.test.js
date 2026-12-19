import test from 'node:test';
import assert from 'node:assert/strict';
import { PermissionsBitField } from 'discord.js';
import { scanRolePermissions } from '../src/services/permissionSecurity.js';

test('permission scanner ranks Administrator as critical and includes @everyone', () => {
  const roles = new Map([
    ['10000000000000001', {
      id: '10000000000000001', name: '@everyone', position: 0, managed: false,
      permissions: new PermissionsBitField([PermissionsBitField.Flags.ManageChannels])
    }],
    ['20000000000000001', {
      id: '20000000000000001', name: 'Admin Team', position: 10, managed: false,
      permissions: new PermissionsBitField([PermissionsBitField.Flags.Administrator])
    }],
    ['30000000000000001', {
      id: '30000000000000001', name: 'Bot Managed', position: 5, managed: true,
      permissions: new PermissionsBitField([PermissionsBitField.Flags.Administrator])
    }]
  ]);
  const report = scanRolePermissions(roles);
  assert.equal(report.scanned, 3);
  assert.equal(report.flagged, 2);
  assert.equal(report.critical, 1);
  assert.equal(report.high, 1);
  assert.equal(report.results[0].roleName, 'Admin Team');
  assert.deepEqual(report.results[0].permissions, ['Administrator']);
  assert.equal(report.results.some(row => row.roleName === '@everyone'), true);
  assert.equal(report.results.some(row => row.roleName === 'Bot Managed'), false);
});
