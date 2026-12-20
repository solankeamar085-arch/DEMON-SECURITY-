import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatabase} from '../src/database/index.js';
import {createBackupService} from '../src/services/backups.js';
import {createSecurityService} from '../src/services/security.js';
import backupCommand from '../src/commands/backup/backup.js';
import {buildBackupSetupPanel} from '../src/services/backupSetupPanel.js';
test('configuration backups are guild isolated and restore saved settings',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-backup-'));const db=createDatabase(join(dir,'test.sqlite'));
 const a='20000000000000001',b='40000000000000001',actor='50000000000000001';
 db.prepare('INSERT INTO guild_settings(guild_id,prefix) VALUES(?,?)').run(a,'?');
 db.prepare('INSERT INTO guild_settings(guild_id,prefix) VALUES(?,?)').run(b,'!');
 const svc=createBackupService(db),created=svc.create(a,actor);
 db.prepare('UPDATE guild_settings SET prefix=? WHERE guild_id=?').run('$',a);
 assert.equal(svc.list(b).length,0);assert.equal(svc.get(b,created.id),null);
 svc.restore(a,created.id,actor);
 assert.equal(db.prepare('SELECT prefix FROM guild_settings WHERE guild_id=?').get(a).prefix,'?');
 assert.equal(db.prepare('SELECT prefix FROM guild_settings WHERE guild_id=?').get(b).prefix,'!');
 assert.equal(svc.remove(a,created.id),true);assert.equal(svc.get(a,created.id),null);
 db.close();rmSync(dir,{recursive:true,force:true});
});
test('restore is transactional when backup payload is malformed',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-backup-invalid-'));const db=createDatabase(join(dir,'test.sqlite'));
 const a='20000000000000001',actor='50000000000000001';db.prepare('INSERT INTO guild_settings(guild_id,prefix) VALUES(?,?)').run(a,'d!');
 const svc=createBackupService(db),b=svc.create(a,actor);
 db.prepare('UPDATE guild_backups SET data_json=? WHERE backup_id=?').run(JSON.stringify({version:1,guildId:a,tables:{guild_settings:[{guild_id:a,prefix:'restored'}]}}),b.id);
 assert.throws(()=>svc.restore(a,b.id,actor),/Invalid backup table/);
 assert.equal(db.prepare('SELECT prefix FROM guild_settings WHERE guild_id=?').get(a).prefix,'d!');
 db.close();rmSync(dir,{recursive:true,force:true});
});


test('restore rejects rows belonging to a different guild without changing either guild',()=>{
 const dir=mkdtempSync(join(tmpdir(),'demon-backup-cross-guild-'));const db=createDatabase(join(dir,'test.sqlite'));
 const a='20000000000000001',b='40000000000000001',actor='50000000000000001';
 db.prepare('INSERT INTO guild_settings(guild_id,prefix) VALUES(?,?)').run(a,'d!');
 db.prepare('INSERT INTO guild_settings(guild_id,prefix) VALUES(?,?)').run(b,'?');
 const svc=createBackupService(db),backup=svc.create(a,actor);
 const payload=JSON.parse(svc.get(a,backup.id).data_json);
 payload.tables.log_channels=[{guild_id:b,log_type:'security',channel_id:'60000000000000001',updated_by:actor}];
 db.prepare('UPDATE guild_backups SET data_json=? WHERE backup_id=?').run(JSON.stringify(payload),backup.id);
 assert.throws(()=>svc.restore(a,backup.id,actor),/different server/);
 assert.equal(db.prepare('SELECT prefix FROM guild_settings WHERE guild_id=?').get(a).prefix,'d!');
 assert.equal(db.prepare('SELECT prefix FROM guild_settings WHERE guild_id=?').get(b).prefix,'?');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM log_channels WHERE guild_id=?').get(b).n,0);
 db.close();rmSync(dir,{recursive:true,force:true});
});

test('backup setup opens an owner-only control center without slash options',()=>{
 const setup=backupCommand.data.toJSON().options.find(option=>option.name==='setup');
 assert.ok(setup);assert.deepEqual(setup.options||[],[]);
 const dir=mkdtempSync(join(tmpdir(),'demon-backup-panel-')),db=createDatabase(join(dir,'test.sqlite'));
 try{
  const panel=buildBackupSetupPanel({guildId:'20000000000000001',guild:{name:'Test Server'}},{database:db});
  assert.equal(panel.ephemeral,true);
  assert.equal(panel.embeds[0].toJSON().title,'DEMON • Backup Control Center');
  const ids=panel.components.flatMap(row=>row.components.map(component=>component.data.custom_id));
  assert.ok(ids.includes('demon:backuppanel:create:0'));
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('configuration backups preserve security channel whitelists and restore legacy snapshots safely', () => {
 const dir=mkdtempSync(join(tmpdir(),'demon-backup-channel-whitelist-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 const guild='20000000000000001',actor='50000000000000001',channel='60000000000000001';
 try {
  const svc=createBackupService(db);
  const security=createSecurityService(db);
  security.addChannelWhitelist(guild,channel,'anti_link',actor);
  const backup=svc.create(guild,actor);
  security.removeChannelWhitelist(guild,channel,'anti_link',actor);
  assert.equal(security.isChannelWhitelisted(guild,channel,'anti_link'),false);
  svc.restore(guild,backup.id,actor);
  assert.equal(security.isChannelWhitelisted(guild,channel,'anti_link'),true);

  const legacy=svc.create(guild,actor);
  const payload=JSON.parse(svc.get(guild,legacy.id).data_json);
  delete payload.tables.security_channel_whitelist;
  db.prepare('UPDATE guild_backups SET data_json=? WHERE backup_id=?').run(JSON.stringify(payload),legacy.id);
  const extraChannel='70000000000000001';
  security.addChannelWhitelist(guild,extraChannel,'anti_spam',actor);
  svc.restore(guild,legacy.id,actor);
  assert.equal(security.isChannelWhitelisted(guild,extraChannel,'anti_spam'),true,'legacy restore preserves channel whitelist rows absent from the old snapshot');
 } finally {
  db.close();
  rmSync(dir,{recursive:true,force:true});
 }
});
