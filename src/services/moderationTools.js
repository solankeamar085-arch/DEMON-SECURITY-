import {recordAuditEvent} from './audit.js';
const ID=/^\d{17,20}$/;
export function createModerationToolsService(db){
 function getWarningThreshold(guildId){
  if(!ID.test(String(guildId)))throw new TypeError('Invalid guild ID.');
  return db.prepare('SELECT warning_threshold FROM moderation_settings WHERE guild_id=?').get(guildId)?.warning_threshold??3;
 }
 function setWarningThreshold(guildId,threshold,actorId){
  if(!ID.test(String(guildId))||!ID.test(String(actorId)))throw new TypeError('Invalid Discord ID.');
  if(!Number.isInteger(threshold)||threshold<1||threshold>25)throw new RangeError('Warning threshold must be between 1 and 25.');
  return db.transaction(() => {
   db.prepare(`INSERT INTO moderation_settings(guild_id,warning_threshold,updated_by) VALUES(?,?,?)
    ON CONFLICT(guild_id) DO UPDATE SET warning_threshold=excluded.warning_threshold,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`).run(guildId,threshold,actorId);
   recordAuditEvent(db,{guildId,actorId,eventType:'moderation.warning_threshold_changed',details:{threshold}});
   return threshold;
  })();
 }
 function countWarnings(guildId,targetId){
  if(!ID.test(String(guildId))||!ID.test(String(targetId)))return 0;
  return db.prepare("SELECT COUNT(*) AS count FROM moderation_cases WHERE guild_id=? AND target_id=? AND action='warn'").get(guildId,targetId).count;
 }
 function saveLockdown({guildId,channelId,everyoneRoleId,previousState,actorId}){
  for(const id of [guildId,channelId,everyoneRoleId,actorId])if(!ID.test(String(id)))throw new TypeError('Invalid Discord ID.');
  if(![-1,0,1].includes(previousState))throw new TypeError('Invalid previous permission state.');
  db.prepare('INSERT INTO channel_lockdowns(guild_id,channel_id,everyone_role_id,previous_send_messages,locked_by) VALUES(?,?,?,?,?)').run(guildId,channelId,everyoneRoleId,previousState,actorId);
 }
 function recordLockdownApplied(guildId,channelId,actorId,previousState){
  recordAuditEvent(db,{guildId,actorId,eventType:'moderation.channel_locked',details:{channelId,previousState}});
 }
 function discardLockdown(guildId,channelId){
  if(!ID.test(String(guildId))||!ID.test(String(channelId)))throw new TypeError('Invalid Discord ID.');
  return db.prepare('DELETE FROM channel_lockdowns WHERE guild_id=? AND channel_id=?').run(guildId,channelId).changes===1;
 }
 function getLockdown(guildId,channelId){
  if(!ID.test(String(guildId))||!ID.test(String(channelId)))return null;
  return db.prepare('SELECT everyone_role_id,previous_send_messages,locked_by FROM channel_lockdowns WHERE guild_id=? AND channel_id=?').get(guildId,channelId)||null;
 }
 function clearLockdown(guildId,channelId,actorId){
  if(!ID.test(String(guildId))||!ID.test(String(channelId))||!ID.test(String(actorId)))throw new TypeError('Invalid Discord ID.');
  return db.transaction(() => {
   const row=getLockdown(guildId,channelId);if(!row)return null;
   db.prepare('DELETE FROM channel_lockdowns WHERE guild_id=? AND channel_id=?').run(guildId,channelId);
   recordAuditEvent(db,{guildId,actorId,eventType:'moderation.channel_unlocked',details:{channelId,restoredState:row.previous_send_messages}});
   return row;
  })();
 }
 function listLockdowns(guildId){
  if(!ID.test(String(guildId)))return [];
  return db.prepare('SELECT channel_id,everyone_role_id,previous_send_messages,locked_by FROM channel_lockdowns WHERE guild_id=? ORDER BY channel_id').all(guildId);
 }
 return {getWarningThreshold,setWarningThreshold,countWarnings,saveLockdown,recordLockdownApplied,discardLockdown,getLockdown,clearLockdown,listLockdowns};
}
