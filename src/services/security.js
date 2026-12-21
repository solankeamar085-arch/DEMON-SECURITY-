const MODULES=['anti_nuke','anti_raid','anti_bot','anti_spam','anti_link','anti_phishing','anti_webhook','anti_mass_mention','anti_everyone','anti_alt'];
const SEVERITIES=new Set(['low','medium','high','critical']);
const DEFAULT_RAID_CONFIG=Object.freeze({threshold:8,windowSeconds:10,minAccountAgeHours:168});
const validId=value=>/^\d{17,20}$/.test(String(value??''));
export function createSecurityService(db){
 function withAudit(write, audit){
  return db.transaction(()=>{const result=write();audit();return result;})();
 }
 function isEnabled(guildId,moduleKey){
  if(!validId(guildId)||!MODULES.includes(moduleKey))return false;
  const row=db.prepare('SELECT enabled FROM guild_module_settings WHERE guild_id=? AND module_key=?').get(guildId,moduleKey);
  return Boolean(row?.enabled);
 }
 function getRaidConfig(guildId){
  if(!validId(guildId))throw new TypeError('Invalid guild ID.');
  const row=db.prepare("SELECT config_json FROM guild_module_settings WHERE guild_id=? AND module_key='anti_raid'").get(guildId);
  let saved={};try{saved=JSON.parse(row?.config_json||'{}');}catch{}
  if(!saved||typeof saved!=='object'||Array.isArray(saved))saved={};
  return {
   threshold:Number.isInteger(saved.threshold)&&saved.threshold>=3&&saved.threshold<=30?saved.threshold:DEFAULT_RAID_CONFIG.threshold,
   windowSeconds:Number.isInteger(saved.windowSeconds)&&saved.windowSeconds>=5&&saved.windowSeconds<=120?saved.windowSeconds:DEFAULT_RAID_CONFIG.windowSeconds,
   minAccountAgeHours:Number.isInteger(saved.minAccountAgeHours)&&saved.minAccountAgeHours>=0&&saved.minAccountAgeHours<=720?saved.minAccountAgeHours:DEFAULT_RAID_CONFIG.minAccountAgeHours
  };
 }
 function getAltConfig(guildId){
  if(!validId(guildId))throw new TypeError('Invalid guild ID.');
  const row=db.prepare("SELECT config_json FROM guild_module_settings WHERE guild_id=? AND module_key='anti_alt'").get(guildId);
  let saved={};
  try{saved=JSON.parse(row?.config_json||'{}');}catch{}
  if(!saved||typeof saved!=='object'||Array.isArray(saved))saved={};
  // Preserve the legacy Anti-Alt threshold for servers upgrading from the shared Anti-Raid setting.
  const legacy=saved.minAccountAgeHours===undefined?getRaidConfig(guildId).minAccountAgeHours:undefined;
  const value=saved.minAccountAgeHours??legacy;
  return {minAccountAgeHours:Number.isInteger(value)&&value>=0&&value<=720?value:DEFAULT_RAID_CONFIG.minAccountAgeHours};
 }
 function setAltConfig(guildId,{minAccountAgeHours},actorId){
  if(!validId(guildId)||!validId(actorId))throw new TypeError('Invalid Discord ID.');
  if(!Number.isInteger(minAccountAgeHours)||minAccountAgeHours<0||minAccountAgeHours>720)throw new RangeError('Minimum account age must be 0–720 hours.');
  const config={minAccountAgeHours};
  withAudit(
   ()=>db.prepare("INSERT INTO guild_module_settings(guild_id,module_key,enabled,config_json,updated_by) VALUES(?,'anti_alt',0,?,?) ON CONFLICT(guild_id,module_key) DO UPDATE SET config_json=excluded.config_json,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP").run(guildId,JSON.stringify(config),actorId),
   ()=>db.prepare("INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,'security.alt_config_changed',?)").run(guildId,actorId,JSON.stringify(config))
  );
  return config;
 }
 function getNukeConfig(guildId){
  if(!validId(guildId))throw new TypeError('Invalid guild ID.');
  const row=db.prepare("SELECT config_json FROM guild_module_settings WHERE guild_id=? AND module_key='anti_nuke'").get(guildId);
  let saved={};try{saved=JSON.parse(row?.config_json||'{}');}catch{}
  if(!saved||typeof saved!=='object'||Array.isArray(saved))saved={};
  return {
   threshold:Number.isInteger(saved.threshold)&&saved.threshold>=2&&saved.threshold<=15?saved.threshold:5,
   windowSeconds:Number.isInteger(saved.windowSeconds)&&saved.windowSeconds>=5&&saved.windowSeconds<=60?saved.windowSeconds:10
  };
 }
 function setNukeConfig(guildId,{threshold,windowSeconds},actorId){
  if(!validId(guildId)||!validId(actorId))throw new TypeError('Invalid Discord ID.');
  if(!Number.isInteger(threshold)||threshold<2||threshold>15)throw new RangeError('Anti-Nuke threshold must be 2–15 actions.');
  if(!Number.isInteger(windowSeconds)||windowSeconds<5||windowSeconds>60)throw new RangeError('Anti-Nuke window must be 5–60 seconds.');
  const config={threshold,windowSeconds};
  withAudit(
   ()=>db.prepare("INSERT INTO guild_module_settings(guild_id,module_key,enabled,config_json,updated_by) VALUES(?,'anti_nuke',0,?,?) ON CONFLICT(guild_id,module_key) DO UPDATE SET config_json=excluded.config_json,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP").run(guildId,JSON.stringify(config),actorId),
   ()=>db.prepare("INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,'security.nuke_config_changed',?)").run(guildId,actorId,JSON.stringify(config))
  );
  return config;
 }
 function setRaidConfig(guildId,{threshold,windowSeconds,minAccountAgeHours},actorId){
  if(!validId(guildId)||!validId(actorId))throw new TypeError('Invalid Discord ID.');
  if(!Number.isInteger(threshold)||threshold<3||threshold>30)throw new RangeError('Raid threshold must be 3–30 joins.');
  if(!Number.isInteger(windowSeconds)||windowSeconds<5||windowSeconds>120)throw new RangeError('Raid window must be 5–120 seconds.');
  if(!Number.isInteger(minAccountAgeHours)||minAccountAgeHours<0||minAccountAgeHours>720)throw new RangeError('Minimum account age must be 0–720 hours.');
  const config={threshold,windowSeconds,minAccountAgeHours};
  withAudit(
   ()=>db.prepare("INSERT INTO guild_module_settings(guild_id,module_key,enabled,config_json,updated_by) VALUES(?,'anti_raid',0,?,?) ON CONFLICT(guild_id,module_key) DO UPDATE SET config_json=excluded.config_json,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP").run(guildId,JSON.stringify(config),actorId),
   ()=>db.prepare("INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,'security.raid_config_changed',?)").run(guildId,actorId,JSON.stringify(config))
  );
  return config;
 }
 function setModule(guildId,moduleKey,enabled,actorId){
  if(!validId(guildId)||!validId(actorId))throw new TypeError('Invalid Discord ID.');
  if(!MODULES.includes(moduleKey))throw new TypeError('Unknown security module.');
  if(typeof enabled!=='boolean')throw new TypeError('Security module enabled state must be a boolean.');
  withAudit(
   ()=>db.prepare(`INSERT INTO guild_module_settings(guild_id,module_key,enabled,updated_by) VALUES(?,?,?,?) ON CONFLICT(guild_id,module_key) DO UPDATE SET enabled=excluded.enabled,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`).run(guildId,moduleKey,enabled?1:0,actorId),
   ()=>db.prepare("INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,'security.module_changed',?)").run(guildId,actorId,JSON.stringify({moduleKey,enabled:Boolean(enabled)}))
  );
 }
 function addWhitelist(guildId,subjectId,subjectType,moduleKey,actorId){
  if(!validId(guildId)||!validId(subjectId)||!validId(actorId))throw new TypeError('Invalid Discord ID.');
  if(!['user','role'].includes(subjectType))throw new TypeError('Whitelist subject must be a user or role.');
  if(moduleKey!=='all'&&!MODULES.includes(moduleKey))throw new TypeError('Unknown security module.');
  const result=withAudit(
   ()=>db.prepare('INSERT OR IGNORE INTO whitelist_entries(guild_id,subject_id,subject_type,module_key,added_by) VALUES(?,?,?,?,?)').run(guildId,subjectId,subjectType,moduleKey,actorId),
   ()=>{const inserted=db.prepare('SELECT changes() AS count').get().count;if(inserted)db.prepare("INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,'security.whitelist_added',?)").run(guildId,actorId,JSON.stringify({subjectId,subjectType,moduleKey}));}
  );
  return result.changes===1;
 }
 function removeWhitelist(guildId,subjectId,subjectType,moduleKey,actorId){
  if(!validId(guildId)||!validId(subjectId)||!validId(actorId))throw new TypeError('Invalid Discord ID.');
  if(!['user','role'].includes(subjectType))throw new TypeError('Whitelist subject must be a user or role.');
  if(moduleKey!=='all'&&!MODULES.includes(moduleKey))throw new TypeError('Unknown security module.');
  const result=withAudit(
   ()=>db.prepare('DELETE FROM whitelist_entries WHERE guild_id=? AND subject_id=? AND subject_type=? AND module_key=?').run(guildId,subjectId,subjectType,moduleKey),
   ()=>{const changed=db.prepare('SELECT changes() AS count').get().count;if(changed)db.prepare("INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,'security.whitelist_removed',?)").run(guildId,actorId,JSON.stringify({subjectId,subjectType,moduleKey}));}
  );
  return result.changes===1;
 }
 function isWhitelisted(guildId,userId,roleIds,moduleKey){
  if(!validId(guildId)||!MODULES.includes(moduleKey))return false;
  const ids=[...(validId(userId)?[userId]:[]),...(Array.isArray(roleIds)?roleIds.filter(validId):[])];
  if(!ids.length)return false;
  const marks=ids.map(()=>'?').join(',');
  return Boolean(db.prepare("SELECT 1 FROM whitelist_entries WHERE guild_id=? AND module_key IN (?, 'all') AND ((subject_type='user' AND subject_id=?) OR (subject_type='role' AND subject_id IN ("+marks+"))) LIMIT 1").get(guildId,moduleKey,userId||'',...ids));
 }
 function listWhitelist(guildId,{moduleKey='all',limit=25}={}){
  if(!validId(guildId))return [];
  if(moduleKey!=='all'&&!MODULES.includes(moduleKey))throw new TypeError('Unknown security module.');
  const safeLimit=Math.min(50,Math.max(1,Math.trunc(Number(limit)||25)));
  if(moduleKey==='all')return db.prepare('SELECT id,subject_id,subject_type,module_key,added_by,created_at FROM whitelist_entries WHERE guild_id=? ORDER BY id DESC LIMIT ?').all(guildId,safeLimit);
  return db.prepare("SELECT id,subject_id,subject_type,module_key,added_by,created_at FROM whitelist_entries WHERE guild_id=? AND module_key IN (?, 'all') ORDER BY id DESC LIMIT ?").all(guildId,moduleKey,safeLimit);
 }
 function addChannelWhitelist(guildId,channelId,moduleKey,actorId){
  if(!validId(guildId)||!validId(channelId)||!validId(actorId))throw new TypeError('Invalid Discord ID.');
  if(!['anti_spam','anti_link','anti_phishing','anti_mass_mention','anti_everyone','all'].includes(moduleKey))throw new TypeError('Channel whitelist is only supported for message-detection modules.');
  const result=withAudit(
   ()=>db.prepare('INSERT OR IGNORE INTO security_channel_whitelist(guild_id,channel_id,module_key,added_by) VALUES(?,?,?,?)').run(guildId,channelId,moduleKey,actorId),
   ()=>{const inserted=db.prepare('SELECT changes() AS count').get().count;if(inserted)db.prepare("INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,'security.channel_whitelist_added',?)").run(guildId,actorId,JSON.stringify({channelId,moduleKey}));}
  );
  return result.changes===1;
 }
 function removeChannelWhitelist(guildId,channelId,moduleKey,actorId){
  if(!validId(guildId)||!validId(channelId)||!validId(actorId))throw new TypeError('Invalid Discord ID.');
  if(!['anti_spam','anti_link','anti_phishing','anti_mass_mention','anti_everyone','all'].includes(moduleKey))throw new TypeError('Channel whitelist is only supported for message-detection modules.');
  const result=withAudit(
   ()=>db.prepare('DELETE FROM security_channel_whitelist WHERE guild_id=? AND channel_id=? AND module_key=?').run(guildId,channelId,moduleKey),
   ()=>{const changed=db.prepare('SELECT changes() AS count').get().count;if(changed)db.prepare("INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,'security.channel_whitelist_removed',?)").run(guildId,actorId,JSON.stringify({channelId,moduleKey}));}
  );
  return result.changes===1;
 }
 function isChannelWhitelisted(guildId,channelId,moduleKey){
  if(!validId(guildId)||!validId(channelId)||!['anti_spam','anti_link','anti_phishing','anti_mass_mention','anti_everyone'].includes(moduleKey))return false;
  return Boolean(db.prepare("SELECT 1 FROM security_channel_whitelist WHERE guild_id=? AND channel_id=? AND module_key IN (?, 'all') LIMIT 1").get(guildId,channelId,moduleKey));
 }
 function listChannelWhitelist(guildId,{moduleKey='all',limit=25}={}){
  if(!validId(guildId))return [];
  if(moduleKey!=='all'&&!['anti_spam','anti_link','anti_phishing','anti_mass_mention','anti_everyone'].includes(moduleKey))throw new TypeError('Channel whitelist is only supported for message-detection modules.');
  const safeLimit=Math.min(50,Math.max(1,Math.trunc(Number(limit)||25)));
  if(moduleKey==='all')return db.prepare('SELECT id,channel_id,module_key,added_by,created_at FROM security_channel_whitelist WHERE guild_id=? ORDER BY id DESC LIMIT ?').all(guildId,safeLimit);
  return db.prepare("SELECT id,channel_id,module_key,added_by,created_at FROM security_channel_whitelist WHERE guild_id=? AND module_key IN (?, 'all') ORDER BY id DESC LIMIT ?").all(guildId,moduleKey,safeLimit);
 }
 function recordIncident({guildId,type,severity='medium',actorId=null,details={}}){
  if(!validId(guildId))throw new TypeError('Invalid guild ID.');
  if(!SEVERITIES.has(severity))throw new TypeError('Invalid incident severity.');
  if(actorId!==null&&!validId(actorId))actorId=null;
  const incidentType=String(type||'unknown').replace(/[^a-zA-Z0-9_.-]/g,'_').slice(0,80);
  let safeDetails='{}';try{const serialized=JSON.stringify(details??{});safeDetails=serialized.length<=6000?(serialized||'{}'):JSON.stringify({truncated:true,originalLength:serialized.length,preview:serialized.slice(0,5600)});}catch{}
  const result=db.prepare('INSERT INTO security_incidents(guild_id,incident_type,severity,actor_id,details_json) VALUES(?,?,?,?,?)').run(guildId,incidentType,severity,actorId,safeDetails);
  return Number(result.lastInsertRowid);
 }
 function listIncidents(guildId,{status='open',limit=10}={}){
  if(!validId(guildId))return [];
  if(!['open','closed','all'].includes(status))throw new TypeError('Invalid incident status.');
  const safeLimit=Math.min(25,Math.max(1,Math.trunc(Number(limit)||10)));
  if(status==='all')return db.prepare('SELECT id,incident_type,severity,actor_id,details_json,status,created_at FROM security_incidents WHERE guild_id=? ORDER BY id DESC LIMIT ?').all(guildId,safeLimit);
  return db.prepare('SELECT id,incident_type,severity,actor_id,details_json,status,created_at FROM security_incidents WHERE guild_id=? AND status=? ORDER BY id DESC LIMIT ?').all(guildId,status,safeLimit);
 }
 function closeIncident(guildId,incidentId,actorId){
  if(!validId(guildId)||!validId(actorId)||!Number.isSafeInteger(Number(incidentId))||Number(incidentId)<1)return false;
  const result=withAudit(
   ()=>db.prepare("UPDATE security_incidents SET status='closed' WHERE guild_id=? AND id=? AND status='open'").run(guildId,Number(incidentId)),
   ()=>{const changed=db.prepare('SELECT changes() AS count').get().count;if(changed)db.prepare("INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,'security.incident_closed',?)").run(guildId,actorId,JSON.stringify({incidentId:Number(incidentId)}));}
  );
  return result.changes===1;
 }
 function getOverview(guildId){
  const enabled=db.prepare('SELECT module_key FROM guild_module_settings WHERE guild_id=? AND enabled=1 ORDER BY module_key').all(guildId).map(row=>row.module_key);
  const incidents=listIncidents(guildId,{status:'all',limit:10});
  return {modules:MODULES.map(key=>({key,enabled:enabled.includes(key)})),incidents};
 }
 return {isEnabled,setModule,addWhitelist,removeWhitelist,isWhitelisted,listWhitelist,addChannelWhitelist,removeChannelWhitelist,isChannelWhitelisted,listChannelWhitelist,getRaidConfig,setRaidConfig,getAltConfig,setAltConfig,getNukeConfig,setNukeConfig,recordIncident,listIncidents,closeIncident,getOverview,modules:MODULES};
}
