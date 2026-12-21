import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { sendGuildLog } from './logChannels.js';
import { createRoleService } from './roles.js';
import { validateVerificationLogChannel } from './verificationSafety.js';

export function createRulesVerificationService(db) {
  const getRules = guildId => db.prepare('SELECT * FROM rules_panels WHERE guild_id=?').get(guildId) || null;
  const saveRules = v => {
    const previous = getRules(v.guildId);
    db.prepare(`INSERT INTO rules_panels (guild_id,channel_id,title,description,banner_url,updated_by)
      VALUES (?,?,?,?,?,?) ON CONFLICT(guild_id) DO UPDATE SET channel_id=excluded.channel_id,title=excluded.title,
      description=excluded.description,banner_url=excluded.banner_url,panel_message_id=NULL,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`)
      .run(v.guildId,v.channelId,v.title,v.description,v.bannerUrl||null,v.actorId);
    if (previous && (previous.title !== v.title || previous.description !== v.description)) {
      db.prepare('DELETE FROM rules_acceptances WHERE guild_id=?').run(v.guildId);
    }
    return getRules(v.guildId);
  };
  const setRulesPanelMessage = (guildId,messageId) => db.prepare('UPDATE rules_panels SET panel_message_id=? WHERE guild_id=?').run(messageId,guildId).changes>0;\n  const getVerification = guildId => db.prepare('SELECT * FROM verification_settings WHERE guild_id=?').get(guildId) || null;
  const saveVerification = v => {
    db.prepare(`INSERT INTO verification_settings (guild_id,channel_id,verified_role_id,unverified_role_id,log_channel_id,message,banner_url,enabled,updated_by)
      VALUES (?,?,?,?,?,?,?,0,?) ON CONFLICT(guild_id) DO UPDATE SET channel_id=excluded.channel_id,verified_role_id=excluded.verified_role_id,
      unverified_role_id=excluded.unverified_role_id,log_channel_id=excluded.log_channel_id,message=excluded.message,banner_url=excluded.banner_url,
      updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`)
      .run(v.guildId,v.channelId,v.verifiedRoleId,v.unverifiedRoleId||null,v.logChannelId||null,v.message,v.bannerUrl||null,v.actorId);
    return getVerification(v.guildId);
  };
  const setVerificationPanelMessage = (guildId,messageId) => db.prepare('UPDATE verification_settings SET panel_message_id=? WHERE guild_id=?').run(messageId,guildId).changes>0;\n  const setVerificationEnabled = (guildId, enabled, actorId) => db.prepare('UPDATE verification_settings SET enabled=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE guild_id=?').run(enabled?1:0,actorId,guildId).changes>0;
  const hasAcceptedRules = (guildId,userId) => !!db.prepare('SELECT 1 FROM rules_acceptances WHERE guild_id=? AND user_id=?').get(guildId,userId);
  const acceptRules = (guildId,userId) => db.prepare('INSERT OR IGNORE INTO rules_acceptances (guild_id,user_id) VALUES (?,?)').run(guildId,userId).changes>0;
  const isVerified = (guildId,userId) => !!db.prepare('SELECT 1 FROM verification_records WHERE guild_id=? AND user_id=?').get(guildId,userId);
  const recordVerified = (guildId,userId) => db.prepare('INSERT OR IGNORE INTO verification_records (guild_id,user_id) VALUES (?,?)').run(guildId,userId).changes>0;
  return {getRules,saveRules,setRulesPanelMessage,getVerification,saveVerification,setVerificationPanelMessage,setVerificationEnabled,hasAcceptedRules,acceptRules,isVerified,recordVerified};
}

