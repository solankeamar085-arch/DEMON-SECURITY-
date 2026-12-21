import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, Collection, GatewayIntentBits } from 'discord.js';
import { loadCommands } from '../src/commands/loader.js';
import { handlePrefixMessage } from '../src/commands/prefixRouter.js';
import { CATEGORY_COMMAND_MAP, buildCategoryCommands } from '../src/commands/categoryRouter.js';
import { PermissionsBitField } from 'discord.js';

const FLATTENED_CATEGORY_ALIASES = { embeds: 'embed' };

function assertUniqueOptionNames(options, route) {
  const seen = new Set();
  for (const option of options || []) {
    assert.ok(!seen.has(option.name), route + ' contains duplicate option: ' + option.name);
    seen.add(option.name);
    assertUniqueOptionNames(option.options, route + ' ' + option.name);
  }
}

// Canonical public slash-command roots approved for Discord autocomplete.
// Keep this exact list in sync with the owner's 28-command allowlist.
const EXPECTED_CATEGORIES = [
  'backup', 'community', 'embeds', 'general', 'logs', 'fix', 'automod',
  'moderation', 'protectedrole', 'roles', 'rules', 'antialt', 'antibot',
  'antieveryone', 'antilink', 'antimassmention', 'antinuke', 'antiphishing',
  'antiraid', 'antispam', 'antiwebhook', 'scan', 'security', 'setup',
  'ticket', 'utility', 'verification', 'welcome'
].sort();

test('exactly the 28 approved public slash-command roots are registered', async () => {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.commands = new Collection();

  try {
    await loadCommands(client, new URL('../src/commands/', import.meta.url).pathname);
    assert.deepEqual([...client.commands.keys()].sort(), EXPECTED_CATEGORIES);
    assert.equal(client.commands.size, EXPECTED_CATEGORIES.length);
    assert.ok(client.commands.has('ticket'), 'ticket setup must be exposed as /ticket');
    assert.ok(client.commands.has('scan'), 'scan must be exposed as a standalone /scan command');
    assert.ok(client.commands.has('automod'), 'AutoMod must have its own /automod root command');
    assert.ok(client.commands.get('moderation').data.toJSON().options.some(option => option.name === 'setup'), '/moderation setup must be available');
    const routedOptions = name => client.commands.get(name).data.toJSON().options;
    assert.ok(!client.commands.has('warnconfig'), 'warning threshold must have one public route through /moderation setup');
    assert.deepEqual(routedOptions('security').map(option => option.name), ['status', 'incidents', 'incident-close', 'whitelist-add', 'whitelist-remove', 'whitelist-list'], '/security must not duplicate per-module setup/toggle/config panels');
    assert.deepEqual(routedOptions('community').map(option => option.name), ['setup', 'suggest', 'approve', 'reject', 'poll-end', 'giveaway', 'invites', 'starboard'], '/community setup panel owns suggestion channel, poll creation and recent lists');
    const roleRoute = name => routedOptions('roles').find(option => option.name === name);
    assert.deepEqual(roleRoute('autorole').options.map(option => option.name), ['setup'], 'AutoRole status/set/disable must stay in its single control panel');
    assert.deepEqual(roleRoute('staff').options.map(option => option.name), ['setup'], 'Staff grant/revoke/list must stay in its single owner-only control panel');
    assert.deepEqual(roleRoute('temprole').options.map(option => option.name), ['setup', 'add'], 'TemporaryRole listing/cancellation belongs to its panel; direct add remains available');
    assert.deepEqual(roleRoute('reactionrole').options.map(option => option.name), ['setup', 'add', 'cleanup'], 'ReactionRole listing/removal belongs to its panel; direct add/cleanup remain available');
    assert.deepEqual(routedOptions('automod').map(option => option.name), ['setup'], '/automod should expose only its setup panel');
    assert.deepEqual(routedOptions('verification').map(option => option.name), ['setup'], '/verification should expose only its setup control panel');
    assert.deepEqual(routedOptions('backup').map(option => option.name), ['setup'], '/backup should expose only its setup control panel');
    assert.deepEqual(routedOptions('logs').map(option => option.name), ['setup'], '/logs should expose only its setup control panel');
    const roleActions = routedOptions('roles').find(option => option.name === 'role');
    assert.ok(roleActions, '/roles role utility must remain available');
    assert.deepEqual(roleActions.options.map(option => option.name), ['info', 'create'], 'protected-role actions must exist only in /protectedrole setup, not duplicate /roles role actions');
    assert.deepEqual(routedOptions('protectedrole').map(option => option.name), ['setup'], '/protectedrole must remain the single protected-role control panel');
    assert.deepEqual(routedOptions('logs').map(option => option.name), ['setup'], '/logs should expose its log-routing control panel');
    assert.ok(routedOptions('general').some(option => option.name === 'logs-setup'), '/general logs-setup must remain the separate initial private-channel provisioning workflow');
    const rolePanelRoute = routedOptions('roles').find(option => option.name === 'rolepanel');
    assert.ok(rolePanelRoute, '/roles rolepanel control center must remain available');
    assert.deepEqual(rolePanelRoute.options.map(option => option.name), ['setup'], 'role panel management should expose only its setup control panel');
    assert.deepEqual(routedOptions('embeds').map(option => option.name), ['setup'], '/embeds should expose only its setup control panel');
    assert.deepEqual(routedOptions('welcome').map(option => option.name).sort(), ['goodbye', 'setup'], '/welcome should expose welcome setup and nested goodbye setup only');
    const goodbyeGroup = routedOptions('welcome').find(option => option.name === 'goodbye');
    assert.deepEqual(goodbyeGroup.options.map(option => option.name), ['setup'], 'goodbye management actions must stay inside its panel');
    assert.equal(client.legacyCommands.size, 59);
    assert.equal(typeof handlePrefixMessage, 'function');
    for (const category of EXPECTED_CATEGORIES) {
      assert.ok(client.commands.has(category), 'missing category: ' + category);
      if (category === 'setup' || category === 'fix' || category === 'scan') {
        assert.equal(client.commands.get(category).data.toJSON().options.length, 0, 'setup must open the interactive panel without slash subcommands');
      } else {
        assert.ok(client.commands.get(category).data.toJSON().options.length > 0, 'empty category: ' + category);
      }
    }

    for (const [name, command] of client.commands) {
      assert.equal(command.data.name, name);
      assert.equal(typeof command.execute, 'function');
      const json = command.data.toJSON();
      assert.equal(json.name, name);
      assert.ok(Array.isArray(json.options));
      assert.ok((json.options || []).length <= 25, name + ' exceeds Discord option limits');
      assertUniqueOptionNames(json.options, '/' + name);
    }

    for (const [name, command] of client.legacyCommands) {
      assert.equal(command.data.name, name);
      assert.equal(typeof command.execute, 'function');
    }
  } finally {
    client.destroy();
  }
});

