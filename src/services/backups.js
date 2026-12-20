const TABLES=[
 'guild_settings','guild_module_settings','staff_grants','whitelist_entries','security_channel_whitelist','protected_roles',
 'role_panels','role_panel_roles','reaction_roles','auto_roles','log_channels',
 'member_messages','ticket_settings','embed_templates','rules_panels','verification_settings',
 'suggestion_settings','starboard_settings','invite_tracking_settings','automod_settings','automod_exemptions','moderation_settings','channel_lockdowns'
];
const ID=/^\d{17,20}$/;
function safeJson(text){try{return JSON.parse(text);}catch{return null;}}
export function createBackupService(db){
 function create(guildId,actorId){
  if(!ID.test(String(guildId))||!ID.test(String(actorId)))throw new TypeError('Invalid Discord ID.');
  const tables={};
  for(const table of TABLES)tables[table]=db.prepare(`SELECT * FROM "${table}" WHERE guild_id=?`).all(guildId);
  const counts=Object.fromEntries(Object.entries(tables).map(([k,v])=>[k,v.length]));
  const data=JSON.stringify({version:1,guildId,tables});
  if(data.length>900000)throw new Error('Backup is too large for the configured SQLite backup store.');
  const result=db.prepare('INSERT INTO guild_backups(guild_id,created_by,data_json,metadata_json) VALUES(?,?,?,?)').run(guildId,actorId,data,JSON.stringify({counts,bytes:data.length}));
  return {id:Number(result.lastInsertRowid),counts,bytes:data.length};
 }
 function list(guildId,limit=10){
  if(!ID.test(String(guildId)))return [];
  return db.prepare('SELECT backup_id,created_by,metadata_json,created_at FROM guild_backups WHERE guild_id=? ORDER BY backup_id DESC LIMIT ?').all(guildId,Math.min(25,Math.max(1,Number(limit)||10))).map(r=>({...r,metadata:safeJson(r.metadata_json)||{}}));
 }
 function get(guildId,backupId){
  if(!ID.test(String(guildId))||!Number.isSafeInteger(Number(backupId))||Number(backupId)<1)return null;
  const row=db.prepare('SELECT backup_id,created_by,data_json,metadata_json,created_at FROM guild_backups WHERE guild_id=? AND backup_id=?').get(guildId,Number(backupId));
  if(!row)return null;
  const data=safeJson(row.data_json);
  if(!data||data.version!==1||data.guildId!==guildId||!data.tables||typeof data.tables!=='object')return null;
  return {...row,data,metadata:safeJson(row.metadata_json)||{}};
 }
 function restore(guildId,backupId,actorId){
  if(!ID.test(String(actorId)))throw new TypeError('Invalid actor ID.');
  const backup=get(guildId,backupId);if(!backup)throw new Error('Backup not found in this server or invalid.');
  const tables=backup.data.tables;
  for(const table of TABLES){
   if(!Array.isArray(tables[table]) && !(table==='security_channel_whitelist' && tables[table]===undefined)) throw new Error(`Invalid backup table: ${table}`);
  }
  const restoreTables=TABLES.filter(table=>Array.isArray(tables[table]));
  const transaction=db.transaction(()=>{
   for(const table of [...restoreTables].reverse())db.prepare(`DELETE FROM "${table}" WHERE guild_id=?`).run(guildId);
   for(const table of restoreTables){
    const rows=tables[table];
    for(const row of rows){
     if(!row||typeof row!=='object'||Array.isArray(row))throw new Error('Invalid backup row.');
     if(String(row.guild_id)!==String(guildId))throw new Error('Backup row belongs to a different server.');
     const columns=Object.keys(row);
     if(!columns.length||columns.some(c=>!/^[a-z_]+$/.test(c)))throw new Error('Invalid backup columns.');
     const names=columns.map(c=>`"${c}"`).join(',');
     const marks=columns.map(()=>'?').join(',');
     db.prepare(`INSERT INTO "${table}" (${names}) VALUES (${marks})`).run(...columns.map(c=>row[c]));
    }
   }
   db.prepare("INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,'backup.restored',?)").run(guildId,actorId,JSON.stringify({backupId:Number(backupId)}));
  });
  transaction();
  return {id:Number(backupId),metadata:backup.metadata};
 }
 function remove(guildId,backupId){
  if(!ID.test(String(guildId))||!Number.isSafeInteger(Number(backupId))||Number(backupId)<1)return false;
  return db.prepare('DELETE FROM guild_backups WHERE guild_id=? AND backup_id=?').run(guildId,Number(backupId)).changes===1;
 }
 return {create,list,get,restore,remove,tables:TABLES};
}
