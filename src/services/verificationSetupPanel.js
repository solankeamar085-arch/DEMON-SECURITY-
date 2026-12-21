import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder,
  ChannelType, EmbedBuilder, ModalBuilder, PermissionsBitField,
  RoleSelectMenuBuilder, TextInputBuilder, TextInputStyle
} from 'discord.js';
import { createRulesVerificationService, buildVerificationPanel } from './rulesVerification.js';
import { createRoleService } from './roles.js';
import { validateVerificationSetup, validateVerificationLogChannel } from './verificationSafety.js';

const PREFIX='demon:verifysetup:';
const MANAGE=PermissionsBitField.Flags.ManageRoles;
const val=value=>value||'none';
const customId=(action,channel,verified)=>PREFIX+[action,val(channel),val(verified)].join(':');

function panelPayload(i,client,state={}){
 const service=createRulesVerificationService(client.database),cfg=service.getVerification(i.guildId);
 const channel=state.channel??cfg?.channel_id??'none';
 const verified=state.verified??cfg?.verified_role_id??'none';
 const unverified=cfg?.unverified_role_id??'none';
 const log=cfg?.log_channel_id??'none';
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Verification Control Center')
  .setDescription('Select the verification channel and verified role, then publish the button panel. Optional unverified role and log channel can also be selected.')
  .addFields(
   {name:'Status',value:cfg?(cfg.enabled?'🟢 ENABLED':'⚪ DISABLED'):'⚪ NOT CONFIGURED',inline:true},
   {name:'Verification channel',value:channel!=='none'?'<#'+channel+'>':'Not selected',inline:true},
   {name:'Verified role',value:verified!=='none'?'<@&'+verified+'>':'Not selected',inline:true},
   {name:'Unverified role',value:unverified!=='none'?'<@&'+unverified+'>':'Not configured',inline:true},
   {name:'Log channel',value:log!=='none'?'<#'+log+'>':'Not configured',inline:true},
   {name:'Panel message',value:(cfg?.message||'Press Verify below to receive access to the server.').slice(0,900)},
   {name:'Banner',value:cfg?.banner_url?'Configured':'Not configured'}
  ).setFooter({text:i.guild.name+' • Manage Roles permission required.'});
 const row1=new ActionRowBuilder().addComponents(
  new ChannelSelectMenuBuilder().setCustomId(customId('channel',channel,verified)).setPlaceholder('Select verification channel').setChannelTypes(ChannelType.GuildText)
 );
 const row2=new ActionRowBuilder().addComponents(
  new RoleSelectMenuBuilder().setCustomId(customId('verified',channel,verified)).setPlaceholder('Select verified role').setMinValues(1).setMaxValues(1)
 );
 const row3=new ActionRowBuilder().addComponents(
  new RoleSelectMenuBuilder().setCustomId(customId('unverified',channel,verified)).setPlaceholder('Optional: select unverified role').setMinValues(1).setMaxValues(1)
 );
 const row4=new ActionRowBuilder().addComponents(
  new ChannelSelectMenuBuilder().setCustomId(customId('log',channel,verified)).setPlaceholder('Optional: select verification log channel').setChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement)
 );
 const row5=new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(customId('publish',channel,verified)).setLabel(cfg?'Save & Publish':'Publish Verification').setStyle(ButtonStyle.Success).setDisabled(channel==='none'||verified==='none'),
  new ButtonBuilder().setCustomId(customId('toggle',channel,verified)).setLabel(cfg?.enabled?'Disable':'Enable').setStyle(cfg?.enabled?ButtonStyle.Danger:ButtonStyle.Secondary).setDisabled(!cfg),
  new ButtonBuilder().setCustomId(customId('message',channel,verified)).setLabel('Edit Message').setStyle(ButtonStyle.Primary).setDisabled(!cfg),
  new ButtonBuilder().setCustomId(customId('banner',channel,verified)).setLabel('Set Banner URL').setStyle(ButtonStyle.Secondary).setDisabled(!cfg),
  new ButtonBuilder().setCustomId(customId('clear-banner',channel,verified)).setLabel('Clear Banner').setStyle(ButtonStyle.Secondary).setDisabled(!cfg?.banner_url)
 );
 return {embeds:[embed],components:[row1,row2,row3,row4,row5],ephemeral:true};
}

