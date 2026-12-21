import { EmbedBuilder, PermissionsBitField, SlashCommandBuilder } from 'discord.js';

const MANAGE = PermissionsBitField.Flags.ManageRoles;

const ROLE_FEATURES = [
  { name: 'AutoRole', command: '/roles autorole setup', description: 'Choose the role assigned to eligible new members.' },
  { name: 'ReactionRole', command: '/roles reactionrole setup', description: 'Manage reaction-to-role mappings.' },
  { name: 'TemporaryRole', command: '/roles temprole setup', description: 'Review and cancel temporary role assignments.' },
  { name: 'Staff', command: '/roles staff setup', description: 'Owner-managed DEMON staff access grants.' },
  { name: 'ProtectedRole', command: '/protectedrole setup', description: 'Protect roles from DEMON-managed automatic assignment.' },
  { name: 'RolePanel', command: '/roles rolepanel setup', description: 'Create, edit, publish and manage self-service role panels.' }
];

export function buildRolesSetupPanel(i) {
  const embed = new EmbedBuilder()
    .setColor(0x9f1239)
    .setTitle('DEMON • Role Features Directory')
    .setDescription(
      'Each role feature has its own independent setup command and private control panel. ' +
      'Choose the feature you want to configure; settings are kept separate.'
    )
    .addFields(
      ROLE_FEATURES.map(feature => ({
        name: feature.name + ' — ' + feature.command,
        value: feature.description,
        inline: false
      }))
    )
    .addFields({
      name: 'Important',
      value: 'This directory does not change any role settings. Open the matching command above to configure only that feature.'
    })
    .setFooter({ text: i.guild.name + ' • Manage Roles permission required; owner-only actions are checked in each feature panel.' });

  return { embeds: [embed], ephemeral: true };
}

export function createRolesSetupCommand() {
  return {
    category: 'roles',
    data: new SlashCommandBuilder()
      .setName('roles')
      .setDescription('Browse independent role setup panels.')
      .addSubcommand(s => s.setName('setup').setDescription('Open the Role Features Directory.')),
    async execute(i) {
      if (!i.inGuild()) {
        return i.reply({ content: 'Use this command in a server.', ephemeral: true });
      }
      if (!i.memberPermissions?.has(MANAGE)) {
        return i.reply({ content: 'You need Manage Roles permission to view the role setup directory.', ephemeral: true });
      }
      return i.reply(buildRolesSetupPanel(i));
    }
  };
}

// Kept as a safe compatibility handler for any old panel messages.
// The directory itself intentionally has no mixed configuration controls.
export async function handleRolesSetupPanel(i) {
  const payload = {
    content: 'This old Roles Control Center is no longer interactive. Use /roles setup to view the independent role setup commands.',
    ephemeral: true
  };
  if (i.deferred || i.replied) return i.followUp(payload);
  return i.reply(payload);
}
