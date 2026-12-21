import { Client, Collection, GatewayIntentBits, Events, PermissionsBitField, Partials } from 'discord.js';
import { config } from './config.js';
import { createDatabase } from './database/index.js';
import { loadCommands } from './commands/loader.js';
import { handlePrefixMessage } from './commands/prefixRouter.js';
import { logger } from './utils/logger.js';
import { registerSecurityListeners } from './services/securityListeners.js';
import { registerAutoModListeners } from './services/automodListener.js';
import { handleRolePanelButton } from './services/rolePanels.js';
import { registerAutoRoleListener } from './services/autoRoles.js';
import { registerBasicLogListeners } from './services/logChannels.js';
import { registerReactionRoleListeners } from './services/reactionRoles.js';
import { registerMemberMessageListeners } from './services/memberMessages.js';
import { handleTicketInteraction, handleTicketMemberDeparture, reportPendingTicketTransitions } from './services/tickets.js';
import { handleTicketSetupPanel, recoverTicketPanelPublishes } from './services/ticketSetupPanel.js';
import { handleRulesVerificationButton, handleVerificationMemberJoin } from './services/rulesVerification.js';
import { handlePollButton, resumePolls } from './services/community.js';
import { handleGiveawayButton, resumeGiveaways } from './services/giveaways.js';
import { registerStarboardListeners } from './services/starboard.js';
import { registerInviteTracking, initializeInviteTracking } from './services/inviteTracking.js';
import { resumeTemporaryRoles, scheduleTemporaryRoleExpiry } from './services/temporaryRoles.js';
import { createEmbedService, getEmbedSelectResponse } from './services/embeds.js';
import { handleSetupInteraction } from './commands/setup/setup.js';
import { handleMemberMessagePanel } from './services/memberMessagePanel.js';
import { handleEmbedSetupPanel } from './services/embedSetupPanel.js';
import { handleSecuritySetupPanel } from './services/securitySetupPanel.js';
import { handleAutoModSetupPanel } from './services/autoModSetupPanel.js';
import { handleModerationSetupPanel } from './services/moderationSetupPanel.js';
import { handleVerificationSetupPanel } from './services/verificationSetupPanel.js';
import { handleLogsSetupPanel } from './services/logSetupPanel.js';
import { handleBackupSetupPanel } from './services/backupSetupPanel.js';
import { handleCommunitySetupPanel } from './services/communitySetupPanel.js';
import { handleRolesSetupPanel } from './services/rolesSetupPanel.js';
import { handleAutoRoleSetupPanel } from './services/autoRoleSetupPanel.js';
import { handleRolePanelSetupPanel } from './services/rolePanelSetupPanel.js';
import { handleReactionRoleSetupPanel } from './services/reactionRoleSetupPanel.js';
import { handleTemporaryRoleSetupPanel } from './services/temporaryRoleSetupPanel.js';
import { handleStaffSetupPanel } from './services/staffSetupPanel.js';
import { handleProtectedRoleSetupPanel } from './services/protectedRoleSetupPanel.js';
import { handleFixInteraction } from './commands/security/fix.js';
import { runStartupRecovery } from './services/startupRecovery.js';

const db = createDatabase(config.databasePath);
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.GuildVoiceStates
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.User]
});
client.commands = new Collection();
client.database = db;
client.logger = logger;

await loadCommands(client, new URL('./commands/', import.meta.url).pathname);
registerSecurityListeners(client);
registerAutoModListeners(client);
registerAutoRoleListener(client);
registerBasicLogListeners(client);
registerReactionRoleListeners(client);
registerMemberMessageListeners(client);
registerStarboardListeners(client);
registerInviteTracking(client);

client.on(Events.GuildMemberRemove, async member => {
  try { await handleTicketMemberDeparture(member, client); }
  catch (error) { logger.error('Ticket member departure cleanup failed', { guildId: member.guild.id, userId: member.id, error: error.message }); }
});

client.on(Events.GuildMemberAdd, async member => {
  try { await handleVerificationMemberJoin(member, client); }
  catch (error) { logger.error('Verification member join handler failed', { guildId: member.guild.id, userId: member.id, error: error.message }); }
});

client.once(Events.ClientReady, readyClient => {
  void runStartupRecovery(client, [
    { name: 'temporary role recovery', run: () => resumeTemporaryRoles(client) },
    { name: 'giveaway recovery', run: () => resumeGiveaways(client) },
    { name: 'poll recovery', run: () => resumePolls(client) },
    { name: 'ticket panel recovery', run: () => recoverTicketPanelPublishes(client) },
    { name: 'pending ticket transition report', run: () => reportPendingTicketTransitions(client) },
    { name: 'invite tracking initialization', run: () => initializeInviteTracking(client) }
  ]);
  logger.info('DEMON ready', {
    tag: readyClient.user.tag,
    guilds: readyClient.guilds.cache.size,
    commands: readyClient.commands.size
  });
});