function imageAttachment(i,name) {
  const a=i.options.getAttachment(name);
  if(!a)return null;
  if(!/^image\//i.test(a.contentType||'')||!/^https:\/\//i.test(a.url))throw new TypeError('Upload a valid image file.');
  if(a.size>8*1024*1024)throw new TypeError('Banner must be 8 MB or smaller.');
  return a.url;
}
export function buildRulesPanel(row,guildName) {
  const e=new EmbedBuilder().setColor(0x9f1239).setTitle(row.title).setDescription(row.description).setFooter({text:guildName+' • Read the rules before continuing'});
  if(row.banner_url)e.setImage(row.banner_url);
  return {embeds:[e],components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:rules:accept').setLabel('I Agree').setStyle(ButtonStyle.Danger))],allowedMentions:{parse:[]}};
}
export function buildVerificationPanel(row,guildName) {
  const e=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Server Verification').setDescription(row.message||'Press the button below to receive your verified role.').setFooter({text:guildName});
  if(row.banner_url)e.setImage(row.banner_url);
  return {embeds:[e],components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('demon:verify:complete').setLabel('Verify').setStyle(ButtonStyle.Success).setEmoji('✅'))],allowedMentions:{parse:[]}};
}

export async function handleVerificationMemberJoin(member,client) {
  if (!member?.guild || member.user?.bot) return false;
  const guildId=member.guild.id;
  try {
    const service=createRulesVerificationService(client.database);
    const cfg=service.getVerification(guildId);
    if (!cfg?.enabled) return false;
    const returningVerified=service.isVerified(guildId,member.id);
    const roleId=returningVerified?cfg.verified_role_id:cfg.unverified_role_id;
    if (!roleId || member.roles.cache.has(roleId)) return false;
    const [role,bot]=await Promise.all([
      member.guild.roles.fetch(roleId),
      member.guild.members.fetchMe()
    ]);
    const roleService=createRoleService(client.database);
    if (!role || role.guild?.id!==guildId || role.managed || role.id===guildId ||
        role.position>=bot.roles.highest.position ||
        !bot.permissions.has(PermissionsBitField.Flags.ManageRoles) ||
        roleService.isRoleProtected(guildId,role.id)) {
      client.logger?.warn?.('Verification join role assignment skipped: role is unavailable or not manageable',{guildId,userId:member.id,roleId});
      return false;
    }
    await member.roles.add(role,returningVerified?'Restore previous DEMON verification on rejoin':'Assign DEMON unverified role on join');
    return true;
  } catch(error) {
    client.logger?.warn?.('Verification join role assignment failed',{guildId,userId:member.id,error:error.message});
    return false;
  }
}

