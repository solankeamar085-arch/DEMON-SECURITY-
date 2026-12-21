import { PermissionsBitField } from 'discord.js';
import { isSelfAssignableRole } from './rolePanels.js';
import { sendGuildLog } from './logChannels.js';

const timers = new WeakMap();

export function createTemporaryRoleService(db) {
  function add({guildId,userId,roleId,expiresAt,actorId,reason}) {
    return db.transaction(() => {
      const existing=db.prepare("SELECT temporary_role_id FROM temporary_roles WHERE guild_id=? AND user_id=? AND role_id=? AND status='active' LIMIT 1")
        .get(guildId,userId,roleId);
      if(existing) {
        const error=new Error('An active temporary assignment already exists.');
        error.code='TEMP_ROLE_ALREADY_ACTIVE';
        throw error;
      }
      const result=db.prepare(`INSERT INTO temporary_roles (guild_id,user_id,role_id,expires_at,assigned_by,reason,status)
        VALUES (?,?,?,?,?,?,'active')`).run(guildId,userId,roleId,expiresAt,actorId,reason||'Temporary role');
      return db.prepare('SELECT * FROM temporary_roles WHERE temporary_role_id=?').get(Number(result.lastInsertRowid));
    })();
  }
  function hasActive(guildId,userId,roleId) { return Boolean(db.prepare("SELECT 1 FROM temporary_roles WHERE guild_id=? AND user_id=? AND role_id=? AND status='active'").get(guildId,userId,roleId)); }
  function cancel(guildId,userId,roleId) {
    return db.prepare(`UPDATE temporary_roles SET status='cancelled',updated_at=CURRENT_TIMESTAMP
      WHERE guild_id=? AND user_id=? AND role_id=? AND status='active'`).run(guildId,userId,roleId).changes;
  }
  function list(guildId,limit=20) {
    return db.prepare(`SELECT * FROM temporary_roles WHERE guild_id=? AND status='active'
      ORDER BY expires_at ASC LIMIT ?`).all(guildId,limit);
  }
  function due(now=Date.now()) {
    return db.prepare(`SELECT * FROM temporary_roles WHERE status='active' AND expires_at<=? ORDER BY expires_at ASC LIMIT 100`).all(now);
  }
  function nextExpiry() {
    return db.prepare("SELECT MIN(expires_at) AS next FROM temporary_roles WHERE status='active'").get()?.next ?? null;
  }
  function markExpired(id) {
    return db.prepare("UPDATE temporary_roles SET status='expired',updated_at=CURRENT_TIMESTAMP WHERE temporary_role_id=? AND status='active'").run(id).changes;
  }
  return {add,cancel,list,due,nextExpiry,markExpired,hasActive};
}

export async function expireDue(client) {
  const svc=createTemporaryRoleService(client.database);
  for(const item of svc.due()) {
    try {
      const guild=client.guilds.cache.get(item.guild_id)||await client.guilds.fetch(item.guild_id);
      let member=null,role=null;
      try {
        member=await guild.members.fetch(item.user_id);
      } catch(error) {
        if(error?.code!==10007)throw error;
      }
      try {
        role=await guild.roles.fetch(item.role_id);
      } catch(error) {
        if(error?.code!==10011)throw error;
      }
      if(member&&role&&member.roles.cache.has(item.role_id)) {
        const bot=await guild.members.fetchMe();
        if(!bot.permissions.has(PermissionsBitField.Flags.ManageRoles)||role.position>=bot.roles.highest.position) {
          client.logger?.warn('Temporary role expiry blocked by bot permissions or hierarchy',{guildId:item.guild_id,roleId:item.role_id});
          continue;
        }
        await member.roles.remove(role,'DEMON temporary role expired');
      }
      // A missing member or deleted role is a terminal cleanup state. A
      // transient Discord/API error above leaves the assignment active to retry.
      svc.markExpired(item.temporary_role_id);
      try {
        const delivered=await sendGuildLog(client,item.guild_id,'roles',{content:'⏱️ Temporary role <@&'+item.role_id+'> expired for <@'+item.user_id+'>.',allowedMentions:{parse:[]}});
        if(!delivered)client.logger?.warn('Temporary role expired but role log was not delivered',{guildId:item.guild_id,roleId:item.role_id});
      } catch(error) {
        client.logger?.warn('Temporary role expired but role log delivery failed',{guildId:item.guild_id,roleId:item.role_id,error:error.message});
      }
    } catch(error) {
      client.logger?.warn('Temporary role expiry remains active and will retry',{guildId:item.guild_id,roleId:item.role_id,error:error.message});
    }
  }
}

export function temporaryRoleExpiryDelay(next, now=Date.now()) {
  if(next===null)return null;
  return next<=now?60_000:Math.max(1000,Math.min(2147483000,next-now));
}

export function scheduleTemporaryRoleExpiry(client) {
  const previous=timers.get(client);
  if(previous)clearTimeout(previous);
  const svc=createTemporaryRoleService(client.database);
  const next=svc.nextExpiry();
  if(next===null)return;
  // Keep overdue assignments on a bounded retry interval when a guild, member, or permission is unavailable.
  const delay=temporaryRoleExpiryDelay(next);
  const timer=setTimeout(async()=>{
    try {
      await expireDue(client);
    } catch(error) {
      client.logger?.error('Temporary role expiry worker could not load due assignments',{error:error.message});
    }
    try {
      scheduleTemporaryRoleExpiry(client);
    } catch(error) {
      client.logger?.error('Temporary role expiry scheduler failed; retrying in one minute',{error:error.message});
      const retry=setTimeout(()=>{
        try { scheduleTemporaryRoleExpiry(client); }
        catch(retryError) { client.logger?.error('Temporary role expiry scheduler retry failed',{error:retryError.message}); }
      },60_000);
      retry.unref?.();
      timers.set(client,retry);
    }
  },delay);
  timer.unref?.();
  timers.set(client,timer);
}

export async function resumeTemporaryRoles(client) {
  try { await expireDue(client); }
  catch(error) { client.logger?.error('Temporary role startup recovery failed; active assignments remain saved',{error:error.message}); }
  try { scheduleTemporaryRoleExpiry(client); }
  catch(error) {
    client.logger?.error('Temporary role startup scheduler failed; retrying in one minute',{error:error.message});
    const retry=setTimeout(()=>{
      try { scheduleTemporaryRoleExpiry(client); }
      catch(retryError) { client.logger?.error('Temporary role startup scheduler retry failed',{error:retryError.message}); }
    },60_000);
    retry.unref?.();
    timers.set(client,retry);
  }
}
