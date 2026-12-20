import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionsBitField, StringSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType } from 'discord.js';
import { createRolePanelService, buildRolePanelMessage } from './rolePanels.js';
const P='demon:rolepanelsetup:', MANAGE=PermissionsBitField.Flags.ManageRoles;
const CH=[PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks];
function overview(i,client,notice=''){
 const panels=createRolePanelService(client.database).list(i.guildId);
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Role Panel Control Center')
  .setDescription((notice?notice+'\n\n':'')+'Create, review, publish and remove self-service role panels. Independent from AutoRole, ReactionRole and TemporaryRole.')
  .addFields({name:'Saved panels',value:String(panels.length),inline:true},{name:'Published',value:String(panels.filter(x=>x.message_id).length),inline:true},{name:'Drafts',value:String(panels.filter(x=>!x.message_id).length),inline:true},{name:'Create',value:'Use /rolepanel create to save a draft with 1–5 safe roles.'},{name:'Manage',value:'Select a saved panel to view details, publish or delete it.'})
  .setFooter({text:i.guild.name+' • Manage Roles required'});
 const opts=panels.slice(0,25).map(x=>({label:x.title.slice(0,100),value:x.panel_id,description:x.message_id?'Published':'Draft'}));
 const components=[];
 if(opts.length)components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(P+'select').setPlaceholder('Choose a saved role panel').addOptions(opts)));
 components.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(P+'refresh').setLabel('Refresh').setStyle(ButtonStyle.Secondary)));
 return {embeds:[embed],components,ephemeral:true};
}
function detail(i,panel,notice=''){
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • '+panel.title).setDescription((notice?notice+'\n\n':'')+panel.description)
 .addFields({name:'Panel ID',value:'\x60'+panel.panel_id+'\x60',inline:true},{name:'Status',value:panel.message_id?'Published':'Draft',inline:true},{name:'Configured roles',value:panel.roles.map(r=>'<@&'+r.role_id+'> — '+r.label).join('\n').slice(0,1000)||'None'},{name:'Published location',value:panel.channel_id?'<#'+panel.channel_id+'>':'Not published'});
 return {embeds:[embed],ephemeral:true,components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(P+'publish:'+panel.panel_id).setLabel('Publish / Republish').setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId(P+'delete:'+panel.panel_id).setLabel('Delete').setStyle(ButtonStyle.Danger),new ButtonBuilder().setCustomId(P+'back').setLabel('Back').setStyle(ButtonStyle.Secondary))]};
}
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
 const sent=await channel.send(payload);service.setPublished(id,i.guildId,channel.id,sent.id);
 return i.update(detail(i,service.get(id,i.guildId),'Published successfully in <#'+channel.id+'>.'));
}
export async function handleRolePanelSetupPanel(i,client){
 if(!i.inGuild()||!i.memberPermissions?.has(MANAGE)){const p={content:'You need Manage Roles permission to use Role Panel setup.',ephemeral:true};return i.deferred||i.replied?i.followUp(p):i.reply(p);}
 const service=createRolePanelService(client.database),idFrom=(prefix)=>i.customId.slice((P+prefix).length);
 if(i.isStringSelectMenu()&&i.customId===P+'select'){const p=service.get(i.values[0],i.guildId);return p?i.update(detail(i,p)):i.reply({content:'Panel not found in this server.',ephemeral:true});}
 if(i.isButton()&&(i.customId===P+'refresh'||i.customId===P+'back'))return i.update(overview(i,client));
 if(i.isButton()&&i.customId.startsWith(P+'publish:')){const id=idFrom('publish:');if(!service.get(id,i.guildId))return i.reply({content:'Panel not found.',ephemeral:true});return i.update({content:'Choose the text channel for this role panel.',embeds:[],components:[new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId(P+'channel:'+id).setPlaceholder('Select a text channel').setChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement).setMinValues(1).setMaxValues(1)),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(P+'back').setLabel('Cancel').setStyle(ButtonStyle.Secondary))]});}
 if(i.isChannelSelectMenu()&&i.customId.startsWith(P+'channel:'))return publish(i,client,idFrom('channel:'),i.values[0]);
 if(i.isButton()&&i.customId.startsWith(P+'delete:')){const id=idFrom('delete:'),p=service.get(id,i.guildId);if(!p)return i.reply({content:'Panel not found.',ephemeral:true});return i.update({content:'Delete **'+p.title+'** and remove its published message when accessible? This cannot be undone.',embeds:[],components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(P+'confirm:'+id).setLabel('Confirm delete').setStyle(ButtonStyle.Danger),new ButtonBuilder().setCustomId(P+'cancel:'+id).setLabel('Cancel').setStyle(ButtonStyle.Secondary))]});}
 if(i.isButton()&&i.customId.startsWith(P+'cancel:')){const p=service.get(idFrom('cancel:'),i.guildId);return p?i.update(detail(i,p,'Deletion cancelled.')):i.update(overview(i,client,'Panel no longer exists.'));}
 if(i.isButton()&&i.customId.startsWith(P+'confirm:')){const id=idFrom('confirm:'),p=service.get(id,i.guildId);if(!p)return i.update(overview(i,client,'Panel no longer exists.'));if(p.channel_id&&p.message_id){const ch=await i.guild.channels.fetch(p.channel_id).catch(()=>null);if(ch?.isTextBased())await ch.messages.delete(p.message_id).catch(()=>{});}service.remove(id,i.guildId);return i.update(overview(i,client,'Deleted **'+p.title+'**.'));}
}
