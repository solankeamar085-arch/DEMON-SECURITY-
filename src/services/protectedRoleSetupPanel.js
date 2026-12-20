import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionsBitField, RoleSelectMenuBuilder, StringSelectMenuBuilder } from 'discord.js';
import { createRoleService } from './roles.js';
const PREFIX='demon:protectedrolesetup:';
function build(i,client,notice='',selectedProtect=null,selectedUnprotect=null){
 const service=createRoleService(client.database),rows=service.listProtectedRoles(i.guildId);
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Protected Roles Control Center')
  .setDescription((notice?notice+'\n\n':'')+'Protect important server roles from DEMON-managed automatic role assignment. This panel controls only the protected-role registry.')
  .addFields(
   {name:'Protected roles',value:String(rows.length),inline:true},
   {name:'Current registry',value:rows.slice(0,20).map(x=>'<@&'+x.role_id+'> — '+x.reason).join('\n').slice(0,1000)||'No protected roles configured.'},
   {name:'Protection effect',value:'AutoRole, Role Panel, ReactionRole and TemporaryRole assignment checks refuse protected roles.'},
   {name:'Authority',value:'Only the server owner can protect or unprotect roles.'}
  ).setFooter({text:i.guild.name+' • Owner only'});
 const options=rows.slice(0,25).map(x=>({label:('Protected role '+x.role_id).slice(0,100),value:x.role_id,description:(x.reason||'Protected').slice(0,100)}));
 return {embeds:[embed],components:[
  new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId(PREFIX+'protect-select').setPlaceholder('Select a role to protect').setMinValues(1).setMaxValues(1)),
  ...(options.length?[new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(PREFIX+'unprotect-select').setPlaceholder('Select a protected role to unprotect').addOptions(options))]:[]),
  new ActionRowBuilder().addComponents(
   new ButtonBuilder().setCustomId(selectedProtect?PREFIX+'protect:'+selectedProtect:PREFIX+'protect').setLabel('Protect selected role').setStyle(ButtonStyle.Success).setDisabled(!selectedProtect),
   new ButtonBuilder().setCustomId(selectedUnprotect?PREFIX+'unprotect:'+selectedUnprotect:PREFIX+'unprotect').setLabel('Unprotect selected role').setStyle(ButtonStyle.Danger).setDisabled(!selectedUnprotect),
   new ButtonBuilder().setCustomId(PREFIX+'refresh').setLabel('Refresh').setStyle(ButtonStyle.Secondary)
  )
 ],ephemeral:true};
}
export function buildProtectedRoleSetupPanel(i,client,notice=''){return build(i,client,notice);}
export async function handleProtectedRoleSetupPanel(i,client){
 if(!i.inGuild()||i.user.id!==i.guild.ownerId){
  const p={content:'Only the server owner can use ProtectedRole setup.',ephemeral:true};
  return i.deferred||i.replied?i.followUp(p):i.reply(p);
 }
 const service=createRoleService(client.database),prefix=PREFIX;
 if(i.isRoleSelectMenu()&&i.customId===prefix+'protect-select'){
  const role=await i.guild.roles.fetch(i.values[0]).catch(()=>null);
  if(!role||role.guild.id!==i.guildId||role.id===i.guildId)return i.reply({content:'Choose a valid server role other than @everyone.',ephemeral:true});
  return i.update(build(i,client,'Selected role to protect: '+role.name+'. Confirm with Protect selected role.',role.id));
 }
 if(i.isStringSelectMenu()&&i.customId===prefix+'unprotect-select'){
  const roleId=i.values[0];
  if(!service.isRoleProtected(i.guildId,roleId))return i.reply({content:'That role is not in the protected registry. Refresh the panel.',ephemeral:true});
  return i.update(build(i,client,'Selected protected role: <@&'+roleId+'>. Confirm with Unprotect selected role.',null,roleId));
 }
 if(!i.isButton())return;
 if(i.customId===prefix+'refresh')return i.update(build(i,client));
 if(i.customId.startsWith(prefix+'protect:')){
  const roleId=i.customId.slice((prefix+'protect:').length),role=await i.guild.roles.fetch(roleId).catch(()=>null);
  if(!role||role.id===i.guildId||role.managed)return i.reply({content:'That role is missing, managed, or cannot be protected.',ephemeral:true});
  service.protectRole(i.guildId,role.id,'Protected by server owner through ProtectedRole setup',i.user.id);
  return i.update(build(i,client,role.name+' is now protected from DEMON automation.'));
 }
 if(i.customId.startsWith(prefix+'unprotect:')){
  const roleId=i.customId.slice((prefix+'unprotect:').length);
  if(!/^\d{17,20}$/.test(roleId))return i.reply({content:'Invalid role selection.',ephemeral:true});
  const removed=service.unprotectRole(i.guildId,roleId,i.user.id);
  return i.update(build(i,client,removed?'Protection removed for <@&'+roleId+'>.':'That role was not protected.'));
 }
}