async function publish(i,client,cfg){
 try{
  const [channel,bot]=await Promise.all([
   i.guild.channels.fetch(cfg.channel_id),
   i.guild.members.fetchMe()
  ]);
  if(!channel||channel.guild?.id!==i.guildId||channel.type!==ChannelType.GuildText)return {ok:false,reason:'Verification channel is unavailable.'};
  if(!channel.permissionsFor(bot)?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks]))return {ok:false,reason:'DEMON needs View Channel, Send Messages and Embed Links in the verification channel.'};
  const message=await channel.send(buildVerificationPanel(cfg,i.guild.name));
  createRulesVerificationService(client.database).setVerificationPanelMessage(i.guildId,message.id);
  return {ok:true,channel,message};
 }catch(error){
  client.logger?.warn?.('Verification panel publish failed',{guildId:i.guildId,channelId:cfg.channel_id,error:error.message});
  return {ok:false,reason:'DEMON could not publish the verification panel. Check channel access and try again.'};
 }
}

export function buildVerificationSetupPanel(i,client){return panelPayload(i,client);}

export async function handleVerificationSetupPanel(i,client){
 if(!i.inGuild()||!i.memberPermissions?.has(MANAGE)){
  const payload={content:'You need Manage Roles permission to use the Verification Control Center.',ephemeral:true};
  if(i.deferred||i.replied)return i.followUp(payload);
  return i.reply(payload);
 }
 const service=createRulesVerificationService(client.database);
 const [, , action, channelId, verifiedId]=i.customId.split(':');
 const state={channel:channelId,verified:verifiedId};
 if(i.isChannelSelectMenu()){
  const selected=await i.guild.channels.fetch(i.values[0]).catch(()=>null);
  if(!selected||selected.guild?.id!==i.guildId)return i.reply({content:'Choose a channel from this server.',ephemeral:true});
  if(action==='channel'&&selected.type!==ChannelType.GuildText)return i.reply({content:'Verification requires a text channel.',ephemeral:true});
  if(action==='log'){
   if(![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(selected.type))return i.reply({content:'Choose a text or announcement channel for verification logs.',ephemeral:true});
   const cfg=service.getVerification(i.guildId);if(!cfg)return i.reply({content:'Publish the initial verification panel before setting an optional log channel.',ephemeral:true});
   const logValidation=await validateVerificationLogChannel(i.guild,selected.id);
   if(!logValidation.ok)return i.reply({content:logValidation.reason,ephemeral:true});
   service.saveVerification({guildId:i.guildId,channelId:cfg.channel_id,verifiedRoleId:cfg.verified_role_id,unverifiedRoleId:cfg.unverified_role_id,logChannelId:selected.id,message:cfg.message,bannerUrl:cfg.banner_url,actorId:i.user.id});
   if(!cfg.enabled)service.setVerificationEnabled(i.guildId,false,i.user.id);
   return i.update(panelPayload(i,client,state,'Verification log channel saved.'));
  }
  state.channel=selected.id;
  return i.update(panelPayload(i,client,state));
 }
 if(i.isRoleSelectMenu()){
  const role=await i.guild.roles.fetch(i.values[0]).catch(()=>null),bot=await i.guild.members.fetchMe();
  if(!role||role.id===i.guildId||role.managed||role.position>=bot.roles.highest.position)return i.reply({content:'Choose a normal role below DEMON’s highest role.',ephemeral:true});
  if(['verified','unverified'].includes(action)&&createRoleService(client.database).isRoleProtected(i.guildId,role.id))return i.reply({content:'This role is protected and cannot be managed by verification.',ephemeral:true});
  if(action==='unverified'){
   const cfg=service.getVerification(i.guildId);if(!cfg)return i.reply({content:'Publish the initial verification panel before setting an optional unverified role.',ephemeral:true});
   if(role.id===cfg.verified_role_id)return i.reply({content:'Verified and unverified roles must be different.',ephemeral:true});
   service.saveVerification({guildId:i.guildId,channelId:cfg.channel_id,verifiedRoleId:cfg.verified_role_id,unverifiedRoleId:role.id,logChannelId:cfg.log_channel_id,message:cfg.message,bannerUrl:cfg.banner_url,actorId:i.user.id});
   if(!cfg.enabled)service.setVerificationEnabled(i.guildId,false,i.user.id);
   return i.update(panelPayload(i,client,state,'Unverified role saved.'));
  }
  state.verified=role.id;
  return i.update(panelPayload(i,client,state));
 }
 if(i.isModalSubmit()){
  const cfg=service.getVerification(i.guildId);
  if(!cfg)return i.reply({content:'Publish the initial verification panel before editing its message or banner.',ephemeral:true});
  if(action==='message-modal'){
   const message=i.fields.getTextInputValue('message').trim();
   if(!message)return i.reply({content:'Verification message cannot be empty.',ephemeral:true});
   const updated=service.saveVerification({guildId:i.guildId,channelId:cfg.channel_id,verifiedRoleId:cfg.verified_role_id,unverifiedRoleId:cfg.unverified_role_id,logChannelId:cfg.log_channel_id,message,bannerUrl:cfg.banner_url,actorId:i.user.id});
   if(!cfg.enabled)service.setVerificationEnabled(i.guildId,false,i.user.id);
   const result=await publish(i,client,updated);
   if(!result.ok){service.setVerificationEnabled(i.guildId,false,i.user.id);return i.reply({content:result.reason+' Verification has been disabled until publishing succeeds.',ephemeral:true});}
   return i.update(panelPayload(i,client,state));
  }
  if(action==='banner-modal'){
   const raw=i.fields.getTextInputValue('banner_url').trim();let bannerUrl=null;
   if(raw){try{const parsed=new URL(raw);if(parsed.protocol!=='https:')throw new Error();bannerUrl=parsed.toString();}catch{return i.reply({content:'Enter a valid HTTPS image URL or leave it blank to clear.',ephemeral:true});}}
   const updated=service.saveVerification({guildId:i.guildId,channelId:cfg.channel_id,verifiedRoleId:cfg.verified_role_id,unverifiedRoleId:cfg.unverified_role_id,logChannelId:cfg.log_channel_id,message:cfg.message,bannerUrl,actorId:i.user.id});
   if(!cfg.enabled)service.setVerificationEnabled(i.guildId,false,i.user.id);
   const result=await publish(i,client,updated);
   if(!result.ok){service.setVerificationEnabled(i.guildId,false,i.user.id);return i.reply({content:result.reason+' Verification has been disabled until publishing succeeds.',ephemeral:true});}
   return i.update(panelPayload(i,client,state));
  }
 }
 if(!i.isButton())return;
 if(action==='publish'){
  if(channelId==='none'||verifiedId==='none')return i.reply({content:'Select both a verification channel and verified role first.',ephemeral:true});
  const bot=await i.guild.members.fetchMe();
  if(!bot.permissions.has(MANAGE)||!bot.permissions.has(PermissionsBitField.Flags.SendMessages)||!bot.permissions.has(PermissionsBitField.Flags.EmbedLinks))return i.reply({content:'DEMON needs Manage Roles, Send Messages and Embed Links permissions.',ephemeral:true});
  const verified=await i.guild.roles.fetch(verifiedId).catch(()=>null);
  const current=service.getVerification(i.guildId);
  const unverified=current?.unverified_role_id?await i.guild.roles.fetch(current.unverified_role_id).catch(()=>null):null;
  if(!verified||verified.managed||verified.id===i.guildId||verified.position>=bot.roles.highest.position||createRoleService(client.database).isRoleProtected(i.guildId,verified.id))return i.reply({content:'Verified role is unavailable, protected or above DEMON’s highest role.',ephemeral:true});
  if(unverified&&(unverified.managed||unverified.id===i.guildId||unverified.id===verified.id||unverified.position>=bot.roles.highest.position||createRoleService(client.database).isRoleProtected(i.guildId,unverified.id)))return i.reply({content:'Unverified role must be a separate, unprotected normal role below DEMON’s highest role.',ephemeral:true});
  const candidate={guild_id:i.guildId,channel_id:channelId,verified_role_id:verified.id,unverified_role_id:unverified?.id||null};
  const validation=await validateVerificationSetup(i.guild,candidate,client.database);
  if(!validation.ok)return i.reply({content:validation.reason,ephemeral:true});
  const cfg=service.saveVerification({guildId:i.guildId,channelId,verifiedRoleId:verified.id,unverifiedRoleId:unverified?.id||null,logChannelId:current?.log_channel_id||null,message:current?.message||'Press Verify below to receive access to the server.',bannerUrl:current?.banner_url||null,actorId:i.user.id});
  const result=await publish(i,client,cfg);
  if(!result.ok){service.setVerificationEnabled(i.guildId,false,i.user.id);return i.reply({content:result.reason,ephemeral:true});}
  service.setVerificationEnabled(i.guildId,true,i.user.id);
  return i.update(panelPayload(i,client,{channel:cfg.channel_id,verified:cfg.verified_role_id},'Verification panel published and enabled in '+result.channel.toString()+'.'));
 }
 if(action==='toggle'){
  const cfg=service.getVerification(i.guildId);
  if(!cfg)return i.reply({content:'Publish the verification panel first.',ephemeral:true});
  if(!cfg.enabled){
   if(!cfg.panel_message_id)return i.reply({content:'Publish the verification panel before enabling verification.',ephemeral:true});
   const validation=await validateVerificationSetup(i.guild,cfg,client.database);
   if(!validation.ok)return i.reply({content:validation.reason,ephemeral:true});
  }
  service.setVerificationEnabled(i.guildId,!cfg.enabled,i.user.id);
  return i.update(panelPayload(i,client,state,'Verification is now '+(!cfg.enabled?'ENABLED':'DISABLED')+'.'));
 }
 if(action==='message'){
  const cfg=service.getVerification(i.guildId);if(!cfg)return i.reply({content:'Publish the panel first.',ephemeral:true});
  const modal=new ModalBuilder().setCustomId(customId('message-modal',channelId,verifiedId)).setTitle('Edit Verification Message');
  const input=new TextInputBuilder().setCustomId('message').setLabel('Panel message').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1500).setValue(cfg.message||'');
  modal.addComponents(new ActionRowBuilder().addComponents(input));return i.showModal(modal);
 }
 if(action==='banner'){
  const cfg=service.getVerification(i.guildId);if(!cfg)return i.reply({content:'Publish the panel first.',ephemeral:true});
  const modal=new ModalBuilder().setCustomId(customId('banner-modal',channelId,verifiedId)).setTitle('Set Verification Banner');
  const input=new TextInputBuilder().setCustomId('banner_url').setLabel('HTTPS image URL (blank clears)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(1000).setValue(cfg.banner_url||'');
  modal.addComponents(new ActionRowBuilder().addComponents(input));return i.showModal(modal);
 }
 if(action==='clear-banner'){
  const cfg=service.getVerification(i.guildId);if(!cfg)return i.reply({content:'Publish the panel first.',ephemeral:true});
  const updated=service.saveVerification({guildId:i.guildId,channelId:cfg.channel_id,verifiedRoleId:cfg.verified_role_id,unverifiedRoleId:cfg.unverified_role_id,logChannelId:cfg.log_channel_id,message:cfg.message,bannerUrl:null,actorId:i.user.id});
  if(!cfg.enabled)service.setVerificationEnabled(i.guildId,false,i.user.id);
  const result=await publish(i,client,updated);if(!result.ok){service.setVerificationEnabled(i.guildId,false,i.user.id);return i.reply({content:result.reason+' Verification has been disabled until publishing succeeds.',ephemeral:true});}
  return i.update(panelPayload(i,client,state,'Verification banner cleared.'));
 }
}
