import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder,
  PermissionsBitField, RoleSelectMenuBuilder, SlashCommandBuilder,
  StringSelectMenuBuilder, TextInputBuilder, TextInputStyle
} from 'discord.js';
import { createRoleService } from './roles.js';
import { createAutoRoleService } from './autoRoles.js';
import { createRolePanelService, isSelfAssignableRole } from './rolePanels.js';
import { createReactionRoleService } from './reactionRoles.js';
import { createTemporaryRoleService } from './temporaryRoles.js';

const PREFIX='demon:rolespanel:';
const MANAGE=PermissionsBitField.Flags.ManageRoles;
const tierLabel={support:'Support',moderator:'Moderator',high:'High Staff'};
const id=(action,tier='support')=>PREFIX+action+':'+tier;

function panelPayload(i,client,tier='support',notice=''){
 const roles=createRoleService(client.database),auto=createAutoRoleService(client.database).get(i.guildId);
 const panels=createRolePanelService(client.database).list(i.guildId),reactions=createReactionRoleService(client.database).list(i.guildId);
 const staff=roles.listStaff(i.guildId),protectedRoles=roles.listProtectedRoles(i.guildId),temporary=createTemporaryRoleService(client.database).list(i.guildId,20);
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Roles Control Center')
  .setDescription((notice?notice+'\n\n':'')+'Manage automatic roles, staff delegation, protected roles and review self-service role systems. High-risk role assignment is blocked by DEMON safety checks and bot role hierarchy.')
  .addFields(
   {name:'Auto Role',value:auto?.enabled?'🟢 ENABLED • <@&'+auto.role_id+'>':'⚪ DISABLED',inline:true},
   {name:'Staff grants',value:String(staff.length),inline:true},
   {name:'Protected roles',value:String(protectedRoles.length),inline:true},
   {name:'Self-service role panels',value:String(panels.length),inline:true},
   {name:'Reaction-role mappings',value:String(reactions.length),inline:true},
   {name:'Active temporary roles',value:String(temporary.length),inline:true},
   {name:'Staff access levels',value:'Support • Moderator • High Staff. Only the server owner can grant or change staff access.'}
  ).setFooter({text:i.guild.name+' • Manage Roles permission required; owner-only actions are checked separately.'});
 const tierMenu=new StringSelectMenuBuilder().setCustomId(id('tier',tier)).setPlaceholder('Select staff access level')
  .addOptions(['support','moderator','high'].map(value=>({label:tierLabel[value],value,default:value===tier})));
 const actions=new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(id('disable-autorole',tier)).setLabel('Disable Auto Role').setStyle(ButtonStyle.Danger).setDisabled(!auto?.enabled),
  new ButtonBuilder().setCustomId(id('panels',tier)).setLabel('Role Panels').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId(id('staff',tier)).setLabel('Staff Grants').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId(id('protected',tier)).setLabel('Protected Roles').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId(id('unprotect',tier)).setLabel('Unprotect Role').setStyle(ButtonStyle.Secondary)
 );
 return {embeds:[embed],components:[
  actions,
  new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId(id('autorole',tier)).setPlaceholder('Set Auto Role for new members').setMinValues(1).setMaxValues(1)),
  new ActionRowBuilder().addComponents(tierMenu),
  new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId(id('staff-role',tier)).setPlaceholder('Grant selected staff tier to a role').setMinValues(1).setMaxValues(1)),
  new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId(id('protect-role',tier)).setPlaceholder('Protect a role from DEMON automation').setMinValues(1).setMaxValues(1))
 ],ephemeral:true};
}

export function buildRolesSetupPanel(i,client){return panelPayload(i,client);}

export function createRolesSetupCommand(){
 return {
  category:'roles',
  data:new SlashCommandBuilder().setName('roles').setDescription('Roles management and configuration.')
   .addSubcommand(s=>s.setName('setup').setDescription('Open the Roles Control Center.')),
  async execute(i,client){
   if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
   if(!i.memberPermissions?.has(MANAGE))return i.reply({content:'You need Manage Roles permission.',ephemeral:true});
   return i.reply(buildRolesSetupPanel(i,client));
  }
 };
}

