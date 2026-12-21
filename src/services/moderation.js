import { recordAuditEvent } from './audit.js';
const ACTIONS = new Set(['ban','unban','kick','warn','timeout','untimeout','purge','quarantine']);
export function createModerationService(db) {
  const insertCase = db.transaction(({guildId,action,targetId,moderatorId,reason,expiresAt=null}) => {
    const row=db.prepare('SELECT COALESCE(MAX(case_number),0)+1 AS next FROM moderation_cases WHERE guild_id=?').get(guildId);
    const caseNumber=row.next;
    db.prepare('INSERT INTO moderation_cases (guild_id,case_number,action,target_id,moderator_id,reason,expires_at) VALUES (?,?,?,?,?,?,?)').run(guildId,caseNumber,action,targetId,moderatorId,reason,expiresAt);
    recordAuditEvent(db,{guildId,actorId:moderatorId,eventType:`moderation.${action}`,details:{caseNumber,targetId,reason,expiresAt}});
    return caseNumber;
  });
  function normalizeCaseData(data) {
    for(const key of ['guildId','targetId','moderatorId']) if(!/^\d{17,20}$/.test(String(data[key]??''))) throw new TypeError('Invalid Discord ID supplied to moderation service.');
    if(!ACTIONS.has(data.action)) throw new TypeError('Invalid moderation action.');
    const reason=String(data.reason||'No reason provided').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,500)||'No reason provided';
    return {...data,reason};
  }
  const insertPendingCase = db.transaction((data) => {
    const row=db.prepare('SELECT COALESCE(MAX(case_number),0)+1 AS next FROM moderation_cases WHERE guild_id=?').get(data.guildId);
    const caseNumber=row.next;
    db.prepare("INSERT INTO moderation_cases (guild_id,case_number,action,target_id,moderator_id,reason,expires_at,status) VALUES (?,?,?,?,?,?,?,'pending')").run(data.guildId,caseNumber,data.action,data.targetId,data.moderatorId,data.reason,data.expiresAt??null);
    recordAuditEvent(db,{guildId:data.guildId,actorId:data.moderatorId,eventType:'moderation.action_pending',details:{caseNumber,action:data.action,targetId:data.targetId,reason:data.reason}});
    return caseNumber;
  });
  function beginCase(data) { return insertPendingCase(normalizeCaseData(data)); }
  const finishPendingCase = db.transaction((guildId,caseNumber,actorId,status,details={}) => {
    if(!['active','failed'].includes(status)) throw new TypeError('Invalid moderation case status.');
    const result=db.prepare("UPDATE moderation_cases SET status=? WHERE guild_id=? AND case_number=? AND status='pending'").run(status,guildId,caseNumber);
    if(result.changes!==1) return false;
    recordAuditEvent(db,{guildId,actorId,eventType:status==='active'?'moderation.action_completed':'moderation.action_failed',details:{caseNumber,status,...details}});
    return true;
  });
  function completeCase(guildId,caseNumber,actorId) {
    if(!/^\d{17,20}$/.test(String(guildId))||!/^\d{17,20}$/.test(String(actorId))||!Number.isSafeInteger(Number(caseNumber))||Number(caseNumber)<1) throw new TypeError('Invalid moderation case reference.');
    return finishPendingCase(guildId,Number(caseNumber),actorId,'active');
  }
  function failCase(guildId,caseNumber,actorId,errorCode=null) {
    if(!/^\d{17,20}$/.test(String(guildId))||!/^\d{17,20}$/.test(String(actorId))||!Number.isSafeInteger(Number(caseNumber))||Number(caseNumber)<1) throw new TypeError('Invalid moderation case reference.');
    return finishPendingCase(guildId,Number(caseNumber),actorId,'failed',{errorCode:errorCode===null?null:String(errorCode).slice(0,40)});
  }
  function reviewPendingCase(guildId,caseNumber,actorId,outcome,note='') {
    if(!/^\\d{17,20}$/.test(String(guildId))||!/^\\d{17,20}$/.test(String(actorId))||!Number.isSafeInteger(Number(caseNumber))||Number(caseNumber)<1) throw new TypeError('Invalid moderation case reference.');
    if(!['applied','not_applied'].includes(outcome)) throw new TypeError('Review outcome must be applied or not_applied.');
    const reviewNote=String(note??'').replace(/[\\u0000-\\u001f\\u007f]/g,' ').trim().slice(0,300);
    return db.transaction(()=>{
      const status=outcome==='applied'?'active':'failed';
      const result=db.prepare("UPDATE moderation_cases SET status=? WHERE guild_id=? AND case_number=? AND status='pending'").run(status,guildId,Number(caseNumber));
      if(result.changes!==1)return false;
      recordAuditEvent(db,{guildId,actorId,eventType:'moderation.action_reviewed',details:{caseNumber:Number(caseNumber),outcome,status,reviewNote,reviewedManually:true}});
      return true;
    })();
  }
  function addCase(data) { return insertCase(normalizeCaseData(data)); }
  function getCase(guildId,caseNumber) {
    if(!/^\d{17,20}$/.test(String(guildId))||!Number.isSafeInteger(Number(caseNumber))||Number(caseNumber)<1) return null;
    return db.prepare('SELECT case_number,action,target_id,moderator_id,reason,expires_at,status,created_at FROM moderation_cases WHERE guild_id=? AND case_number=?').get(guildId,Number(caseNumber))||null;
  }
  function listCases(guildId,targetId,limit=10) {
    if(!/^\d{17,20}$/.test(String(guildId))||!/^\d{17,20}$/.test(String(targetId))) return [];
    return db.prepare('SELECT case_number,action,target_id,moderator_id,reason,expires_at,status,created_at FROM moderation_cases WHERE guild_id=? AND target_id=? ORDER BY case_number DESC LIMIT ?').all(guildId,targetId,Math.min(25,Math.max(1,Number(limit)||10)));
  }
  function getWarnings(guildId,targetId) {
    if(!/^\d{17,20}$/.test(String(guildId))||!/^\d{17,20}$/.test(String(targetId))) return [];
    return db.prepare("SELECT case_number,reason,moderator_id,created_at FROM moderation_cases WHERE guild_id=? AND target_id=? AND action='warn' ORDER BY case_number DESC LIMIT 25").all(guildId,targetId);
  }
  function listRecentCases(guildId,limit=10) {
    if(!/^\d{17,20}$/.test(String(guildId))) return [];
    return db.prepare('SELECT case_number,action,target_id,moderator_id,reason,expires_at,status,created_at FROM moderation_cases WHERE guild_id=? ORDER BY case_number DESC LIMIT ?').all(guildId,Math.min(25,Math.max(1,Number(limit)||10)));
  }
  function listPendingCases(guildId,limit=25) {
    if(!/^\d{17,20}$/.test(String(guildId))) return [];
    return db.prepare("SELECT case_number,action,target_id,moderator_id,reason,expires_at,status,created_at FROM moderation_cases WHERE guild_id=? AND status='pending' ORDER BY case_number DESC LIMIT ?").all(guildId,Math.min(25,Math.max(1,Number(limit)||25)));
  }
  return {addCase,beginCase,completeCase,failCase,reviewPendingCase,getCase,listCases,getWarnings,listRecentCases,listPendingCases};
}
