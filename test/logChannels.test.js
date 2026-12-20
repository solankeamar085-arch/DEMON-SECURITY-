import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatabase} from '../src/database/index.js';
import {createLogChannelService,LOG_TYPES} from '../src/services/logChannels.js';
import logsCommand from '../src/commands/general/logs.js';
import {buildLogsSetupPanel} from '../src/services/logSetupPanel.js';
test('log destinations support every event category and remain guild-scoped',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-logs-')),db=createDatabase(join(dir,'test.sqlite')),service=createLogChannelService(db);
 const guild='20000000000000001',other='40000000000000001',actor='50000000000000001';
 assert.ok(LOG_TYPES.includes('messages'));assert.ok(LOG_TYPES.includes('voice'));
 service.set(guild,'messages','30000000000000001',actor);
 service.set(guild,'voice','60000000000000001',actor);
 assert.equal(service.get(guild,'messages').channel_id,'30000000000000001');
 assert.equal(service.get(guild,'voice').channel_id,'60000000000000001');
 assert.equal(service.get(other,'messages'),null);
 assert.equal(service.list(guild).length,2);
 assert.throws(()=>service.set(guild,'unknown','70000000000000001',actor),/Invalid log type/);
 db.close();rmSync(dir,{recursive:true,force:true});
});

test('logs setup opens an independent category and channel control panel',()=>{
 const setup=logsCommand.data.toJSON().options.find(option=>option.name==='setup');
 assert.ok(setup);assert.deepEqual(setup.options||[],[]);
 const dir=mkdtempSync(join(tmpdir(),'demon-logs-panel-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const panel=buildLogsSetupPanel({guildId:'20000000000000001',guild:{name:'Test Server'}},{database:db});
  assert.equal(panel.ephemeral,true);
  assert.equal(panel.embeds[0].toJSON().title,'DEMON • Logs Control Center');
  const ids=panel.components.flatMap(row=>row.components.map(component=>component.data.custom_id));
  assert.ok(ids.includes('demon:logspanel:type'));
  assert.ok(ids.includes('demon:logspanel:channel:security'));
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