export async function handleRolesSetupPanel(i,client){
 if(!i.inGuild()||!i.memberPermissions?.has(MANAGE)){
  const payload={content:'You need Manage Roles permission to use the Roles Control Center.',ephemeral:true};
  if(i.deferred||i.replied)return i.followUp(payload);
  return i.reply(payload);
 }
 const parts=i.customId.slice(PREFIX.length).split(':'),action=parts[0],tier=parts[1]||'support';
 const roles=createRoleService(client.database),auto=createAutoRoleService(client.database);
 if(i.isStringSelectMenu()&&action==='tier'){
  const next=i.values[0];if(!['support','moderator','high'].includes(next))return i.reply({content:'Unknown staff access level.',ephemeral:true});
  return i.update(panelPayload(i,client,next,'Staff access level selected: '+tierLabel[next]+'.'));
 }
 if(i.isRoleSelectMenu()){
  const role=await i.guild.roles.fetch(i.values[0]).catch(()=>null),bot=await i.guild.members.fetchMe();
  if(!role||role.guild.id!==i.guildId)return i.reply({content:'Choose a role from this server.',ephemeral:true});
  if(action==='autorole'){
   if(!isSelfAssignableRole(role,bot,client.database)||!bot.permissions.has(MANAGE))return i.reply({content:'That role is not safe for automatic assignment or is above DEMON’s highest role.',ephemeral:true});
   auto.set(i.guildId,role.id,i.user.id);
   return i.update(panelPayload(i,client,tier,'Auto Role enabled for '+role.toString()+'.'));
  }
  if(action==='staff-role'){
   if(i.user.id!==i.guild.ownerId)return i.reply({content:'Only the server owner can grant staff access.',ephemeral:true});
   if(role.id===i.guildId||role.managed)return i.reply({content:'Choose a normal, non-managed role other than @everyone.',ephemeral:true});
   roles.grantStaff({guildId:i.guildId,subjectId:role.id,grantType:'role',level:tier,actorId:i.user.id});
   return i.update(panelPayload(i,client,tier,role.name+' granted '+tierLabel[tier]+' access.'));
  }
  if(action==='protect-role'){
   if(i.user.id!==i.guild.ownerId)return i.reply({content:'Only the server owner can manage protected roles.',ephemeral:true});
   if(role.id===i.guildId)return i.reply({content:'The @everyone role cannot be protected.',ephemeral:true});
   roles.protectRole(i.guildId,role.id,'Protected from DEMON automation via Roles Control Center',i.user.id);
   return i.update(panelPayload(i,client,tier,role.name+' is now protected from DEMON-managed automatic role assignment.'));
  }
 }
 if(i.isModalSubmit()&&action==='unprotect-modal'){
  if(i.user.id!==i.guild.ownerId)return i.reply({content:'Only the server owner can manage protected roles.',ephemeral:true});
  const roleId=i.fields.getTextInputValue('role_id').trim();
  if(!/^\d{17,20}$/.test(roleId))return i.reply({content:'Enter a valid Discord role ID.',ephemeral:true});
  const removed=roles.unprotectRole(i.guildId,roleId,i.user.id);
  return i.update(panelPayload(i,client,tier,removed?'Protected-role entry removed.':'That role was not protected.'));
 }
 if(!i.isButton())return;
 if(action==='disable-autorole'){
  const changed=auto.disable(i.guildId);
  return i.update(panelPayload(i,client,tier,changed?'Auto Role disabled.':'Auto Role was already disabled.'));
 }
 if(action==='panels'){
  const rows=createRolePanelService(client.database).list(i.guildId);
  const description=rows.length?rows.map(row=>'**'+row.title+'** • '+row.panel_id+' • '+(row.message_id?'Published':'Draft')).join('\n'):'No role panels saved.';
  return i.reply({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Role Panels').setDescription(description)],ephemeral:true});
 }
 if(action==='staff'){
  const rows=roles.listStaff(i.guildId);
  const description=rows.length?rows.map(row=>(row.grant_type==='role'?'<@&':'<@')+row.subject_id+'> • **'+row.access_level.toUpperCase()+'**').join('\n'):'No custom staff grants.';
  return i.reply({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Staff Grants').setDescription(description)],ephemeral:true,allowedMentions:{parse:[]}});
 }
 if(action==='protected'){
  if(i.user.id!==i.guild.ownerId)return i.reply({content:'Only the server owner can view the protected-role registry.',ephemeral:true});
  const rows=roles.listProtectedRoles(i.guildId);
  const description=rows.length?rows.map(row=>'<@&'+row.role_id+'> • '+row.reason).join('\n').slice(0,3900):'No protected roles.';
  return i.reply({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Protected Roles').setDescription(description)],ephemeral:true,allowedMentions:{parse:[]}});
 }
 if(action==='unprotect'){
  if(i.user.id!==i.guild.ownerId)return i.reply({content:'Only the server owner can manage protected roles.',ephemeral:true});
  const modal=new ModalBuilder().setCustomId(id('unprotect-modal',tier)).setTitle('Remove Protected Role');
  const input=new TextInputBuilder().setCustomId('role_id').setLabel('Discord role ID').setStyle(TextInputStyle.Short).setRequired(true).setMinLength(17).setMaxLength(20);
  modal.addComponents(new ActionRowBuilder().addComponents(input));return i.showModal(modal);
 }
}
