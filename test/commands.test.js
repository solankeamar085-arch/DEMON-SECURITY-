const test=require('node:test');
const assert=require('node:assert/strict');
const {loadCommands}=require('../src/commands/loader');

test('categorized command loader discovers unique commands',()=>{
  const commands=loadCommands();
  assert.ok(commands.size >= 8);
  assert.ok(commands.has('help'));
  assert.ok(commands.has('staff'));
  assert.equal(commands.get('staff').category,'SECURITY');
  assert.equal(commands.get('help').category,'GENERAL');
});
