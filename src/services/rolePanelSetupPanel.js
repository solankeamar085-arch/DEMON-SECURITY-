import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionsBitField, StringSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType } from 'discord.js';
import { createRolePanelService } from './rolePanels.js';
const PREFIX='demon:rolepanelsetup:';
const MANAGE=PermissionsBitField.Flags.ManageRoles;
function build(i,client,notice=''){
 const rows=createRolePanelService(client.database).list(i.guildId);
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Role Panel Control Center')
  .setDescription((notice?notice+'\n\n':'')+'Manage self-service role panels for this server. This panel is independent from AutoRole, ReactionRole and TemporaryRole.')
  .addFields(
   {name:'Saved panels',value:String(rows.length),inline:true},
   {name:'Published',value:String(rows.filter(x=>x.message_id).length),inline:true},
   {name:'Drafts',value:String(rows.filter(x=>!x.message_id).length),inline:true},
   {name:'Create a panel',value:'Use /rolepanel create to build a draft with up to five safe roles.'},
   {name:'Publish',value:'Use /rolepanel publish with a saved panel ID and target channel.'}
  ).setFooter({text:i.guild.name+' • Manage Roles required'});
 const options=rows.slice(0,25).map(x=>({label:x.title.slice(0,100),value:x.panel_id,description:x.message_id?'Published':'Draft'}));
 const components=[];
 if(options.length)components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(PREFIX+'select').setPlaceholder('Select a saved role panel').addOptions(options)));
 components.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(PREFIX+'refresh').setLabel('Refresh').setStyle(ButtonStyle.Secondary)));
 return {embeds:[embed],components,ephemeral:true};
}
export function buildRolePanelSetupPanel(i,client,notice=''){return build(i,client,notice);}
export async function handleRolePanelSetupPanel(i,client){
 if(!i.inGuild()||!i.memberPermissions?.has(MANAGE)){
  const p={content:'You need Manage Roles permission to use Role Panel setup.',ephemeral:true};
  return i.deferred||i.replied?i.followUp(p):i.reply(p);
 }
 const service=createRolePanelService(client.database);
 if(i.isStringSelectMenu()&&i.customId===PREFIX+'select'){
  const panel=service.get(i.values[0],i.guildId);
  if(!panel)return i.reply({content:'Panel not found in this server.',ephemeral:true});
  return i.update(build(i,client,'Selected panel: '+panel.title+'. Use the operational publish/delete commands with its ID.'));
 }
 if(i.isButton()&&i.customId===PREFIX+'refresh')return i.update(build(i,client));
}
