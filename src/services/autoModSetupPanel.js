import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder,
  ChannelType, EmbedBuilder, ModalBuilder, PermissionsBitField,
  RoleSelectMenuBuilder, StringSelectMenuBuilder, TextInputBuilder,
  TextInputStyle, UserSelectMenuBuilder
} from 'discord.js';
import { createAutoModService, AUTOMOD_FILTERS } from './automod.js';
import { hasInteractionPermission } from './access.js';

const PREFIX='demon:automodpanel:';
const MANAGE=PermissionsBitField.Flags.ManageGuild;
const filterLabels={invite_links:'Discord invite links',external_links:'External links',mass_mentions:'Mass mentions',caps:'Excessive caps',repeated_text:'Repeated messages'};
const id=action=>PREFIX+action;

function panelPayload(i,client,notice=''){
 const service=createAutoModService(client.database),settings=service.getSettings(i.guildId),exemptions=service.listExemptions(i.guildId);
 const filterLines=AUTOMOD_FILTERS.map(key=>(settings.filters[key]?'🟢 ON  ':'⚪ OFF ')+filterLabels[key]).join('\n');
 const exemptionLines=exemptions.length?exemptions.slice(0,15).map(row=>row.subject_type+': '+row.subject_id).join('\n'):'No exemptions configured.';
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • AutoMod Control Center')
  .setDescription((notice?notice+'\n\n':'')+'Configure message filtering, individual rules and exemptions. Matching messages are deleted when DEMON has Manage Messages. No automatic timeout or ban is applied.')
  .addFields(
   {name:'AutoMod status',value:settings.enabled?'🟢 ENABLED':'⚪ DISABLED',inline:true},
   {name:'Configured filters',value:filterLines},
   {name:'Exemptions ('+exemptions.length+')',value:exemptionLines}
  ).setFooter({text:i.guild.name+' • Manage Server permission required.'});
 const controls=new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(id('enable')).setLabel('Enable AutoMod').setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId(id('disable')).setLabel('Disable AutoMod').setStyle(ButtonStyle.Danger),
  new ButtonBuilder().setCustomId(id('remove')).setLabel('Remove Exemption').setStyle(ButtonStyle.Secondary)
 );
 const filterMenu=new StringSelectMenuBuilder().setCustomId(id('filter'))
  .setPlaceholder('Select a filter to toggle its state').addOptions(AUTOMOD_FILTERS.map(key=>({
   label:filterLabels[key],value:key,description:'Current: '+(settings.filters[key]?'ON':'OFF')
  })));
 const userMenu=new UserSelectMenuBuilder().setCustomId(id('add-user')).setPlaceholder('Add an exempt user').setMinValues(1).setMaxValues(1);
 const roleMenu=new RoleSelectMenuBuilder().setCustomId(id('add-role')).setPlaceholder('Add an exempt role').setMinValues(1).setMaxValues(1);
 const channelMenu=new ChannelSelectMenuBuilder().setCustomId(id('add-channel')).setPlaceholder('Add an exempt text channel').setChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement);
 return {embeds:[embed],components:[
  controls,
  new ActionRowBuilder().addComponents(filterMenu),
  new ActionRowBuilder().addComponents(userMenu),
  new ActionRowBuilder().addComponents(roleMenu),
  new ActionRowBuilder().addComponents(channelMenu)
 ],ephemeral:true};
}

export function buildAutoModSetupPanel(i,client){return panelPayload(i,client);}

export async function handleAutoModSetupPanel(i,client){
 if(!i.inGuild()||!hasInteractionPermission(i,MANAGE,client.database)){
  const payload={content:'You need Manage Server permission to control AutoMod.',ephemeral:true};
  if(i.deferred||i.replied)return i.followUp(payload);
  return i.reply(payload);
 }
 const service=createAutoModService(client.database),action=i.customId.slice(PREFIX.length);
 if(i.isUserSelectMenu()&&action==='add-user'){
  const added=service.addExemption(i.guildId,'user',i.values[0],i.user.id);
  return i.update(panelPayload(i,client,added?'User exemption added.':'That user is already exempt.'));
 }
 if(i.isRoleSelectMenu()&&action==='add-role'){
  const role=await i.guild.roles.fetch(i.values[0]).catch(()=>null);
  if(!role||role.id===i.guildId||role.managed||role.guild.id!==i.guildId)return i.reply({content:'Choose a normal, non-managed role other than @everyone.',ephemeral:true});
  const added=service.addExemption(i.guildId,'role',role.id,i.user.id);
  return i.update(panelPayload(i,client,added?'Role exemption added.':'That role is already exempt.'));
 }
 if(i.isChannelSelectMenu()&&action==='add-channel'){
  const channel=await i.guild.channels.fetch(i.values[0]).catch(()=>null);
  if(!channel||channel.guild?.id!==i.guildId||![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(channel.type))return i.reply({content:'Choose a text channel from this server.',ephemeral:true});
  const added=service.addExemption(i.guildId,'channel',channel.id,i.user.id);
  return i.update(panelPayload(i,client,added?'Channel exemption added.':'That channel is already exempt.'));
 }
 if(i.isStringSelectMenu()&&action==='filter'){
  const filter=i.values[0];
  if(!AUTOMOD_FILTERS.includes(filter))return i.reply({content:'Unknown AutoMod filter.',ephemeral:true});
  const settings=service.getSettings(i.guildId);
  service.setFilter(i.guildId,filter,!settings.filters[filter],i.user.id);
  return i.update(panelPayload(i,client,filterLabels[filter]+' is now '+(!settings.filters[filter]?'ON':'OFF')+'.'));
 }
 if(i.isModalSubmit()&&action==='remove-modal'){
  const type=i.fields.getTextInputValue('type').trim().toLowerCase();
  const subjectId=i.fields.getTextInputValue('subject_id').trim();
  if(!['user','role','channel'].includes(type)||!/^\d{17,20}$/.test(subjectId))return i.reply({content:'Enter a valid type (user, role or channel) and a valid Discord ID.',ephemeral:true});
  const removed=service.removeExemption(i.guildId,type,subjectId,i.user.id);
  return i.update(panelPayload(i,client,removed?'Exemption removed.':'No matching exemption was found.'));
 }
 if(!i.isButton())return;
 if(action==='enable'||action==='disable'){
  const enabled=action==='enable';
  service.setEnabled(i.guildId,enabled,i.user.id);
  return i.update(panelPayload(i,client,'AutoMod is now '+(enabled?'ENABLED':'DISABLED')+'.'));
 }
 if(action==='remove'){
  const modal=new ModalBuilder().setCustomId(id('remove-modal')).setTitle('Remove AutoMod Exemption');
  const type=new TextInputBuilder().setCustomId('type').setLabel('Subject type: user, role or channel').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(7);
  const subject=new TextInputBuilder().setCustomId('subject_id').setLabel('Discord ID').setStyle(TextInputStyle.Short).setRequired(true).setMinLength(17).setMaxLength(20);
  modal.addComponents(new ActionRowBuilder().addComponents(type),new ActionRowBuilder().addComponents(subject));
  return i.showModal(modal);
 }
}
