import {SlashCommandBuilder,PermissionsBitField} from 'discord.js';
import {createTemporaryRoleService,scheduleTemporaryRoleExpiry} from '../../services/temporaryRoles.js';
import {isSelfAssignableRole,canManageRoleTarget} from '../../services/rolePanels.js';
import {buildTemporaryRoleSetupPanel} from '../../services/temporaryRoleSetupPanel.js';
import {sendGuildLog} from '../../services/logChannels.js';
const manage=PermissionsBitField.Flags.ManageRoles;
async function logRoleAction(client,guildId,content){
 try {
  const delivered=await sendGuildLog(client,guildId,'roles',{content,allowedMentions:{parse:[]}});
  if(!delivered)client.logger?.warn('Temporary role action completed but role log was not delivered',{guildId});
 } catch(error) {
  client.logger?.warn('Temporary role action completed but role log delivery failed',{guildId,error:error.message});
 }
}
export default {
 category:'roles',
 data:new SlashCommandBuilder().setName('temprole').setDescription('Assign roles that automatically expire.')
  .addSubcommand(s=>s.setName('setup').setDescription('Open the independent TemporaryRole Control Center.'))
  .addSubcommand(s=>s.setName('add').setDescription('Give a member a role for a limited time.')
   .addUserOption(o=>o.setName('member').setDescription('Member receiving the role').setRequired(true))
   .addRoleOption(o=>o.setName('role').setDescription('Temporary role').setRequired(true))
   .addIntegerOption(o=>o.setName('minutes').setDescription('Duration in minutes (1–43200)').setRequired(true).setMinValue(1).setMaxValue(43200))
   .addStringOption(o=>o.setName('reason').setDescription('Reason').setMaxLength(300)))
  .addSubcommand(s=>s.setName('remove').setDescription('Remove a temporary role now.')
   .addUserOption(o=>o.setName('member').setDescription('Member').setRequired(true))
   .addRoleOption(o=>o.setName('role').setDescription('Role to remove').setRequired(true)))
  .addSubcommand(s=>s.setName('list').setDescription('List active temporary roles.')),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(!i.memberPermissions.has(manage))return i.reply({content:'You need Manage Roles permission.',ephemeral:true});
  const bot=await i.guild.members.fetchMe();
  if(!bot.permissions.has(manage))return i.reply({content:'DEMON needs Manage Roles permission.',ephemeral:true});
  const sub=i.options.getSubcommand();
  if(sub==='setup')return i.reply(buildTemporaryRoleSetupPanel(i,client));
  const svc=createTemporaryRoleService(client.database);
  if(sub==='list'){
   const rows=svc.list(i.guildId);
   return i.reply({content:rows.length?rows.map(x=>'<@'+x.user_id+'> • <@&'+x.role_id+'> • expires <t:'+Math.floor(x.expires_at/1000)+':R>').join('\n'):'No active temporary roles.',ephemeral:true,allowedMentions:{parse:[]}});
  }
  const user=i.options.getUser('member',true),role=i.options.getRole('role',true);
  if(role.guild.id!==i.guildId)return i.reply({content:'Choose a role from this server.',ephemeral:true});
  if(role.id===i.guild.id||role.managed||role.position>=bot.roles.highest.position)return i.reply({content:'That role cannot be managed by DEMON due to its type or role hierarchy.',ephemeral:true});
  const actor=await i.guild.members.fetch(i.user.id);
  if(!canManageRoleTarget(role,actor))return i.reply({content:'You cannot manage a role at or above your highest role.',ephemeral:true});
  let member;
  try { member=await i.guild.members.fetch(user.id); }
  catch(error) {
   if(error?.code===10007&&sub==='remove') {
    const count=svc.cancel(i.guildId,user.id,role.id);
    scheduleTemporaryRoleExpiry(client);
    if(count)await logRoleAction(client,i.guildId,'⏱️ Temporary role <@&'+role.id+'> assignment cancelled for departed member <@'+user.id+'> by <@'+i.user.id+'>.');
    return i.reply({content:count?'Temporary assignment cancelled. The member has left the server, so no Discord role removal was needed.':'No active temporary assignment found.',ephemeral:true});
   }
   if(error?.code===10007)return i.reply({content:'That member is not currently in this server.',ephemeral:true});
   client.logger?.warn('Could not verify temporary role target membership; no role change was attempted',{guildId:i.guildId,targetId:user.id,error:error?.message});
   return i.reply({content:'Could not verify that member with Discord. No temporary role change was attempted; try again.',ephemeral:true});
  }
  if(sub==='remove'){
   // Remove the Discord role first. If Discord rejects the operation, keep the
   // database assignment active so the expiry worker can retry safely.
   if(member.roles.cache.has(role.id))await member.roles.remove(role,'Temporary role manually removed by '+i.user.tag);
   const count=svc.cancel(i.guildId,member.id,role.id);
   scheduleTemporaryRoleExpiry(client);
   if(count)await logRoleAction(client,i.guildId,'⏱️ Temporary role <@&'+role.id+'> cancelled for <@'+member.id+'> by <@'+i.user.id+'>.');
   return i.reply({content:count?'Temporary role cancelled and removed.':'No active temporary assignment found; role removed if it was present.',ephemeral:true});
  }
  if(svc.hasActive(i.guildId,member.id,role.id))return i.reply({content:'An active temporary assignment already exists for this member and role.',ephemeral:true});
  if(!isSelfAssignableRole(role,bot,client.database))return i.reply({content:'This role has privileged permissions or is otherwise unsafe for temporary assignment.',ephemeral:true});
  if(member.roles.cache.has(role.id))return i.reply({content:'Member already has this role. Remove it first before creating a timed assignment.',ephemeral:true});
  const minutes=i.options.getInteger('minutes',true),expiresAt=Date.now()+minutes*60000,reason=i.options.getString('reason')||'Temporary role';
  await member.roles.add(role,'Temporary role assigned by '+i.user.tag+': '+reason);
  try{svc.add({guildId:i.guildId,userId:member.id,roleId:role.id,expiresAt,actorId:i.user.id,reason});}
  catch(error){
   // A concurrent command may have created the active assignment after the
   // initial check. Preserve the role when that saved expiry now owns it.
   if(error?.code==='TEMP_ROLE_ALREADY_ACTIVE'||svc.hasActive(i.guildId,member.id,role.id)) {
    return i.reply({content:'An active temporary assignment already exists for this member and role. The existing expiry has been kept.',ephemeral:true});
   }
   try {
    await member.roles.remove(role,'Temporary role schedule could not be saved');
    client.logger?.error('Temporary role schedule save failed; Discord role assignment was rolled back',{guildId:i.guildId,roleId:role.id,error:error.message});
    return i.reply({content:'DEMON could not save the temporary role schedule, so the role assignment was rolled back. No timed role was created; try again later.',ephemeral:true});
   } catch(rollbackError) {
    client.logger?.error('Temporary role schedule and rollback both failed; manual role review is required',{guildId:i.guildId,roleId:role.id,saveError:error.message,rollbackError:rollbackError.message});
    return i.reply({content:'DEMON could not save the expiry schedule or remove the role afterward. The role may still be assigned without an expiry; ask a server administrator to review and remove it manually if needed.',ephemeral:true});
   }
  }
  scheduleTemporaryRoleExpiry(client);
  await logRoleAction(client,i.guildId,'⏱️ Temporary role <@&'+role.id+'> assigned to <@'+member.id+'> by <@'+i.user.id+'> for '+minutes+' minute(s).');
  return i.reply({content:'Assigned '+role+' to '+member+' for **'+minutes+' minute(s)**. It expires <t:'+Math.floor(expiresAt/1000)+':F>.',ephemeral:true,allowedMentions:{parse:[]}});
 }
};