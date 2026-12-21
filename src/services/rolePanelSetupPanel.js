import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionsBitField, StringSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType, RoleSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { createRolePanelService, buildRolePanelMessage, isSelfAssignableRole, canManageRoleTarget, deletePublishedRolePanelMessage, commitRolePanelPublication } from './rolePanels.js';
const P='demon:rolepanelsetup:', MANAGE=PermissionsBitField.Flags.ManageRoles;
const CH=[PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks];
const drafts=new Map();
const key=i=>i.guildId+':'+i.user.id;
function overview(i,client,notice=''){
 const panels=createRolePanelService(client.database).list(i.guildId);
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Role Panel Control Center')
  .setDescription((notice?notice+'\n\n':'')+'Build self-service role panels, review saved panels, publish or remove them. Independent from AutoRole, ReactionRole and TemporaryRole.')
  .addFields({name:'Saved panels',value:String(panels.length),inline:true},{name:'Published',value:String(panels.filter(x=>x.message_id).length),inline:true},{name:'Drafts',value:String(panels.filter(x=>!x.message_id).length),inline:true},{name:'Create a panel',value:'1. Select up to 5 roles below.\n2. Press Create Draft.\n3. Enter a title and instructions.'},{name:'Manage existing',value:'Choose a saved panel below to edit its text, publish or delete it.'})
  .setFooter({text:i.guild.name+' • Manage Roles required'});
 const opts=panels.slice(0,25).map(x=>({label:x.title.slice(0,100),value:x.panel_id,description:x.message_id?'Published':'Draft'}));
 const components=[new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId(P+'roles').setPlaceholder('Select 1–5 self-assignable roles').setMinValues(1).setMaxValues(5))];
 components.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(P+'create').setLabel('Create Draft').setStyle(ButtonStyle.Success).setDisabled(!(drafts.get(key(i))?.roleIds?.length))));
 if(opts.length)components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(P+'select').setPlaceholder('Manage a saved role panel').addOptions(opts)));
 components.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(P+'refresh').setLabel('Refresh').setStyle(ButtonStyle.Secondary)));
 return {embeds:[embed],components,ephemeral:true};
}
function detail(i,panel,notice=''){
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • '+panel.title).setDescription((notice?notice+'\n\n':'')+panel.description)
 .addFields({name:'Panel ID',value:'\x60'+panel.panel_id+'\x60',inline:true},{name:'Status',value:panel.message_id?'Published':'Draft',inline:true},{name:'Configured roles',value:panel.roles.map(r=>'<@&'+r.role_id+'> — '+r.label).join('\n').slice(0,1000)||'None'},{name:'Published location',value:panel.channel_id?'<#'+panel.channel_id+'>':'Not published'});
 return {embeds:[embed],ephemeral:true,components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(P+'edit:'+panel.panel_id).setLabel('Edit Text').setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId(P+'roles-edit:'+panel.panel_id).setLabel('Edit Roles').setStyle(ButtonStyle.Secondary),new ButtonBuilder().setCustomId(P+'publish:'+panel.panel_id).setLabel('Publish / Republish').setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId(P+'delete:'+panel.panel_id).setLabel('Delete').setStyle(ButtonStyle.Danger)),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(P+'back').setLabel('Back').setStyle(ButtonStyle.Secondary))]};
}
function createModal(){return new ModalBuilder().setCustomId(P+'create-modal').setTitle('Create Role Panel').addComponents(
 new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('title').setLabel('Panel title').setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(true)),
 new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('description').setLabel('Instructions shown to members').setStyle(TextInputStyle.Paragraph).setMaxLength(1000).setRequired(true))
);}
function editModal(panel){return new ModalBuilder().setCustomId(P+'edit-modal:'+panel.panel_id).setTitle('Edit Role Panel').addComponents(
 new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('title').setLabel('Panel title').setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(true).setValue(panel.title)),
 new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('description').setLabel('Instructions shown to members').setStyle(TextInputStyle.Paragraph).setMaxLength(1000).setRequired(true).setValue(panel.description))
);}
export function buildRolePanelSetupPanel(i,client,notice=''){return overview(i,client,notice);}
async function publish(i,client,id,channelId){
 const service=createRolePanelService(client.database),panel=service.get(id,i.guildId);
 if(!panel)return i.update({content:'This panel no longer exists in this server.',embeds:[],components:[]});
 const bot=await i.guild.members.fetchMe();
 if(!bot.permissions.has(MANAGE))return i.update({content:'DEMON needs Manage Roles before publishing role panels.',embeds:[],components:[]});
 const channel=await i.guild.channels.fetch(channelId).catch(()=>null);
 if(!channel?.isTextBased()||!channel.guild||channel.guild.id!==i.guildId)return i.update({content:'Choose a valid text channel in this server.',embeds:[],components:[]});
 if(!channel.permissionsFor(bot)?.has(CH))return i.update({content:'DEMON needs View Channel, Send Messages and Embed Links in that channel.',embeds:[],components:[]});
 await i.guild.roles.fetch();
 const payload=buildRolePanelMessage(panel,i.guild,bot,client.database);
 if(!payload.components.length)return i.update({content:'No eligible roles remain. Nothing was published.',embeds:[],components:[]});
 let sent=null;
 if(panel.channel_id===channel.id&&panel.message_id){
  const existing=await channel.messages.fetch(panel.message_id).catch(()=>null);
  if(existing){
   try { sent=await existing.edit(payload); }
   catch(error){ client.logger?.warn?.('Role panel edit failed; attempting replacement publish',{guildId:i.guildId,panelId:id,error:error.message}); }
  }
 }
 if(!sent){
  try { sent=await channel.send(payload); }
  catch(error){ client.logger?.warn?.('Role panel send failed',{guildId:i.guildId,panelId:id,error:error.message});return i.update({content:'DEMON could not publish this panel. Check channel permissions and try again.',embeds:[],components:[]}); }
  const committed=await commitRolePanelPublication({service,guild:i.guild,panel,channelId:channel.id,message:sent,logger:client.logger});
  if(!committed.ok){
   const detail=committed.reason==='save_failed'
    ? 'The public message was not saved to the database. DEMON attempted to remove it; check the channel if it is still visible, then retry.'
    : 'The previous panel could not be safely retired. DEMON rolled back the saved reference and attempted to remove the new message. Check the channel before retrying.';
   return i.update({content:detail,embeds:[],components:[]});
  }
 } else {
  try {
   if(!service.setPublished(id,i.guildId,channel.id,sent.id)) throw new Error('Panel record no longer exists.');
  } catch(error) {
   client.logger?.error?.('Role panel edit succeeded but publication metadata could not be confirmed',{guildId:i.guildId,panelId:id,error:error.message});
   return i.update({content:'The existing public message was edited, but its database record could not be confirmed. Do not publish another copy yet; an administrator should review the panel record.',embeds:[],components:[]});
  }
 }
 return i.update(detail(i,service.get(id,i.guildId),'Published successfully in <#'+channel.id+'>.'));
}
export async function handleRolePanelSetupPanel(i,client){
 if(!i.inGuild()||!i.memberPermissions?.has(MANAGE)){const p={content:'You need Manage Roles permission to use Role Panel setup.',ephemeral:true};return i.deferred||i.replied?i.followUp(p):i.reply(p);}
 const service=createRolePanelService(client.database),idFrom=prefix=>i.customId.slice((P+prefix).length);
 if(i.isRoleSelectMenu()&&i.customId===P+'roles'){
  await i.guild.roles.fetch();const [bot,actor]=await Promise.all([i.guild.members.fetchMe(),i.guild.members.fetch(i.user.id)]);
  const selected=i.values.map(id=>i.guild.roles.cache.get(id)).filter(Boolean);
  const invalid=selected.filter(role=>!canManageRoleTarget(role,actor)||!isSelfAssignableRole(role,bot,client.database));
  if(invalid.length)return i.update(overview(i,client,'These roles are not safe for self-assignment: '+invalid.map(r=>r.name).join(', ')+'. Choose different roles.'));
  drafts.set(key(i),{roleIds:selected.map(r=>r.id)});
  return i.update(overview(i,client,'Selected roles: '+selected.map(r=>r.name).join(', ')));
 }
 if(i.isButton()&&i.customId===P+'create'){
  if(!drafts.get(key(i))?.roleIds?.length)return i.reply({content:'Select at least one eligible role first.',ephemeral:true});
  return i.showModal(createModal());
 }
 if(i.isModalSubmit()&&i.customId===P+'create-modal'){
  const draft=drafts.get(key(i));if(!draft?.roleIds?.length)return i.reply({content:'Your role selection expired. Reopen /rolepanel setup and select roles again.',ephemeral:true});
  await i.guild.roles.fetch();const [bot,actor]=await Promise.all([i.guild.members.fetchMe(),i.guild.members.fetch(i.user.id)]);
  const roles=draft.roleIds.map(id=>i.guild.roles.cache.get(id)).filter(role=>canManageRoleTarget(role,actor)&&isSelfAssignableRole(role,bot,client.database));
  if(!roles.length)return i.reply({content:'None of the selected roles are still eligible. Please select roles again.',ephemeral:true});
  const id=service.create({guildId:i.guildId,title:i.fields.getTextInputValue('title'),description:i.fields.getTextInputValue('description'),creatorId:i.user.id,roles:roles.map(role=>({roleId:role.id,label:role.name}))});
  drafts.delete(key(i));return i.reply({content:'Role Panel draft created successfully. Open /rolepanel setup to publish or edit it. Panel ID: \x60'+id+'\x60',ephemeral:true});
 }
 if(i.isModalSubmit()&&i.customId.startsWith(P+'edit-modal:')){
  const id=idFrom('edit-modal:'),panel=service.get(id,i.guildId);if(!panel)return i.reply({content:'Panel not found in this server.',ephemeral:true});
  service.updateDetails(id,i.guildId,i.fields.getTextInputValue('title'),i.fields.getTextInputValue('description'));
  const updated=service.get(id,i.guildId);
  if(updated.channel_id&&updated.message_id){const ch=await i.guild.channels.fetch(updated.channel_id).catch(()=>null);const msg=ch?.isTextBased()?await ch.messages.fetch(updated.message_id).catch(()=>null):null;if(msg){await i.guild.roles.fetch();const bot=await i.guild.members.fetchMe();await msg.edit(buildRolePanelMessage(updated,i.guild,bot,client.database)).catch(()=>{});}}
  return i.reply({content:'Panel text updated. The published message was refreshed when accessible.',ephemeral:true});
 }
 if(i.isRoleSelectMenu()&&i.customId.startsWith(P+'roles-edit:')){
  const id=idFrom('roles-edit:'),current=service.get(id,i.guildId);if(!current)return i.reply({content:'Panel not found in this server.',ephemeral:true});
  await i.guild.roles.fetch();const [bot,actor]=await Promise.all([i.guild.members.fetchMe(),i.guild.members.fetch(i.user.id)]);const selected=i.values.map(roleId=>i.guild.roles.cache.get(roleId)).filter(Boolean);
  const invalid=selected.filter(role=>!canManageRoleTarget(role,actor)||!isSelfAssignableRole(role,bot,client.database));
  if(selected.length!==i.values.length||invalid.length)return i.update({content:'One or more selected roles are unavailable or unsafe. No changes were saved.',embeds:[],components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(P+'back').setLabel('Back').setStyle(ButtonStyle.Secondary))]});
  if(!service.updateRoles(id,i.guildId,selected.map(role=>({roleId:role.id,label:role.name}))))return i.update({content:'Panel not found. No changes were saved.',embeds:[],components:[]});
  const updated=service.get(id,i.guildId);let published=false;
  if(updated.channel_id&&updated.message_id){const ch=await i.guild.channels.fetch(updated.channel_id).catch(()=>null);const msg=ch?.isTextBased()?await ch.messages.fetch(updated.message_id).catch(()=>null):null;if(msg){const botMember=await i.guild.members.fetchMe();const payload=buildRolePanelMessage(updated,i.guild,botMember,client.database);if(payload.components.length){await msg.edit(payload).catch(()=>{});published=true;}}}
  return i.update(detail(i,updated,published?'Configured roles saved and the published panel was refreshed.':'Configured roles saved. Use Publish / Republish to update the public message.'));
 }
 if(i.isStringSelectMenu()&&i.customId===P+'select'){const p=service.get(i.values[0],i.guildId);return p?i.update(detail(i,p)):i.reply({content:'Panel not found in this server.',ephemeral:true});}
 if(i.isButton()&&(i.customId===P+'refresh'||i.customId===P+'back'))return i.update(overview(i,client));
 if(i.isButton()&&i.customId.startsWith(P+'edit:')){const p=service.get(idFrom('edit:'),i.guildId);return p?i.showModal(editModal(p)):i.reply({content:'Panel not found.',ephemeral:true});}
 if(i.isButton()&&i.customId.startsWith(P+'roles-edit:')){const id=idFrom('roles-edit:'),p=service.get(id,i.guildId);if(!p)return i.reply({content:'Panel not found.',ephemeral:true});return i.update({content:'Select 1–5 replacement roles. Existing role choices will be replaced only after validation.',embeds:[],components:[new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId(P+'roles-edit:'+id).setPlaceholder('Select 1–5 eligible roles').setMinValues(1).setMaxValues(5)),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(P+'back').setLabel('Cancel').setStyle(ButtonStyle.Secondary))]});}
 if(i.isButton()&&i.customId.startsWith(P+'publish:')){const id=idFrom('publish:');if(!service.get(id,i.guildId))return i.reply({content:'Panel not found.',ephemeral:true});return i.update({content:'Choose the text channel for this role panel.',embeds:[],components:[new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId(P+'channel:'+id).setPlaceholder('Select a text channel').setChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement).setMinValues(1).setMaxValues(1)),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(P+'back').setLabel('Cancel').setStyle(ButtonStyle.Secondary))]});}
 if(i.isChannelSelectMenu()&&i.customId.startsWith(P+'channel:'))return publish(i,client,idFrom('channel:'),i.values[0]);
 if(i.isButton()&&i.customId.startsWith(P+'delete:')){const id=idFrom('delete:'),p=service.get(id,i.guildId);if(!p)return i.reply({content:'Panel not found.',ephemeral:true});return i.update({content:'Delete **'+p.title+'** and remove its published message when accessible? This cannot be undone.',embeds:[],components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(P+'confirm:'+id).setLabel('Confirm delete').setStyle(ButtonStyle.Danger),new ButtonBuilder().setCustomId(P+'cancel:'+id).setLabel('Cancel').setStyle(ButtonStyle.Secondary))]});}
 if(i.isButton()&&i.customId.startsWith(P+'cancel:')){const p=service.get(idFrom('cancel:'),i.guildId);return p?i.update(detail(i,p,'Deletion cancelled.')):i.update(overview(i,client,'Panel no longer exists.'));}
 if(i.isButton()&&i.customId.startsWith(P+'confirm:')){
  const id=idFrom('confirm:'),p=service.get(id,i.guildId);
  if(!p)return i.update(overview(i,client,'Panel no longer exists.'));
  if(!(await deletePublishedRolePanelMessage(i.guild,p)))return i.update(detail(i,p,'Deletion stopped: the published message could not be safely removed. Check channel permissions and retry.'));
  service.remove(id,i.guildId);
  return i.update(overview(i,client,'Deleted **'+p.title+'**.'));
 }
}
