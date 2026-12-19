import test from 'node:test';
import assert from 'node:assert/strict';
import help from '../src/commands/general/help.js';
import ping from '../src/commands/general/ping.js';
import botinfo from '../src/commands/general/botinfo.js';
import userinfo from '../src/commands/utility/userinfo.js';
import serverinfo from '../src/commands/utility/serverinfo.js';
import channelinfo from '../src/commands/utility/channelinfo.js';
import avatar from '../src/commands/utility/avatar.js';
import servericon from '../src/commands/utility/servericon.js';
import role from '../src/commands/roles/role.js';

test('general, utility and role inspector slash command definitions serialize', () => {
  const commands = [help, ping, botinfo, userinfo, serverinfo, channelinfo, avatar, servericon, role];
  const names = commands.map(command => command.data.toJSON().name);
  assert.equal(new Set(names).size, names.length, 'command names must be unique');
  for (const command of commands) {
    const json = command.data.toJSON();
    assert.ok(json.description.length > 0);
    assert.ok(typeof command.execute === 'function');
  }
});

test('utility commands expose expected optional and required options', () => {
  assert.equal(userinfo.data.toJSON().options[0].required, false);
  assert.equal(channelinfo.data.toJSON().options[0].required, true);
  assert.equal(avatar.data.toJSON().options[0].required, false);
  assert.equal(serverinfo.data.toJSON().options.length, 0);
  assert.equal(servericon.data.toJSON().options.length, 0);
});

test('help command accepts an optional category filter', () => {
  const options = help.data.toJSON().options;
  assert.equal(options.length, 1);
  assert.equal(options[0].name, 'category');
  assert.equal(options[0].required, false);
});
