import test from 'node:test';
import assert from 'node:assert/strict';
import modlog from '../src/commands/moderation/modlog.js';
import casereview from '../src/commands/moderation/casereview.js';

function fixture(command) {
  const guildId='20000000000000001',actorId='50000000000000001',replies=[];
  const guild={id:guildId,ownerId:actorId};
  const database={prepare(){throw new Error('private database failure');}};
  const interaction={
    inGuild:()=>true,guildId,guild,user:{id:actorId},
    member:{id:actorId,guild,permissions:{has:()=>true}},
    options:{
      getBoolean:()=>false,
      getInteger:()=>1,
      getUser:()=>null,
      getString:()=> 'applied'
    },
    reply:async payload=>{replies.push(payload);return payload;}
  };
  return {interaction,replies,client:{database,logger:{error:()=>{}}}};
}

test('modlog hides database read errors for case lookup',async()=>{
 const f=fixture();
 await modlog.execute(f.interaction,f.client);
 assert.match(f.replies[0].content,/internal error/i);
 assert.doesNotMatch(f.replies[0].content,/private database failure/i);
});

test('casereview hides database read errors before changing a case',async()=>{
 const f=fixture();
 await casereview.execute(f.interaction,f.client);
 assert.match(f.replies[0].content,/internal error/i);
 assert.doesNotMatch(f.replies[0].content,/private database failure/i);
});
