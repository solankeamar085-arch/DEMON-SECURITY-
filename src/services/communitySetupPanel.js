import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder,
  ChannelType, EmbedBuilder, ModalBuilder, PermissionsBitField,
  TextInputBuilder, TextInputStyle
} from 'discord.js';
import { createCommunityService, buildPollPayload } from './community.js';
import { hasInteractionPermission } from './access.js';

const PREFIX='demon:communitysetup:';
const MANAGE=PermissionsBitField.Flags.ManageGuild;
const id=(action,pollChannel='none')=>PREFIX+action+':'+(pollChannel||'none');

function panelPayload(i,client,pollChannel='none',notice=''){
 const service=createCommunityService(client.database),suggestion=service.suggestionSettings(i.guildId);
 const suggestions=service.listSuggestions(i.guildId,5),polls=service.listPolls(i.guildId,5);
 const openPolls=polls.filter(row=>row.status==='open').length;
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Community Control Center')
  .setDescription((notice?notice+'\n\n':'')+'Configure the suggestion destination and publish community polls. Suggestion review and poll closing remain available as separate commands.')
  .addFields(
   {name:'Suggestion channel',value:suggestion?'<#'+suggestion.channel_id+'>':'Not configured',inline:true},
   {name:'Poll publish channel',value:pollChannel!=='none'?'<#'+pollChannel+'>':'Select below',inline:true},
   {name:'Recent suggestions',value:String(suggestions.length),inline:true},
   {name:'Recent polls',value:String(polls.length)+' • '+openPolls+' open',inline:true}
  ).setFooter({text:i.guild.name+' • Manage Server permission required.'});
 const suggestionMenu=new ChannelSelectMenuBuilder().setCustomId(id('suggestion-channel',pollChannel))
  .setPlaceholder('Select suggestion channel').setChannelTypes(ChannelType.GuildText);
 const pollMenu=new ChannelSelectMenuBuilder().setCustomId(id('poll-channel',pollChannel))
  .setPlaceholder('Select poll publish channel').setChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement);
 const actions=new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(id('create-poll',pollChannel)).setLabel('Create Poll').setStyle(ButtonStyle.Success).setDisabled(pollChannel==='none'),
  new ButtonBuilder().setCustomId(id('suggestions',pollChannel)).setLabel('Recent Suggestions').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId(id('polls',pollChannel)).setLabel('Recent Polls').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId(id('refresh',pollChannel)).setLabel('Refresh').setStyle(ButtonStyle.Secondary)
 );
 return {embeds:[embed],components:[new ActionRowBuilder().addComponents(suggestionMenu),new ActionRowBuilder().addComponents(pollMenu),actions],ephemeral:true};
}

export function buildCommunitySetupPanel(i,client){return panelPayload(i,client);}

