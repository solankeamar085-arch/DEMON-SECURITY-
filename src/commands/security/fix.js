import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionsBitField } from 'discord.js';

async function findStaleLogRows(guild, db) {
  await guild.channels.fetch().catch(() => null);
  const rows = db.prepare('SELECT log_type,channel_id FROM log_channels WHERE guild_id=? ORDER BY log_type').all(guild.id);
  return rows.filter(row => !guild.channels.cache.has(row.channel_id));
}

export async function handleFixInteraction(interaction, client) {
  if (!interaction.isButton() || !interaction.customId.startsWith('demon:fix:')) return false;
  const [, , action, guildId, ownerId] = interaction.customId.split(':');
  if (!interaction.inGuild() || interaction.guildId !== guildId || interaction.user.id !== ownerId || interaction.guild.ownerId !== interaction.user.id) {
    await interaction.reply({ content: 'Only the server owner who opened this Fix Center can run this repair.', ephemeral: true });
    return true;
  }
  if (action !== 'stale-logs') return false;
  await interaction.deferUpdate();
  const stale = await findStaleLogRows(interaction.guild, client.database);
  if (!stale.length) {
    await interaction.editReply({ content: 'No stale log-channel references remain. No changes were made.', embeds: [], components: [] });
    return true;
  }
  const remove = client.database.transaction(rows => {
    const statement = client.database.prepare('DELETE FROM log_channels WHERE guild_id=? AND log_type=? AND channel_id=?');
    let count = 0;
    for (const row of rows) count += statement.run(guildId, row.log_type, row.channel_id).changes;
    return count;
  });
  const removed = remove(stale);
  client.database.prepare("INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,'maintenance.stale_log_config_cleanup',?)")
    .run(guildId, ownerId, JSON.stringify({ removed, types: stale.map(row => row.log_type) }));
  await interaction.editReply({
    content: '**Safe repair complete.** Removed ' + removed + ' stale log destination reference(s) from DEMON configuration. No Discord channels, roles, messages or permission overwrites were changed.',
    embeds: [], components: []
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
    const stale = await findStaleLogRows(i.guild, client.database);
    const embed = new EmbedBuilder().setColor(stale.length ? 0xd97706 : 0x16a34a)
      .setTitle('DEMON • Safe Fix Center')
      .setDescription('This repair center only removes stale DEMON database references after your confirmation. It never changes Discord roles, channels, messages or permission overwrites.')
      .addFields(
        { name: 'Stale log references', value: String(stale.length), inline: true },
        { name: 'Available repair', value: stale.length ? stale.map(row => row.log_type + ' → missing channel (' + row.channel_id + ')').join('\n').slice(0, 1000) : 'No stale log references found.' }
      )
      .setFooter({ text: 'Run /scan for a full configuration audit before making manual changes.' });
    const components = stale.length ? [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('demon:fix:stale-logs:' + i.guildId + ':' + i.user.id)
        .setLabel('Confirm safe cleanup').setStyle(ButtonStyle.Danger)
    )] : [];
    return i.reply({ embeds: [embed], components, ephemeral: true });
  }
};
