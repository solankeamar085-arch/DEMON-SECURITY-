import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatabase} from '../src/database/index.js';
import command from '../src/commands/moderation/warnconfig.js';

test('warnconfig reports storage failures safely without leaking database details',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-warnconfig-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try{
  const guildId='20000000000000001',actorId='50000000000000001',replies=[];
  const interaction={
   client:{database:db},inGuild:()=>true,guildId,
   guild:{id:guildId,ownerId:actorId},
   member:{id:actorId,guild:{id:guildId,ownerId:actorId},permissions:{has:()=>false}},
   user:{id:actorId},
   options:{getSubcommand:()=> 'set',getInteger:()=>7},
   reply:async payload=>{replies.push(payload);return payload;}
  };
  const logger={error:()=>{}};
  db.exec("CREATE TRIGGER reject_warnconfig_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'private SQL detail'); END");
  await command.execute(interaction,{database:db,logger});
  assert.match(replies[0].content,/internal error/i);
  assert.doesNotMatch(replies[0].content,/private SQL detail|SQLITE|SQL/i);
  assert.equal(db.prepare('SELECT warning_threshold FROM moderation_settings WHERE guild_id=?').get(guildId),undefined);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