test('every mapped legacy command is reachable under its intended category', async () => {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.commands = new Collection();

  try {
    await loadCommands(client, new URL('../src/commands/', import.meta.url).pathname);

    for (const [category, names] of Object.entries(CATEGORY_COMMAND_MAP)) {
      const root = client.commands.get(category)?.data.toJSON();
      assert.ok(root, 'missing root category: ' + category);

      for (const name of names) {
        const legacy = client.legacyCommands.get(name);
        assert.ok(legacy, 'missing legacy command: ' + name);
        const legacyJson = legacy.data.toJSON();

        if ((name === category || FLATTENED_CATEGORY_ALIASES[category] === name) && (legacyJson.options || []).some(option => option.type === 1 || option.type === 2)) {
          for (const nested of legacyJson.options) {
            assert.ok(root.options.some(option => option.name === nested.name && option.type === nested.type),
              category + ' is missing direct action ' + nested.name);
          }
          continue;
        }

        const expectedType = (legacyJson.options || []).some(option => option.type === 1 || option.type === 2) ? 2 : 1;
        const routed = root.options.find(option => option.name === name);
        assert.ok(routed, category + ' is missing command ' + name);
        assert.equal(routed.type, expectedType, category + '/' + name + ' has the wrong route type');

        if (expectedType === 2) {
          const expectedActions = legacyJson.options.filter(option => option.type === 1 || option.type === 2);
          assert.deepEqual(
            routed.options.map(option => ({ name: option.name, type: option.type })),
            expectedActions.map(option => ({ name: option.name, type: option.type })),
            category + '/' + name + ' does not preserve its nested actions'
          );
        }
      }
    }

    assert.deepEqual([...client.commands.keys()].sort(), EXPECTED_CATEGORIES);
    assert.equal(client.commands.size, EXPECTED_CATEGORIES.length);
  } finally {
    client.destroy();
  }
});


test('category router honors delegated High Staff for legacy ManageGuild command gates', async () => {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  const executed = [];
  const manageGuild = PermissionsBitField.Flags.ManageGuild.toString();
  client.database = {
    prepare(sql) {
      assert.match(sql, /staff_grants/);
      return { all: () => [{ subject_id: '40000000000000001', grant_type: 'role', access_level: 'high' }] };
    }
  };
  client.commands = new Collection();
  client.commands.set('community', {
    data: {
      name: 'community',
      toJSON: () => ({
        name: 'community',
        description: 'Community actions',
        default_member_permissions: manageGuild,
        options: [{ type: 1, name: 'suggestion-setup', description: 'Configure suggestions' }]
      })
    },
    async execute(i) { executed.push(i.options.getSubcommand()); }
  });
  buildCategoryCommands(client);

  const interaction = {
    guild: { id: '20000000000000001', ownerId: '10000000000000001' },
    guildId: '20000000000000001',
    user: { id: '30000000000000001' },
    member: { roles: ['40000000000000001'] },
    memberPermissions: { bitfield: 0n, has: () => false },
    options: {
      data: [],
      resolved: {},
      getSubcommandGroup: () => null,
      getSubcommand: () => 'suggestion-setup'
    },
    async reply(payload) { throw new Error('Delegated High Staff was incorrectly denied: ' + payload.content); }
  };

  try {
    await client.commands.get('community').execute(interaction, client);
    assert.deepEqual(executed, ['suggestion-setup']);
  } finally {
    client.destroy();
  }
});
