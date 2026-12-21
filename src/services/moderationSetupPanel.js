import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder,
  PermissionsBitField, SlashCommandBuilder, TextInputBuilder, TextInputStyle
} from 'discord.js';
import { createModerationToolsService } from './moderationTools.js';
import { createModerationService } from './moderation.js';
import { hasInteractionPermission } from './access.js';

const PREFIX='demon:moderationpanel:';
const MANAGE=PermissionsBitField.Flags.ManageGuild;

function panelPayload(i,client,notice=''){
 try {
 let tools,moderation;
 try { tools=createModerationToolsService(client.database); moderation=createModerationService(client.database); }
 catch(error) {
  client.logger?.error('Moderation panel service initialization failed',{guildId:i.guildId,error:error.message});
  const payload={content:'DEMON could not load moderation settings because of an internal error. No records were changed; try again later.',ephemeral:true};
  if(i.deferred||i.replied)return i.followUp(payload);
  return i.reply(payload);
 }
 const threshold=tools.getWarningThreshold(i.guildId),lockdowns=tools.listLockdowns(i.guildId),cases=moderation.listRecentCases(i.guildId,5);
 const caseLines=cases.length?cases.map(row=>'#'+row.case_number+' • '+row.action.toUpperCase()+' • <@'+row.target_id+'>').join('\n'):'No moderation cases recorded.';
 const lockLines=lockdowns.length?lockdowns.slice(0,10).map(row=>'<#'+row.channel_id+'> • locked by <@'+row.locked_by+'>').join('\n'):'No active DEMON lockdowns.';
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Moderation Control Center')
  .setDescription((notice?notice+'\n\n':'')+'Manage moderation configuration and review activity. Member actions such as ban, kick, timeout and warn remain available as separate moderation commands.')
  .addFields(
   {name:'Warning notification threshold',value:String(threshold)+' recorded warnings',inline:true},
   {name:'Active channel lockdowns',value:String(lockdowns.length),inline:true},
   {name:'Recent moderation cases',value:caseLines},
   {name:'Lockdown review',value:lockLines}
  ).setFooter({text:i.guild.name+' • Manage Server permission required.'});
 const row=new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(PREFIX+'warning').setLabel('Warning Threshold').setStyle(ButtonStyle.Primary),
  new ButtonBuilder().setCustomId(PREFIX+'cases').setLabel('Recent Cases').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId(PREFIX+'lockdowns').setLabel('Active Lockdowns').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId(PREFIX+'refresh').setLabel('Refresh').setStyle(ButtonStyle.Secondary)
 );
 return {embeds:[embed],components:[row],ephemeral:true};
 } catch(error) {
  client.logger?.error('Moderation panel data load failed',{guildId:i.guildId,error:error.message});
  return {content:'DEMON could not load the Moderation Control Center because of an internal error. No records were changed; try again later.',ephemeral:true};
 }
}

export function buildModerationSetupPanel(i,client){return panelPayload(i,client);}

export function createModerationSetupCommand(){
 return {
  category:'moderation',
  data:new SlashCommandBuilder().setName('moderation').setDescription('Moderation tools and configuration.')
   .addSubcommand(s=>s.setName('setup').setDescription('Open the Moderation Control Center.')),
  async execute(i,client){
   if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
   if(!hasInteractionPermission(i,MANAGE,client.database))return i.reply({content:'You need Manage Server permission.',ephemeral:true});
   try { return i.reply(buildModerationSetupPanel(i,client)); }
   catch(error) {
    client.logger?.error('Moderation panel could not be opened',{guildId:i.guildId,error:error.message});
    return i.reply({content:'DEMON could not open the Moderation Control Center because of an internal error. Try again later.',ephemeral:true});
   }
  }
 };
}

export async function handleModerationSetupPanel(i,client){
 if(!i.inGuild()||!hasInteractionPermission(i,MANAGE,client.database)){
  const payload={content:'You need Manage Server permission to use the Moderation Control Center.',ephemeral:true};
  if(i.deferred||i.replied)return i.followUp(payload);
  return i.reply(payload);
 }
 const action=i.customId.slice(PREFIX.length);
 const tools=createModerationToolsService(client.database),moderation=createModerationService(client.database);
 if(i.isModalSubmit()&&action==='warning-modal'){
  const count=Number(i.fields.getTextInputValue('count'));
  try{tools.setWarningThreshold(i.guildId,count,i.user.id);}
  catch(error){
   if(error instanceof TypeError||error instanceof RangeError)return i.reply({content:error.message,ephemeral:true});
   client.logger?.error('Moderation warning threshold save failed',{guildId:i.guildId,error:error.message});
   return i.reply({content:'DEMON could not save this setting because of an internal error. No partial configuration was saved. Please try again later.',ephemeral:true});
  }
  return i.update(panelPayload(i,client,'Warning notification threshold saved. No automatic punishment is configured.'));
 }
 if(!i.isButton())return;
 if(action==='warning'){
  const modal=new ModalBuilder().setCustomId(PREFIX+'warning-modal').setTitle('Warning Notification Threshold');
  const input=new TextInputBuilder().setCustomId('count').setLabel('Number of warnings (1–25)')
   .setStyle(TextInputStyle.Short).setRequired(true).setMinLength(1).setMaxLength(2)
   let threshold;
   try { threshold=tools.getWarningThreshold(i.guildId); }
   catch(error) {
    client.logger?.error('Moderation warning threshold lookup failed',{guildId:i.guildId,error:error.message});
    return i.reply({content:'DEMON could not load the warning threshold because of an internal error. No records were changed; try again later.',ephemeral:true});
   }
   .setValue(String(threshold));
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return i.showModal(modal);
 }
 if(action==='cases'){
  let rows;
  try { rows=moderation.listRecentCases(i.guildId,15); }
  catch(error) {
   client.logger?.error('Moderation panel recent case lookup failed',{guildId:i.guildId,error:error.message});
   return i.reply({content:'DEMON could not load recent cases because of an internal error. Try again later.',ephemeral:true});
  }
  const description=rows.length?rows.map(row=>'**#'+row.case_number+' • '+row.action.toUpperCase()+'** • <@'+row.target_id+'>\nModerator: <@'+row.moderator_id+'> • '+row.reason).join('\n\n').slice(0,3900):'No moderation cases recorded.';
  return i.reply({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Recent Moderation Cases').setDescription(description)],ephemeral:true,allowedMentions:{parse:[]}});
 }
 if(action==='lockdowns'){
  let rows;
  try { rows=tools.listLockdowns(i.guildId); }
  catch(error) {
   client.logger?.error('Moderation panel lockdown lookup failed',{guildId:i.guildId,error:error.message});
   return i.reply({content:'DEMON could not load active lockdowns because of an internal error. Try again later.',ephemeral:true});
  }
  const description=rows.length?rows.map(row=>'<#'+row.channel_id+'> • locked by <@'+row.locked_by+'> • previous @everyone state: '+row.previous_send_messages).join('\n').slice(0,3900):'No active DEMON lockdowns.';
  return i.reply({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Active Lockdowns').setDescription(description)],ephemeral:true,allowedMentions:{parse:[]}});
 }
 if(action==='refresh')return i.update(panelPayload(i,client));
}
