import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/database/index.js';
import warnCommand from '../src/commands/moderation/warn.js';

test('warn command does not claim success when its case and audit record cannot be saved', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'demon-warn-command-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  try {
    const guildId = '20000000000000001';
    const actorId = '50000000000000001';
    const targetId = '30000000000000001';
    const replies = [];
    const guild = {
      id: guildId,
      ownerId: actorId,
      members: {
        fetch: async () => ({
          id: targetId,
          guild: null,
          roles: { highest: { comparePositionTo: () => -1 } }
        })
      }
    };
    const target = await guild.members.fetch(targetId);
    target.guild = guild;
    const interaction = {
      client: { database: db },
      inGuild: () => true,
      guildId,
      guild,
      member: { id: actorId, guild, permissions: { has: () => false } },
      user: { id: actorId },
      options: {
        getUser: () => ({ id: targetId }),
        getString: () => 'Test warning'
      },
      reply: async payload => { replies.push(payload); return payload; }
    };
    const logger = { error: () => {}, warn: () => {} };
    db.exec("CREATE TRIGGER reject_warning_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'private database error'); END");

    await warnCommand.execute(interaction, { database: db, logger });

    assert.match(replies[0].content, /could not save the warning case/i);
    assert.doesNotMatch(replies[0].content, /private database error|SQL/i);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM moderation_cases WHERE guild_id=?").get(guildId).count, 0);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
