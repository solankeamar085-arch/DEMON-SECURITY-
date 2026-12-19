import { sendGuildLog } from './logChannels.js';

const inviteCaches = new Map();
const memberQueues = new Map();

export function setInviteCache(guildId, snapshot) { inviteCaches.set(guildId, snapshot); }

export function resolveInviteUse(previous, current) {
  const changed = [];
  for (const invite of current.values()) {
    const old = previous.get(invite.code);
    if (old && invite.uses > old.uses) changed.push(invite);
  }
  if (changed.length === 1) return { type: 'invite', invite: changed[0] };
  if (changed.length > 1) return { type: 'ambiguous', invite: null };
  return { type: 'unknown', invite: null };
}

export function createInviteTrackingService(db) {
  function settings(guildId) {
    return db.prepare('SELECT * FROM invite_tracking_settings WHERE guild_id=?').get(guildId) || null;
  }
  function enable(guildId, actorId) {
    db.prepare(`INSERT INTO invite_tracking_settings (guild_id,enabled,updated_by) VALUES (?,1,?)
      ON CONFLICT(guild_id) DO UPDATE SET enabled=1,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`).run(guildId, actorId);
    return settings(guildId);
  }
  function disable(guildId, actorId) {
    return db.prepare('UPDATE invite_tracking_settings SET enabled=0,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE guild_id=?').run(actorId,guildId).changes > 0;
  }
  function recordJoin(v) {
    db.prepare('INSERT INTO invite_joins (guild_id,member_id,inviter_id,invite_code,source_type,invite_channel_id) VALUES (?,?,?,?,?,?)')
      .run(v.guildId,v.memberId,v.inviterId||null,v.inviteCode||null,v.sourceType,v.channelId||null);
  }
  function leaderboard(guildId, limit=10) {
    return db.prepare(`SELECT inviter_id,COUNT(*) AS uses FROM invite_joins
      WHERE guild_id=? AND inviter_id IS NOT NULL GROUP BY inviter_id ORDER BY uses DESC,inviter_id ASC LIMIT ?`).all(guildId,limit);
  }
  function userStats(guildId,userId) {
    return db.prepare('SELECT COUNT(*) AS total FROM invite_joins WHERE guild_id=? AND inviter_id=?').get(guildId,userId)?.total || 0;
  }
  function recent(guildId,limit=10) {
    return db.prepare('SELECT * FROM invite_joins WHERE guild_id=? ORDER BY join_id DESC LIMIT ?').all(guildId,limit);
  }
  return { settings, enable, disable, recordJoin, leaderboard, userStats, recent };
}

function toSnapshot(collection) {
  const map = new Map();
  for (const invite of collection.values()) {
    map.set(invite.code, {
      code: invite.code,
      uses: Number(invite.uses || 0),
      inviterId: invite.inviter?.id || null,
      channelId: invite.channel?.id || null
    });
  }
  return map;
}

async function fetchSnapshot(guild) {
  const invites = await guild.invites.fetch();
  return toSnapshot(invites);
}

async function warmGuild(client, guild) {
  const cfg = createInviteTrackingService(client.database).settings(guild.id);
  if (!cfg?.enabled) return;
  try {
    const snapshot = await fetchSnapshot(guild);
    let vanityUses = null;
    if (guild.vanityURLCode) {
      const vanity = await guild.fetchVanityData().catch(() => null);
      vanityUses = vanity?.uses ?? null;
    }
    inviteCaches.set(guild.id, { invites: snapshot, vanityUses });
  } catch (error) {
    client.logger?.warn('Invite cache could not be initialized; invite attribution may be unknown until refreshed.', { guildId: guild.id, error: error.message });
  }
}

export async function initializeInviteTracking(client) {
  await Promise.all(client.guilds.cache.map(guild => warmGuild(client,guild)));
}

async function processMemberJoin(member, client) {
  const guild=member.guild,svc=createInviteTrackingService(client.database),cfg=svc.settings(guild.id);
  if(!cfg?.enabled)return;
  const prior=memberQueues.get(guild.id)||Promise.resolve();
  const next=prior.catch(()=>{}).then(async()=>{
    const previous=inviteCaches.get(guild.id)||{invites:new Map(),vanityUses:null};
    let current;
    try { current=await fetchSnapshot(guild); }
    catch(error) {
      svc.recordJoin({guildId:guild.id,memberId:member.id,sourceType:'unknown'});
      await sendGuildLog(client,guild.id,'members',{content:'📥 <@'+member.id+'> joined. Invite source could not be determined (invite permissions/cache unavailable).',allowedMentions:{parse:[]}});
      client.logger?.warn('Invite usage fetch failed',{guildId:guild.id,error:error.message});
      return;
    }
    const found=resolveInviteUse(previous.invites,current);
    let sourceType=found.type,inviterId=null,inviteCode=null,channelId=null;
    if(found.type==='invite'&&found.invite){inviterId=found.invite.inviterId;inviteCode=found.invite.code;channelId=found.invite.channelId;if(!inviterId)sourceType='unknown';}
    let vanityUses=null;
    if(guild.vanityURLCode){
      const vanity=await guild.fetchVanityData().catch(()=>null);
      vanityUses=vanity?.uses??null;
      if(found.type==='unknown'&&previous.vanityUses!==null&&vanityUses!==null&&vanityUses>previous.vanityUses)sourceType='vanity';
    }
    inviteCaches.set(guild.id,{invites:current,vanityUses});
    svc.recordJoin({guildId:guild.id,memberId:member.id,inviterId,inviteCode,sourceType,channelId});
    const detail=sourceType==='invite'?' invited by <@'+inviterId+'> (code `'+inviteCode+'`)':sourceType==='vanity'?' joined through the server vanity invite':sourceType==='ambiguous'?' joined; multiple invite codes changed, so attribution is ambiguous':' joined; invite source unknown';
    await sendGuildLog(client,guild.id,'members',{content:'📥 <@'+member.id+'>'+detail+'.',allowedMentions:{parse:sourceType==='invite'?['users']:[]}});
  });
  memberQueues.set(guild.id,next);
  try{await next;}finally{if(memberQueues.get(guild.id)===next)memberQueues.delete(guild.id);}
}

export function registerInviteTracking(client) {
  client.on('guildMemberAdd',member=>{
    processMemberJoin(member,client).catch(error=>client.logger?.error('Invite tracking join handler failed',{guildId:member.guild.id,error:error.message}));
  });
  client.on('inviteCreate',invite=>{
    const cached=inviteCaches.get(invite.guild.id);if(!cached)return;
    cached.invites.set(invite.code,{code:invite.code,uses:Number(invite.uses||0),inviterId:invite.inviter?.id||null,channelId:invite.channel?.id||null});
  });
  client.on('inviteDelete',invite=>{
    const cached=inviteCaches.get(invite.guild.id);if(cached)cached.invites.delete(invite.code);
  });
  client.on('guildDelete',guild=>inviteCaches.delete(guild.id));
}