client.on(Events.InteractionCreate, async interaction => {
  if (interaction.isButton() && interaction.customId.startsWith('demon:fix:')) {
    try { await handleFixInteraction(interaction, client); }
    catch (error) {
      logger.error('Safe fix interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'The safe repair could not be completed. No further action was taken.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isRoleSelectMenu() || interaction.isStringSelectMenu()) && interaction.customId.startsWith('demon:protectedrolesetup:')) {
    try { await handleProtectedRoleSetupPanel(interaction, client); }
    catch (error) {
      logger.error('ProtectedRole setup panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'ProtectedRole setup action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isRoleSelectMenu() || interaction.isUserSelectMenu() || interaction.isStringSelectMenu()) && interaction.customId.startsWith('demon:staffsetup:')) {
    try { await handleStaffSetupPanel(interaction, client); }
    catch (error) {
      logger.error('Staff setup panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Staff setup action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isStringSelectMenu()) && interaction.customId.startsWith('demon:temprolesetup:')) {
    try { await handleTemporaryRoleSetupPanel(interaction, client); }
    catch (error) {
      logger.error('TemporaryRole setup panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'TemporaryRole setup action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isStringSelectMenu()) && interaction.customId.startsWith('demon:reactionrolesetup:')) {
    try { await handleReactionRoleSetupPanel(interaction, client); }
    catch (error) {
      logger.error('ReactionRole setup panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'ReactionRole setup action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isStringSelectMenu() || interaction.isRoleSelectMenu() || interaction.isChannelSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith('demon:rolepanelsetup:')) {
    try { await handleRolePanelSetupPanel(interaction, client); }
    catch (error) {
      logger.error('Role Panel setup interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Role Panel setup action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isRoleSelectMenu()) && interaction.customId.startsWith('demon:autorolesetup:')) {
    try { await handleAutoRoleSetupPanel(interaction, client); }
    catch (error) {
      logger.error('AutoRole setup panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'AutoRole setup action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isRoleSelectMenu() || interaction.isStringSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith('demon:rolespanel:')) {
    try { await handleRolesSetupPanel(interaction, client); }
    catch (error) {
      logger.error('Roles setup panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Roles setup action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isChannelSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith('demon:communitysetup:')) {
    try { await handleCommunitySetupPanel(interaction, client); }
    catch (error) {
      logger.error('Community setup panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Community setup action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isStringSelectMenu()) && interaction.customId.startsWith('demon:backuppanel:')) {
    try { await handleBackupSetupPanel(interaction, client); }
    catch (error) {
      logger.error('Backup panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Backup panel action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isStringSelectMenu() || interaction.isChannelSelectMenu()) && interaction.customId.startsWith('demon:logspanel:')) {
    try { await handleLogsSetupPanel(interaction, client); }
    catch (error) {
      logger.error('Logs setup panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Logs setup action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isChannelSelectMenu() || interaction.isRoleSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith('demon:verifysetup:')) {
    try { await handleVerificationSetupPanel(interaction, client); }
    catch (error) {
      logger.error('Verification setup panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Verification setup action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isStringSelectMenu() || interaction.isUserSelectMenu() || interaction.isRoleSelectMenu() || interaction.isChannelSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith('demon:automodpanel:')) {
    try { await handleAutoModSetupPanel(interaction, client); }
    catch (error) {
      logger.error('AutoMod panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'AutoMod panel action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isModalSubmit()) && interaction.customId.startsWith('demon:moderationpanel:')) {
    try { await handleModerationSetupPanel(interaction, client); }
    catch (error) {
      logger.error('Moderation panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Moderation panel action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isUserSelectMenu() || interaction.isRoleSelectMenu() || interaction.isStringSelectMenu() || interaction.isChannelSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith('demon:securitypanel:')) {
    try { await handleSecuritySetupPanel(interaction, client); }
    catch (error) {
      logger.error('Security protection panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Security panel action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isStringSelectMenu() || interaction.isChannelSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith('demon:embedpanel:')) {
    try { await handleEmbedSetupPanel(interaction, client); }
    catch (error) {
      logger.error('Embed builder panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Embed builder action failed. Please check the selected template and try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isChannelSelectMenu() || interaction.isRoleSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith('demon:ticketpanel:')) {
    try { await handleTicketSetupPanel(interaction, client); }
    catch (error) {
      logger.error('Ticket setup panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Ticket setup action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isChannelSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith('demon:memberpanel:')) {
    try { await handleMemberMessagePanel(interaction, client); }
    catch (error) {
      logger.error('Member message panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'This panel action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if ((interaction.isButton() || interaction.isStringSelectMenu() || interaction.isRoleSelectMenu() || interaction.isChannelSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith('demon:setup:')) {
    try { await handleSetupInteraction(interaction, client); }
    catch (error) {
      logger.error('Setup panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Setup action failed. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if (interaction.isStringSelectMenu() && interaction.customId.startsWith('demon:embed:select:')) {
    try {
      const [, , , guildId, rawTemplateId] = interaction.customId.split(':');
      if (!interaction.guildId || interaction.guildId !== guildId) {
        await interaction.reply({ content: 'This dropdown belongs to another server.', ephemeral: true });
        return;
      }
      const templateId = Number(rawTemplateId);
      const template = createEmbedService(db).get(templateId, guildId);
      const response = template ? getEmbedSelectResponse(template, interaction.values[0]) : null;
      await interaction.reply({ content: response || 'This dropdown option is no longer available.', allowedMentions: { parse: [] }, ephemeral: true });
    } catch (error) {
      logger.error('Embed dropdown interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Could not process this embed selection.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if (interaction.isButton() && interaction.customId.startsWith('demon:giveaway:')) {
    try { await handleGiveawayButton(interaction, client); }
    catch (error) { logger.error('Giveaway interaction failed', { guildId: interaction.guildId, error: error.message }); const p={content:'Could not process your giveaway entry. Please try again.',ephemeral:true}; if(interaction.deferred||interaction.replied) await interaction.followUp(p).catch(()=>{}); else await interaction.reply(p).catch(()=>{}); }
    return;
  }
  if (interaction.isButton() && interaction.customId.startsWith('demon:poll:')) {
    try { await handlePollButton(interaction, client); }
    catch (error) {
      logger.error('Poll interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Could not record your vote. Please try again.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if (interaction.isButton() && (interaction.customId.startsWith('demon:rules:') || interaction.customId.startsWith('demon:verify:'))) {
    try { await handleRulesVerificationButton(interaction, client); }
    catch (error) {
      logger.error('Rules/verification interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'This action could not be completed. Please contact a server administrator.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if (interaction.isButton() && interaction.customId.startsWith('demon:ticket:')) {
    try { await handleTicketInteraction(interaction, client); }
    catch (error) {
      logger.error('Ticket interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Ticket action failed. Please try again later.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if (interaction.isButton() && interaction.customId.startsWith('demon:rp:')) {
    try { await handleRolePanelButton(interaction, db); }
    catch (error) {
      logger.error('Role panel interaction failed', { guildId: interaction.guildId, error: error.message });
      const payload = { content: 'Could not update this role. Please try again later.', ephemeral: true };
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
    return;
  }
  if (!interaction.isChatInputCommand()) return;
  const command = client.commands.get(interaction.commandName);
  if (!command) {
    await interaction.reply({ content: 'This command is not available right now.', ephemeral: true }).catch(() => {});
    return;
  }
  try {
    await command.execute(interaction, client);
  } catch (error) {
    logger.error('Command execution failed', {
      command: interaction.commandName,
      guildId: interaction.guildId,
      error: error.message
    });
    const payload = { content: 'An unexpected error occurred. Please try again later.', ephemeral: true };
    if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
    else await interaction.reply(payload).catch(() => {});
  }
});

client.on(Events.MessageCreate, async message => {
  if (!message.guild || message.author.bot) return;
  const row = db.prepare('SELECT prefix FROM guild_settings WHERE guild_id = ?').get(message.guild.id);
  const prefix = row?.prefix || config.prefix;
  if (!message.content.startsWith(prefix)) return;
  try {
    await handlePrefixMessage(message, client, prefix);
  } catch (error) {
    logger.error('Prefix command failed', { guildId: message.guild.id, error: error.message });
    await message.reply('An unexpected error occurred. Please try again later.').catch(() => {});
  }
});

client.on(Events.Error, error => logger.error('Discord client error', { error: error.message }));
process.on('unhandledRejection', error => logger.error('Unhandled promise rejection', { error: String(error) }));
process.on('uncaughtException', error => {
  logger.error('Uncaught exception', { error: error.message });
  process.exitCode = 1;
});

try {
  await client.login(config.token);
} catch (error) {
  logger.error('Discord login failed', { error: error.message });
  db.close();
  process.exit(1);
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    logger.info('Shutting down DEMON', { signal });
    client.destroy();
    db.close();
    process.exit(0);
  });
}
