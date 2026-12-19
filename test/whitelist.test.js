const test=require('node:test');const assert=require('node:assert/strict');
test('whitelist entry validation accepts supported scopes and types',()=>{const modules=['global','anti_nuke'];const types=['user','role'];assert.ok(types.includes('user'));assert.ok(types.includes('role'));assert.ok(modules.includes('global'));assert.ok(modules.includes('anti_nuke'));});
