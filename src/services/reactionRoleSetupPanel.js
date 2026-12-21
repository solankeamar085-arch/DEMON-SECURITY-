import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionsBitField, StringSelectMenuBuilder } from 'discord.js';
import { createHash } from 'node:crypto';
import { createReactionRoleService } from './reactionRoles.js';
const PREFIX='demon:reactionrolesetup:';
const MANAGE=PermissionsBitField.Flags.ManageRoles;
const fingerprint=row=>createHash('sha256').update(row.message_id+'|'+row.emoji_key).digest('hex').slice(0,12);
function build(i,client,notice='',selectedIndex=null){
 const rows=createReactionRoleService(client.database).list(i.guildId);
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • ReactionRole Control Center')
  .setDescription((notice?notice+'\n\n':'')+'Configure and review emoji-based role mappings. This panel is independent from AutoRole, Role Panel and TemporaryRole.')
  .addFields(
   {name:'Active mappings',value:String(rows.length),inline:true},
   {name:'How it works',value:'Members add or remove the mapped emoji reaction to receive or remove the configured role.'},
   {name:'Add mapping',value:'Use /roles reactionrole add to select a message, emoji and safe role. DEMON validates permissions and role hierarchy.'},
   {name:'Remove mapping',value:'Select a mapping and choose Remove mapping. Existing member roles are not automatically removed.'}
  ).setFooter({text:i.guild.name+' • Manage Roles required'});
 const options=rows.slice(0,25).map((x,index)=>({label:(x.emoji_display+' → role').slice(0,100),value:String(index),description:('Message '+x.message_id+' • channel '+x.channel_id).slice(0,100)}));
 const components=[];
 if(options.length)components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(PREFIX+'select').setPlaceholder('Select a reaction-role mapping').addOptions(options)));
 components.push(new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(selectedIndex!==null?PREFIX+'remove:'+selectedIndex+':'+fingerprint(rows[selectedIndex]):PREFIX+'remove').setLabel('Remove selected mapping').setStyle(ButtonStyle.Danger).setDisabled(selectedIndex===null),
  new ButtonBuilder().setCustomId(PREFIX+'refresh').setLabel('Refresh').setStyle(ButtonStyle.Secondary)
 ));
 return {embeds:[embed],components,ephemeral:true};
}
export function buildReactionRoleSetupPanel(i,client,notice=''){return build(i,client,notice);}
export async function handleReactionRoleSetupPanel(i,client){
 if(!i.inGuild()||!i.memberPermissions?.has(MANAGE)){
  const p={content:'You need Manage Roles permission to use ReactionRole setup.',ephemeral:true};
  return i.deferred||i.replied?i.followUp(p):i.reply(p);
 }
 const service=createReactionRoleService(client.database);
 if(i.isStringSelectMenu()&&i.customId===PREFIX+'select'){
  const rows=service.list(i.guildId),index=Number(i.values[0]);
  if(!Number.isInteger(index)||index<0||index>=rows.length)return i.reply({content:'Mapping not found. Refresh the panel and try again.',ephemeral:true});
  const row=rows[index];
  return i.update(build(i,client,'Selected: '+row.emoji_display+' → <@&'+row.role_id+'> in <#'+row.channel_id+'>. Removing the mapping does not remove existing member roles.',index));
 }
 if(i.isButton()&&i.customId===PREFIX+'refresh')return i.update(build(i,client));
 if(i.isButton()&&i.customId.startsWith(PREFIX+'remove:')){
  const parts=i.customId.slice((PREFIX+'remove:').length).split(':'),index=Number(parts[0]),rows=service.list(i.guildId);
  if(!Number.isInteger(index)||index<0||index>=rows.length||parts[1]!==fingerprint(rows[index]))return i.reply({content:'Mapping changed since selection. Refresh the panel and select it again.',ephemeral:true});
  const row=rows[index],removed=service.remove(i.guildId,row.message_id,row.emoji_key);
  return i.update(build(i,client,removed?'Reaction-role mapping removed. Existing member roles were left unchanged.':'Mapping no longer exists.'));
 }
}
