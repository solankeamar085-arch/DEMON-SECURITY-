import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder,
  ChannelType, EmbedBuilder, PermissionsBitField, StringSelectMenuBuilder
} from 'discord.js';
import { createLogChannelService, LOG_TYPES } from './logChannels.js';
import { hasInteractionPermission } from './access.js';

const PREFIX='demon:logspanel:';
const MANAGE=PermissionsBitField.Flags.ManageGuild;
const label=type=>type.charAt(0).toUpperCase()+type.slice(1);

function panelPayload(i,client,selectedType='security',notice=''){
 const service=createLogChannelService(client.database),rows=service.list(i.guildId);
 const fields=LOG_TYPES.map(type=>{
  const saved=rows.find(row=>row.log_type===type);
  return {name:label(type),value:saved?'<#'+saved.channel_id+'>':'Not configured',inline:true};
 });
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Logs Control Center')
  .setDescription((notice?notice+'\n\n':'')+'Choose a log category, then select its destination channel. Each category is configured independently for this server.')
  .addFields(fields).setFooter({text:i.guild.name+' • Manage Server permission required.'});
 const typeMenu=new StringSelectMenuBuilder().setCustomId(PREFIX+'type').setPlaceholder('Select log category')
  .addOptions(LOG_TYPES.map(type=>({label:label(type),value:type,default:type===selectedType})));
 const channelMenu=new ChannelSelectMenuBuilder().setCustomId(PREFIX+'channel:'+selectedType)
  .setPlaceholder('Choose destination for '+label(selectedType)+' logs')
  .setChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement);
 const refresh=new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(PREFIX+'refresh:'+selectedType).setLabel('Refresh Status').setStyle(ButtonStyle.Secondary)
 );
 return {embeds:[embed],components:[new ActionRowBuilder().addComponents(typeMenu),new ActionRowBuilder().addComponents(channelMenu),refresh],ephemeral:true};
}

export function buildLogsSetupPanel(i,client){return panelPayload(i,client);}

export async function handleLogsSetupPanel(i,client){
 if(!i.inGuild()||!hasInteractionPermission(i,MANAGE,client.database)){
  const payload={content:'You need Manage Server permission to configure log channels.',ephemeral:true};
  if(i.deferred||i.replied)return i.followUp(payload);
  return i.reply(payload);
 }
 const service=createLogChannelService(client.database);
 const parts=i.customId.slice(PREFIX.length).split(':');
 const action=parts[0],selectedType=parts[1]||'security';
 if(i.isStringSelectMenu()&&action==='type'){
  const type=i.values[0];
  if(!LOG_TYPES.includes(type))return i.reply({content:'Unknown log category.',ephemeral:true});
  return i.update(panelPayload(i,client,type));
 }
 if(i.isChannelSelectMenu()&&action==='channel'){
  if(!LOG_TYPES.includes(selectedType))return i.reply({content:'Unknown log category.',ephemeral:true});
  const channel=await i.guild.channels.fetch(i.values[0]).catch(()=>null);
  if(!channel||channel.guild?.id!==i.guildId||![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(channel.type))return i.reply({content:'Choose a text or announcement channel from this server.',ephemeral:true});
  const bot=await i.guild.members.fetchMe();
  if(!channel.permissionsFor(bot)?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks]))return i.reply({content:'DEMON needs View Channel, Send Messages and Embed Links in that channel.',ephemeral:true});
  service.set(i.guildId,selectedType,channel.id,i.user.id);
  return i.update(panelPayload(i,client,selectedType,label(selectedType)+' logs will now be sent to '+channel.toString()+'.'));
 }
 if(i.isButton()&&action==='refresh')return i.update(panelPayload(i,client,selectedType));
}