export async function handleCommunitySetupPanel(i,client){
 if(!i.inGuild()||!hasInteractionPermission(i,MANAGE,client.database)){
  const payload={content:'You need Manage Server permission to use the Community Control Center.',ephemeral:true};
  if(i.deferred||i.replied)return i.followUp(payload);
  return i.reply(payload);
 }
 const service=createCommunityService(client.database),parts=i.customId.slice(PREFIX.length).split(':');
 const action=parts[0],pollChannel=parts[1]||'none';
 if(i.isChannelSelectMenu()){
  const channel=await i.guild.channels.fetch(i.values[0]).catch(()=>null);
  if(!channel||channel.guild?.id!==i.guildId||![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(channel.type))return i.reply({content:'Choose a text or announcement channel from this server.',ephemeral:true});
  if(action==='suggestion-channel'){
   const bot=await i.guild.members.fetchMe();
   if(!channel.permissionsFor(bot)?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks]))return i.reply({content:'DEMON needs View Channel, Send Messages and Embed Links in that suggestion channel.',ephemeral:true});
   service.setSuggestionChannel(i.guildId,channel.id,i.user.id);
   return i.update(panelPayload(i,client,pollChannel,'Suggestion channel saved.'));
  }
  if(action==='poll-channel'){
   const bot=await i.guild.members.fetchMe();
   if(!channel.permissionsFor(bot)?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks]))return i.reply({content:'DEMON needs View Channel, Send Messages and Embed Links in that poll channel.',ephemeral:true});
   return i.update(panelPayload(i,client,channel.id,'Poll publish channel selected.'));
  }
 }
 if(i.isModalSubmit()&&action==='poll-modal'){
  if(pollChannel==='none')return i.reply({content:'Select a poll channel first.',ephemeral:true});
  const channel=await i.guild.channels.fetch(pollChannel).catch(()=>null),bot=await i.guild.members.fetchMe();
  if(!channel||!channel.permissionsFor(bot)?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks]))return i.reply({content:'Poll channel is unavailable or DEMON lacks permission.',ephemeral:true});
  const question=i.fields.getTextInputValue('question').trim();
  const options=i.fields.getTextInputValue('options').split(';').map(value=>value.trim()).filter(Boolean);
  const rawDuration=i.fields.getTextInputValue('duration').trim(),hours=rawDuration?Number(rawDuration):null;
  if(!question||options.length<2||options.length>5||options.some(value=>value.length>80)||new Set(options.map(value=>value.toLowerCase())).size!==options.length)return i.reply({content:'Enter a question and 2–5 unique options separated by semicolons (each 1–80 characters).',ephemeral:true});
  if(hours!==null&&(!Number.isInteger(hours)||hours<1||hours>168))return i.reply({content:'Duration must be 1–168 hours, or blank for no automatic end time.',ephemeral:true});
  const endsAt=hours?new Date(Date.now()+hours*3600000).toISOString():null;
  const row=service.createPoll({guildId:i.guildId,channelId:channel.id,creatorId:i.user.id,question,options,endsAt});
  let sent=null;
  try {
   sent=await channel.send(buildPollPayload(row));
   const saved=client.database.prepare('UPDATE community_polls SET message_id=? WHERE poll_id=? AND guild_id=? AND status=\'open\' AND message_id IS NULL').run(sent.id,row.poll_id,i.guildId);
   if(saved.changes!==1)throw new Error('Poll message reference was not saved.');
  } catch(error) {
   if(sent) {
    try { await sent.delete('Rolling back DEMON poll because its database reference could not be saved'); }
    catch(cleanupError) {
     client.logger?.error?.('Community poll message rollback failed',{guildId:i.guildId,pollId:row.poll_id,error:cleanupError?.message||String(cleanupError)});
    }
   }
   const removed=service.deleteUnpublishedPoll(row.poll_id,i.guildId);
   client.logger?.error?.('Community setup poll publish failed',{guildId:i.guildId,pollId:row.poll_id,recordRemoved:removed,error:error?.message||String(error)});
   return i.update(panelPayload(i,client,pollChannel,'Poll could not be published safely. DEMON rolled back the incomplete poll record; please try again.'));
  }
  return i.update(panelPayload(i,client,pollChannel,'Poll #'+row.poll_id+' published in '+channel.toString()+'.'));
 }
 if(!i.isButton())return;
 if(action==='create-poll'){
  if(pollChannel==='none')return i.reply({content:'Select a poll channel first.',ephemeral:true});
  const modal=new ModalBuilder().setCustomId(id('poll-modal',pollChannel)).setTitle('Create Community Poll');
  const question=new TextInputBuilder().setCustomId('question').setLabel('Poll question').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(200);
  const options=new TextInputBuilder().setCustomId('options').setLabel('2–5 options separated by semicolons').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(400);
  const duration=new TextInputBuilder().setCustomId('duration').setLabel('Duration in hours (1–168; blank = no end)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(3);
  modal.addComponents(new ActionRowBuilder().addComponents(question),new ActionRowBuilder().addComponents(options),new ActionRowBuilder().addComponents(duration));
  return i.showModal(modal);
 }
 if(action==='suggestions'){
  const rows=service.listSuggestions(i.guildId,15);
  const description=rows.length?rows.map(row=>'**#'+row.suggestion_id+' • '+row.status.toUpperCase()+'** • <@'+row.author_id+'>\n'+row.content.slice(0,180)).join('\n\n').slice(0,3900):'No suggestions yet.';
  return i.reply({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Recent Suggestions').setDescription(description)],ephemeral:true,allowedMentions:{parse:[]}});
 }
 if(action==='polls'){
  const rows=service.listPolls(i.guildId,15);
  const description=rows.length?rows.map(row=>'**#'+row.poll_id+' • '+row.status.toUpperCase()+'**\n'+row.question).join('\n\n').slice(0,3900):'No polls found.';
  return i.reply({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Recent Polls').setDescription(description)],ephemeral:true,allowedMentions:{parse:[]}});
 }
 if(action==='refresh')return i.update(panelPayload(i,client,pollChannel));
}
