import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChannelType } from 'discord.js';
import { createDatabase } from '../src/database/index.js';
import { createRulesVerificationService } from '../src/services/rulesVerification.js';
import { handleVerificationSetupPanel } from '../src/services/verificationSetupPanel.js';

test('verification is disabled when an edited panel cannot be republished', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'demon-verification-publish-'));
  const db = createDatabase(join(dir, 'test.sqlite'));
  try {
    const guildId = '20000000000000001';
    const userId = '30000000000000001';
    const channelId = '40000000000000001';
    const roleId = '50000000000000001';
    const service = createRulesVerificationService(db);
    service.saveVerification({
      guildId, channelId, verifiedRoleId: roleId,
      message: 'Original message', actorId: userId
    });
    service.setVerificationEnabled(guildId, true, userId);

    const channel = {
      id: channelId,
      guild: { id: guildId },
      type: ChannelType.GuildText,
      permissionsFor: () => ({ has: () => true }),
      send: async () => { throw new Error('simulated Discord send failure'); }
    };
    const bot = { permissions: { has: () => true } };
    const replies = [];
    const interaction = {
      inGuild: () => true,
      memberPermissions: { has: () => true },
      customId: 'demon:verifysetup:message-modal:none:none',
      guildId,
      user: { id: userId },
      guild: {
        id: guildId,
        name: 'Test Server',
        channels: { fetch: async () => channel },
        members: { fetchMe: async () => bot }
      },
      isChannelSelectMenu: () => false,
      isRoleSelectMenu: () => false,
      isModalSubmit: () => true,
      isButton: () => false,
      fields: { getTextInputValue: () => 'Updated message' },
      reply: async payload => replies.push(payload),
      update: async payload => replies.push(payload)
    };

    await handleVerificationSetupPanel(interaction, {
      database: db,
      logger: { warn: () => {} }
    });

    assert.equal(service.getVerification(guildId).enabled, 0);
    assert.ok(replies.some(payload => String(payload.content).includes('disabled until publishing succeeds')));
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