export async function handleRulesVerificationButton(i,client) {
  if(!i.isButton()||!['demon:rules:accept','demon:verify:complete'].includes(i.customId))return false;
  if(!i.inGuild()){await i.reply({content:'This button only works inside its server.',ephemeral:true});return true;}
  const svc=createRulesVerificationService(client.database);
  if(i.customId==='demon:rules:accept'){
    const rules=svc.getRules(i.guildId);
    if(!rules||rules.channel_id!==i.channelId||!rules.panel_message_id||rules.panel_message_id!==i.message?.id){await i.reply({content:'This rules panel is no longer active. Please use the latest published rules panel.',ephemeral:true});return true;}
    const fresh=svc.acceptRules(i.guildId,i.user.id);
    await i.reply({content:fresh?'Rules accepted. You can continue to verification.':'You have already accepted these rules.',ephemeral:true});
    return true;
  }
  const cfg=svc.getVerification(i.guildId);
  if(!cfg||!cfg.enabled||cfg.channel_id!==i.channelId||!cfg.panel_message_id||cfg.panel_message_id!==i.message?.id){await i.reply({content:'This verification panel is no longer active. Please use the latest published panel.',ephemeral:true});return true;}
  const rules=svc.getRules(i.guildId);
  if(rules&&!svc.hasAcceptedRules(i.guildId,i.user.id)){await i.reply({content:'Please read and accept the server rules first.',ephemeral:true});return true;}
  await i.deferReply({ephemeral:true});
  let member;
  try { member=await i.guild.members.fetch(i.user.id); }
  catch(error) {
    client.logger?.warn?.('Verification member lookup failed',{guildId:i.guildId,userId:i.user.id,error:error.message});
    await i.editReply(error.code===10007?'Could not find your server membership.':'Could not check your membership right now. Please try again.');
    return true;
  }
  let role,bot,roleService;
  try {
    [role,bot]=await Promise.all([
      i.guild.roles.fetch(cfg.verified_role_id),
      i.guild.members.fetchMe()
    ]);
    roleService=createRoleService(client.database);
    if(!role||role.guild?.id!==i.guildId||role.managed||role.id===i.guild.id||
       roleService.isRoleProtected(i.guildId,role.id)||
       !bot.permissions.has(PermissionsBitField.Flags.ManageRoles)||
       role.position>=bot.roles.highest.position) {
      await i.editReply('Verification role is unavailable or cannot be managed. Ask an administrator to check role hierarchy and Manage Roles.');
      return true;
    }
  } catch(error) {
    client.logger?.warn?.('Verification preflight failed',{guildId:i.guildId,userId:i.user.id,error:error.message});
    await i.editReply('DEMON could not validate the verification role and permissions right now. Please try again or contact a server administrator.');
    return true;
  }
  if(member.roles.cache.has(cfg.verified_role_id)){
    try { svc.recordVerified(i.guildId,i.user.id); }
    catch(error) {
      client.logger?.error?.('Existing verification record could not be saved',{guildId:i.guildId,userId:i.user.id,error:error.message});
      await i.editReply('Your verified role is present, but DEMON could not save the verification record. Please contact a server administrator.');
      return true;
    }
    await i.editReply('You are already verified.');
    return true;
  }
  try{
    await member.roles.add(role,'DEMON server verification');
    try { svc.recordVerified(i.guildId,i.user.id); }
    catch(recordError) {
      try {
        await member.roles.remove(role,'Rollback: DEMON could not save verification record');
        client.logger?.error?.('Verification record save failed; verified role assignment was rolled back',{guildId:i.guildId,userId:i.user.id,error:recordError.message});
        await i.editReply('Verification could not be saved. Please try again.');
      } catch(rollbackError) {
        client.logger?.error?.('Verification record save and role rollback both failed; manual review required',{guildId:i.guildId,userId:i.user.id,recordError:recordError.message,rollbackError:rollbackError.message});
        await i.editReply('Your verified role may have been assigned, but DEMON could not save the verification record or safely roll back the role. Please contact a server administrator.');
      }
      return true;
    }
    if(cfg.unverified_role_id&&cfg.unverified_role_id!==role.id){
      const pending=await i.guild.roles.fetch(cfg.unverified_role_id).catch(()=>null);
      if(pending&&!pending.managed&&pending.position<bot.roles.highest.position&&!roleService.isRoleProtected(i.guildId,pending.id)){
        try{await member.roles.remove(pending,'DEMON verification completed');}
        catch(error){client.logger?.warn?.('Unverified role removal failed after successful verification',{guildId:i.guildId,userId:i.user.id,roleId:pending.id,error:error.message});}
      }
    }
    await i.editReply('Verification complete. Welcome to the server!');
    if(cfg.log_channel_id){
      const logValidation=await validateVerificationLogChannel(i.guild,cfg.log_channel_id);
      if(logValidation.ok){
        await logValidation.channel.send({content:'✅ <@'+i.user.id+'> completed server verification.',allowedMentions:{users:[i.user.id]}})
          .catch(error=>client.logger?.warn?.('Verification log delivery failed',{guildId:i.guildId,error:error.message}));
      }else{
        client.logger?.warn?.('Verification log delivery skipped',{guildId:i.guildId,reason:logValidation.reason});
      }
    }
    void sendGuildLog(client,i.guildId,'members',{content:'✅ <@'+i.user.id+'> completed verification.',allowedMentions:{users:[i.user.id]}});
  }catch(error){await i.editReply('Could not assign the verification role. Check DEMON role hierarchy and permissions.');}
  return true;
}
export { imageAttachment };
