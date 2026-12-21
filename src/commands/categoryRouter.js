import { CommandInteractionOptionResolver } from 'discord.js';
import { hasInteractionPermission } from '../services/access.js';

const CATEGORY_MAP = {
  backup: ['backup'],
  rules: ['rules'],
  verification: ['verification'],
  moderation: ['moderation', 'ban', 'casereview', 'kick', 'lockdown', 'modlog', 'purge', 'slowmode', 'timeout', 'unban', 'untimeout', 'warn', 'warnings'],
  roles: ['roles', 'autorole', 'permissions', 'reactionrole', 'role', 'rolepanel', 'staff', 'temprole'],
  community: ['community', 'giveaway', 'invites', 'starboard'],
  security: ['security'],
  general: ['botinfo', 'help', 'ping', 'logs-setup'],
  welcome: ['welcome', 'goodbye'],
  utility: ['avatar', 'channelinfo', 'servericon', 'serverinfo', 'userinfo'],
  embeds: ['embed'],
  ticket: ['ticket']
};

const FLATTENED_CATEGORY_ALIASES = { embeds: 'embed' };

// This legacy command duplicates the warning-threshold control in /moderation setup.
const HIDDEN_LEGACY_COMMANDS = new Set(['warnconfig']);

const ROOT_DESCRIPTIONS = {
  backup: 'Create, list and restore configuration backups.',
  rules: 'Configure and publish server rules.',
  verification: 'Configure and manage member verification.',
  moderation: 'Moderation tools and automoderation settings.',
  roles: 'Role management, staff access and role panels.',
  community: 'Suggestions, polls, giveaways and community tools.',
  security: 'Security protection, configuration and incident review.',
  general: 'General bot commands, setup and logging.',
  welcome: 'Welcome and goodbye message configuration.',
  utility: 'Server, member, avatar and channel information.',
  embeds: 'Create and manage custom embeds.',
  ticket: 'Ticket system setup and management.'
};

const SUB_COMMAND = 1;
const SUB_COMMAND_GROUP = 2;

function description(value, fallback) {
  return (value || fallback).slice(0, 100);
}

function isSubcommandCommand(json) {
  return Array.isArray(json.options) && json.options.some(option =>
    option.type === SUB_COMMAND || option.type === SUB_COMMAND_GROUP
  );
}

function actionOption(commandName, json) {
  const options = Array.isArray(json.options) ? json.options : [];
  if (isSubcommandCommand(json)) {
    return {
      type: SUB_COMMAND_GROUP,
      name: commandName,
      description: description(json.description, commandName + ' actions'),
      options
    };
  }
  return {
    type: SUB_COMMAND,
    name: commandName,
    description: description(json.description, commandName + ' command'),
    ...(options.length ? { options } : {})
  };
}

function hasPermission(interaction, json, db) {
  if (!json.default_member_permissions) return true;
  const required = BigInt(json.default_member_permissions);
  return hasInteractionPermission(interaction, required, db);
}

function makeLegacyInteraction(interaction, client, legacyCommand, legacyName, nestedSubcommand) {
  const leafOptions = interaction.options.data || [];
  const resolver = new CommandInteractionOptionResolver(
    client,
    leafOptions,
    interaction.options.resolved
  );
  const options = new Proxy(resolver, {
    get(target, property) {
      if (property === 'getSubcommand') {
        return (required = true) => {
          if (nestedSubcommand) return nestedSubcommand;
          if (required) throw new Error('This command has no subcommand.');
          return null;
        };
      }
      if (property === 'getSubcommandGroup') return () => null;
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });

  return new Proxy(interaction, {
    get(target, property) {
      if (property === 'options') return options;
      if (property === 'commandName') return legacyName;
      return Reflect.get(target, property, target);
    }
  });
}

export function buildCategoryCommands(client) {
  const legacyCommands = client.commands;
  const routed = new Map();
  const claimed = new Set();

  for (const [category, commandNames] of Object.entries(CATEGORY_MAP)) {
    const rootOptions = [];
    const directRoot = legacyCommands.get(category);
    let directRootJson = null;
    let directRootCommandName = category;

    for (const name of commandNames) {
      const command = legacyCommands.get(name);
      if (!command) continue;
      const json = command.data.toJSON();
      claimed.add(name);

      if ((name === category || FLATTENED_CATEGORY_ALIASES[category] === name) && isSubcommandCommand(json)) {
        directRootJson = json;
        directRootCommandName = name;
        rootOptions.push(...(json.options || []));
      } else {
        rootOptions.push(actionOption(name, json));
      }
    }

    if (!rootOptions.length) continue;
    const data = {
      name: category,
      description: ROOT_DESCRIPTIONS[category],
      options: rootOptions
    };

    routed.set(category, {
      category,
      data: { name: category, description: ROOT_DESCRIPTIONS[category], category, toJSON: () => data },
      async execute(interaction, activeClient) {
        const group = interaction.options.getSubcommandGroup(false);
        const selected = interaction.options.getSubcommand(false);
        const directRootAction = Boolean(directRootJson?.options?.some(option => option.type === SUB_COMMAND && option.name === selected));
        const legacyName = group || (directRootAction ? directRootCommandName : selected);
        const legacy = legacyCommands.get(legacyName);
        if (!legacy) {
          return interaction.reply({ content: 'This category action is not available.', ephemeral: true });
        }
        const nestedSubcommand = group ? selected : (directRootAction ? selected : null);
        const legacyJson = legacy.data.toJSON();
        if (!hasPermission(interaction, legacyJson, activeClient.database)) {
          return interaction.reply({ content: 'You do not have the Discord permissions required for this command.', ephemeral: true });
        }
        const adapted = makeLegacyInteraction(interaction, activeClient, legacy, legacyName, nestedSubcommand);
        return legacy.execute(adapted, activeClient);
      }
    });
  }

  for (const [name, command] of legacyCommands) {
    if (claimed.has(name) || HIDDEN_LEGACY_COMMANDS.has(name)) continue;
    routed.set(name, command);
  }

  client.legacyCommands = legacyCommands;
  client.commands = routed;
  return routed;
}

export const CATEGORY_COMMAND_MAP = CATEGORY_MAP;
