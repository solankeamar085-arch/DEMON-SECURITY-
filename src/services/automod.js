const ID=/^\d{17,20}$/;
export const AUTOMOD_FILTERS=['invite_links','external_links','mass_mentions','caps','repeated_text'];
const DEFAULT_FILTERS={invite_links:true,external_links:false,mass_mentions:true,caps:false,repeated_text:true};
const valid=v=>ID.test(String(v??''));
export function createAutoModService(db){
 function ensure(guildId,actorId){
  if(!valid(guildId)||!valid(actorId))throw new TypeError('Invalid Discord ID.');
  db.prepare("INSERT OR IGNORE INTO automod_settings(guild_id,enabled,filters_json,updated_by) VALUES(?,0,?,?)").run(guildId,JSON.stringify(DEFAULT_FILTERS),actorId);
 }
 function getSettings(guildId){
  if(!valid(guildId))return null;
  const row=db.prepare('SELECT enabled,filters_json,updated_at FROM automod_settings WHERE guild_id=?').get(guildId);
  let filters={...DEFAULT_FILTERS};try{filters={...filters,...JSON.parse(row?.filters_json||'{}')}}catch{}
  return {enabled:Boolean(row?.enabled),filters};
 }
 function setEnabled(guildId,enabled,actorId){
  ensure(guildId,actorId);
  db.prepare('UPDATE automod_settings SET enabled=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE guild_id=?').run(enabled?1:0,actorId,guildId);
  db.prepare('INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,?,?)').run(guildId,actorId,'automod.enabled_changed',JSON.stringify({enabled:Boolean(enabled)}));
  return getSettings(guildId);
 }
 function setFilter(guildId,filter,enabled,actorId){
  ensure(guildId,actorId);
  if(!AUTOMOD_FILTERS.includes(filter))throw new TypeError('Unknown AutoMod filter.');const settings=getSettings(guildId);settings.filters[filter]=Boolean(enabled);
  db.prepare('UPDATE automod_settings SET filters_json=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE guild_id=?').run(JSON.stringify(settings.filters),actorId,guildId);
  db.prepare('INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,?,?)').run(guildId,actorId,'automod.filter_changed',JSON.stringify({filter,enabled:Boolean(enabled)}));
  return getSettings(guildId);
 }
 function addExemption(guildId,type,subjectId,actorId){
  if(!valid(guildId)||!valid(subjectId)||!valid(actorId))throw new TypeError('Invalid Discord ID.');
  if(!['user','role','channel'].includes(type))throw new TypeError('Invalid exemption type.');
  const result=db.prepare('INSERT OR IGNORE INTO automod_exemptions(guild_id,subject_type,subject_id,created_by) VALUES(?,?,?,?)').run(guildId,type,subjectId,actorId);
  if(result.changes)db.prepare('INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,?,?)').run(guildId,actorId,'automod.exemption_added',JSON.stringify({type,subjectId}));
  return result.changes===1;
 }
 function removeExemption(guildId,type,subjectId,actorId){
  if(!valid(guildId)||!valid(subjectId)||!valid(actorId))throw new TypeError('Invalid Discord ID.');
  if(!['user','role','channel'].includes(type))throw new TypeError('Invalid exemption type.');
  const result=db.prepare('DELETE FROM automod_exemptions WHERE guild_id=? AND subject_type=? AND subject_id=?').run(guildId,type,subjectId);
  if(result.changes)db.prepare('INSERT INTO audit_events(guild_id,actor_id,event_type,details_json) VALUES(?,?,?,?)').run(guildId,actorId,'automod.exemption_removed',JSON.stringify({type,subjectId}));
  return result.changes===1;
 }
 function isExempt(guildId,{userId,channelId,roleIds=[]}={}){
  if(!valid(guildId))return false;
  if(valid(userId)&&db.prepare("SELECT 1 FROM automod_exemptions WHERE guild_id=? AND subject_type='user' AND subject_id=?").get(guildId,userId))return true;
  if(valid(channelId)&&db.prepare("SELECT 1 FROM automod_exemptions WHERE guild_id=? AND subject_type='channel' AND subject_id=?").get(guildId,channelId))return true;
  return roleIds.some(id=>valid(id)&&db.prepare("SELECT 1 FROM automod_exemptions WHERE guild_id=? AND subject_type='role' AND subject_id=?").get(guildId,id));
 }
 function listExemptions(guildId){if(!valid(guildId))return [];return db.prepare('SELECT subject_type,subject_id FROM automod_exemptions WHERE guild_id=? ORDER BY subject_type,subject_id').all(guildId);}
 return {getSettings,setEnabled,setFilter,addExemption,removeExemption,isExempt,listExemptions,filters:AUTOMOD_FILTERS};
}
