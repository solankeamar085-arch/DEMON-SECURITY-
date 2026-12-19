import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatabase} from '../src/database/index.js';
import {createModerationService} from '../src/services/moderation.js';
test('moderation case numbering, lookup and history are guild-scoped',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-mod-')); const db=createDatabase(join(dir,'test.sqlite'));
 const s=createModerationService(db),a='20000000000000001',b='40000000000000001',u='30000000000000001',m='50000000000000001';
 assert.equal(s.addCase({guildId:a,action:'warn',targetId:u,moderatorId:m,reason:'First'}),1);
 assert.equal(s.addCase({guildId:a,action:'timeout',targetId:u,moderatorId:m,reason:'Second'}),2);
 assert.equal(s.addCase({guildId:b,action:'warn',targetId:u,moderatorId:m,reason:'Other server'}),1);
 assert.equal(s.getCase(a,2).action,'timeout'); assert.equal(s.getCase(b,2),null);
 assert.equal(s.listCases(a,u).length,2); assert.equal(s.getWarnings(a,u).length,1);
 db.close();rmSync(dir,{recursive:true,force:true});
});
test('moderation service validates IDs and actions and sanitizes reasons',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-mod-invalid-'));const db=createDatabase(join(dir,'test.sqlite'));const s=createModerationService(db);
 const base={guildId:'20000000000000001',targetId:'30000000000000001',moderatorId:'50000000000000001'};
 assert.throws(()=>s.addCase({...base,action:'unknown'}),/Invalid moderation action/);
 assert.throws(()=>s.addCase({...base,guildId:'invalid',action:'warn'}),/Invalid Discord ID/);
 const n=s.addCase({...base,action:'warn',reason:'hello\nworld'});assert.equal(s.getCase(base.guildId,n).reason,'hello world');
 db.close();rmSync(dir,{recursive:true,force:true});
});
