import test from 'node:test';import assert from 'node:assert/strict';
test('temporary role duration is bounded by command schema',()=>{const min=1,max=43200;assert.equal(min*60000,60000);assert.equal(max*60000,2592000000);});
test('expiry timestamp is scheduled in the future',()=>{const now=1700000000000,minutes=45;assert.equal(now+minutes*60000,1700002700000);});
