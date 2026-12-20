import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionsBitField } from 'discord.js';

async function fetchGuildResources(guild) {
  if (!guild?.channels?.fetch || !guild?.roles?.fetch) {
    throw new Error('Guild channel and role caches are unavailable; repair preview was not created.');
  }
  await Promise.all([guild.channels.fetch(), guild.roles.fetch()]);
}

export async function scanStaleConfig(guild, db) {
  await fetchGuildResources(guild);
  const guildId = guild.id;
  const channels = guild.channels.cache;
  const roles = guild.roles.cache;

  const logRows = db.prepare('SELECT log_type,channel_id FROM log_channels WHERE guild_id=? ORDER BY log_type').all(guildId);
  const securityChannelRows = db.prepare('SELECT id,channel_id,module_key FROM security_channel_whitelist WHERE guild_id=? ORDER BY id').all(guildId);
  const securityRoleRows = db.prepare("SELECT id,subject_id,module_key FROM whitelist_entries WHERE guild_id=? AND subject_type='role' ORDER BY id").all(guildId);
  const autoModRows = db.prepare("SELECT subject_type,subject_id FROM automod_exemptions WHERE guild_id=? AND subject_type IN ('role','channel') ORDER BY subject_type,subject_id").all(guildId);

  return {
    logs: logRows.filter(row => !channels.has(row.channel_id)),
    securityChannels: securityChannelRows.filter(row => !channels.has(row.channel_id)),
    securityRoles: securityRoleRows.filter(row => !roles.has(row.subject_id)),
    autoMod: autoModRows.filter(row => row.subject_type === 'channel' ? !channels.has(row.subject_id) : !roles.has(row.subject_id))
  };
}

export function staleConfigCounts(stale) {
  return {
    logs: stale.logs.length,
    securityChannels: stale.securityChannels.length,
    securityRoles: stale.securityRoles.length,
    autoMod: stale.autoMod.length
  };
}

export function cleanupStaleConfig(db, guildId, actorId, stale) {
  const counts = staleConfigCounts(stale);
  const transaction = db.transaction(() => {
    const deleteLog = db.prepare('DELETE FROM log_channels WHERE guild_id=? AND log_type=? AND channel_id=?');
    const deleteSecurityChannel = db.prepare('DELETE FROM security_channel_whitelist WHERE guild_id=? AND id=? AND channel_id=? AND module_key=?');
    const deleteSecurityRole = db.prepare("DELETE FROM whitelist_entries WHERE guild_id=? AND id=? AND subject_type='role' AND subject_id=? AND module_key=?");
    const deleteAutoMod = db.prepare('DELETE FROM automod_exemptions WHERE guild_id=? AND subject_type=? AND subject_id=?');

    let removed = 0;
    for (const row of stale.logs) removed += deleteLog.run(guildId, row.log_type, row.channel_id).changes;
    for (const row of stale.securityChannels) removed += deleteSecurityChannel.run(guildId, row.id, row.channel_id, row.module_key).changes;
    for (const row of stale.securityRoles) removed += deleteSecurityRole.run(guildId, row.id, row.subject_id, row.module_key).changes;
    for (const row of stale.autoMod) removed += deleteAutoMod.run(guildId, row.subject_type, row.subject_id).changes;

    if (removed) {
      db.prepare("INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,'maintenance.stale_config_cleanup',?)")
        .run(guildId, actorId, JSON.stringify({ removed, counts }));
    }
    return removed;
  });
  return transaction();
}

function staleDescription(counts) {
  return [
    'Missing log destinations: **' + counts.logs + '**',
    'Missing security-whitelist channels: **' + counts.securityChannels + '**',
    'Missing security-whitelist roles: **' + counts.securityRoles + '**',
    'Missing AutoMod-exemption roles/channels: **' + counts.autoMod + '**'
  ].join('\n');
}

export async function handleFixInteraction(interaction, client) {
  if (!interaction.isButton() || !interaction.customId.startsWith('demon:fix:')) return false;
  const [, , action, guildId, ownerId] = interaction.customId.split(':');
  if (!interaction.inGuild() || interaction.guildId !== guildId || interaction.user.id !== ownerId || interaction.guild.ownerId !== interaction.user.id) {
    await interaction.reply({ content: 'Only the server owner who opened this Fix Center can run this repair.', ephemeral: true });
    return true;
  }
  if (!['stale-config', 'stale-logs'].includes(action)) return false;

  await interaction.deferUpdate();
  const stale = await scanStaleConfig(interaction.guild, client.database);
  const removed = cleanupStaleConfig(client.database, guildId, ownerId, action === 'stale-logs'
    ? { logs: stale.logs, securityChannels: [], securityRoles: [], autoMod: [] }
    : stale);
  if (!removed) {
    await interaction.editReply({ content: 'No stale configuration references remain. No changes were made.', embeds: [], components: [] });
    return true;
  }
  await interaction.editReply({
    content: '**Safe repair complete.** Removed ' + removed + ' stale DEMON configuration reference(s). Missing channel and role references were cleaned; user whitelist entries were preserved. No Discord channels, roles, messages or permission overwrites were changed.',
    embeds: [],
    components: []
  });
  return true;
}

export default {
  category: 'maintenance',
  data: new SlashCommandBuilder().setName('fix').setDescription('Open the safe configuration repair center.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild),
  async execute(i, client) {
    if (!i.inGuild()) return i.reply({ content: 'Use this command in a server.', ephemeral: true });
    if (i.user.id !== i.guild.ownerId) return i.reply({ content: 'Only the server owner can run configuration repairs.', ephemeral: true });
    const stale = await scanStaleConfig(i.guild, client.database);
    const counts = staleConfigCounts(stale);
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    const embed = new EmbedBuilder().setColor(total ? 0xd97706 : 0x16a34a)
      .setTitle('DEMON • Safe Fix Center')
      .setDescription('Preview only: DEMON found the following saved references that point to deleted Discord resources. Nothing is changed until you confirm. User whitelist entries are intentionally excluded because their validity cannot be reliably checked from the guild role/channel cache.')
      .addFields(
        { name: 'Stale references', value: String(total), inline: true },
        { name: 'Repair preview', value: staleDescription(counts) }
      )
      .setFooter({ text: 'Only the server owner can confirm. Run /scan for the full configuration audit.' });
    const components = total ? [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('demon:fix:stale-config:' + i.guildId + ':' + i.user.id)
        .setLabel('Confirm safe cleanup').setStyle(ButtonStyle.Danger)
    )] : [];
    return i.reply({ embeds: [embed], components, ephemeral: true });
  }
};
