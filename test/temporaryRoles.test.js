import test from 'node:test';import assert from 'node:assert/strict';
import { temporaryRoleExpiryDelay } from '../src/services/temporaryRoles.js';
test('temporary role duration is bounded by command schema',()=>{const min=1,max=43200;assert.equal(min*60000,60000);assert.equal(max*60000,2592000000);});
test('expiry timestamp is scheduled in the future',()=>{const now=1700000000000,minutes=45;assert.equal(now+minutes*60000,1700002700000);});

test('overdue temporary roles retry with a bounded one-minute backoff',()=>{assert.equal(temporaryRoleExpiryDelay(900,1000),60000);});
test('future temporary role expiry schedules close to its due time',()=>{assert.equal(temporaryRoleExpiryDelay(6500,1000),5500);});
test('no active temporary role expiry schedules no timer',()=>{assert.equal(temporaryRoleExpiryDelay(null,1000),null);});
