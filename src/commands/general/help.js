import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';

function describeOptions(options = [], depth = 0, parentName = '') {
  return options.map(option => {
    const indent = '  '.repeat(depth);
    if (option.type === 1 || option.type === 2) {
      const nested = describeOptions(option.options || [], depth + 1);
      return `${indent}• ` + '`/' + option.name + '`' + (option.description ? ' — ' + option.description : '') + (nested ? '\n' + nested : '');
    }
    const required = option.required ? ' (required)' : '';
    return `${indent}• ${option.name}${required} — ${option.description || 'Option'}`;
  }).join('\n');
}

export default {
  category: 'general',
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Open the DEMON command help center.')
    .addStringOption(o => o.setName('category').setDescription('Show commands from one category').setMaxLength(32)),
  async execute(interaction, client) {
    const grouped = new Map();
    for (const command of client.commands.values()) {
      const category = String(command.category || 'other').toLowerCase();
      const list = grouped.get(category) || [];
      list.push(command);
      grouped.set(category, list);
    }
    for (const list of grouped.values()) list.sort((a, b) => a.data.name.localeCompare(b.data.name));

    const requested = interaction.options.getString('category')?.toLowerCase();
    if (requested && !grouped.has(requested)) {
      return interaction.reply({ content: 'Unknown category. Available: ' + [...grouped.keys()].sort().join(', '), ephemeral: true });
    }

    const embed = new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Command Center')
      .setFooter({ text: 'Prefix: d! (server-customizable) • Use /help category:<name>' }).setTimestamp();

    if (requested) {
      const commands = grouped.get(requested);
      const lines = commands.map(command => {
        const options = command.data.toJSON().options || [];
        const usage = options.length ? describeOptions(options, 0, command.data.name) : '• No additional options';
        const permission = command.data.default_member_permissions
          ? 'Discord permission: ' + command.data.default_member_permissions
          : 'Access: command-specific permission checks apply; see the command response if access is denied.';
        return '**/' + command.data.name + '** — ' + command.data.description + '\n' + usage + '\n' + permission;
      });
      embed.setDescription('Category: **' + requested.toUpperCase() + '**\n' + lines.join('\n\n').slice(0, 4000));
    } else {
      const lines = [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, commands]) =>
        '**' + name.toUpperCase() + '** · ' + commands.length + ' command(s)\n' +
        commands.map(command => '`/' + command.data.name + '` — ' + command.data.description).join('\n')
      );
      embed.setDescription('Browse the currently loaded commands.\n\n' + lines.join('\n\n').slice(0, 4000));
    }
    return interaction.reply({ embeds: [embed], ephemeral: true });
  }
};
