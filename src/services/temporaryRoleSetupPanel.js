import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionsBitField, StringSelectMenuBuilder } from 'discord.js';
import { createTemporaryRoleService, scheduleTemporaryRoleExpiry } from './temporaryRoles.js';
import { canManageRoleTarget } from './rolePanels.js';
const PREFIX='demon:temprolesetup:';
const MANAGE=PermissionsBitField.Flags.ManageRoles;
function build(i,client,notice='',selectedId=null){
 const rows=createTemporaryRoleService(client.database).list(i.guildId,25);
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • TemporaryRole Control Center')
  .setDescription((notice?notice+'\n\n':'')+'Manage timed role assignments for this server. This panel is independent from AutoRole, Role Panel and ReactionRole.')
  .addFields(
   {name:'Active assignments',value:String(rows.length),inline:true},
   {name:'Create assignment',value:'Use /temprole add to assign a safe role to a member for 1–43,200 minutes.'},
   {name:'Remove assignment',value:'Select an active assignment and cancel it. DEMON removes the Discord role first; if Discord rejects removal, the expiry record stays active for retry.'}
  ).setFooter({text:i.guild.name+' • Manage Roles required'});
 const options=rows.map((x,index)=>({label:('Member '+x.user_id+' • Role '+x.role_id).slice(0,100),value:String(x.temporary_role_id),description:('Expires '+new Date(x.expires_at).toISOString()).slice(0,100)}));
 const components=[];
 if(options.length)components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(PREFIX+'select').setPlaceholder('Select an active temporary role').addOptions(options)));
 components.push(new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(selectedId!==null?PREFIX+'cancel:'+selectedId:PREFIX+'cancel').setLabel('Cancel selected assignment').setStyle(ButtonStyle.Danger).setDisabled(selectedId===null),
  new ButtonBuilder().setCustomId(PREFIX+'refresh').setLabel('Refresh').setStyle(ButtonStyle.Secondary)
 ));
 return {embeds:[embed],components,ephemeral:true};
}
export function buildTemporaryRoleSetupPanel(i,client,notice=''){return build(i,client,notice);}
export async function handleTemporaryRoleSetupPanel(i,client){
 if(!i.inGuild()||!i.memberPermissions?.has(MANAGE)){
  const p={content:'You need Manage Roles permission to use TemporaryRole setup.',ephemeral:true};
  return i.deferred||i.replied?i.followUp(p):i.reply(p);
 }
 const service=createTemporaryRoleService(client.database);
 if(i.isStringSelectMenu()&&i.customId===PREFIX+'select'){
  const id=Number(i.values[0]),row=service.list(i.guildId,25).find(x=>x.temporary_role_id===id);
  if(!row)return i.reply({content:'Assignment not found. Refresh the panel.',ephemeral:true});
  return i.update(build(i,client,'Selected: <@'+row.user_id+'> • <@&'+row.role_id+'> • expires <t:'+Math.floor(row.expires_at/1000)+':R>.',id));
 }
 if(i.isButton()&&i.customId===PREFIX+'refresh')return i.update(build(i,client));
 if(i.isButton()&&i.customId.startsWith(PREFIX+'cancel:')){
  const id=Number(i.customId.slice((PREFIX+'cancel:').length)),row=service.list(i.guildId,25).find(x=>x.temporary_role_id===id);
  if(!Number.isSafeInteger(id)||!row)return i.reply({content:'Assignment changed or no longer exists. Refresh the panel.',ephemeral:true});
  const guild=i.guild,bot=await guild.members.fetchMe();
  if(!bot.permissions.has(MANAGE))return i.reply({content:'DEMON needs Manage Roles permission to cancel this assignment.',ephemeral:true});
  let member=null,role=null;
  try { member=await guild.members.fetch(row.user_id); }
  catch(error) {
   if(error?.code!==10007) {
    client.logger?.warn('Temporary role panel cancellation could not verify member; assignment remains active',{guildId:i.guildId,roleId:row.role_id,error:error?.message});
    return i.reply({content:'Could not verify the member with Discord. Assignment remains active; try again.',ephemeral:true});
   }
  }
  try { role=await guild.roles.fetch(row.role_id); }
  catch(error) {
   if(error?.code!==10011) {
    client.logger?.warn('Temporary role panel cancellation could not verify role; assignment remains active',{guildId:i.guildId,roleId:row.role_id,error:error?.message});
    return i.reply({content:'Could not verify the role with Discord. Assignment remains active; try again.',ephemeral:true});
   }
  }
  if(member&&role&&member.roles.cache.has(row.role_id)){
   if(role.managed||role.position>=bot.roles.highest.position)return i.reply({content:'Role is managed or above DEMON. Assignment remains active so it can be retried after fixing hierarchy.',ephemeral:true});
   const actor=await guild.members.fetch(i.user.id);
   if(!canManageRoleTarget(role,actor))return i.reply({content:'You cannot manage a role at or above your highest role. Assignment remains active.',ephemeral:true});
   await member.roles.remove(role,'DEMON temporary role cancelled from setup panel');
  }
  const count=service.cancel(i.guildId,row.user_id,row.role_id);
  scheduleTemporaryRoleExpiry(client);
  return i.update(build(i,client,count?'Temporary assignment cancelled. Role removal completed or role was already absent.':'Assignment was already cancelled.'));
 }
}
