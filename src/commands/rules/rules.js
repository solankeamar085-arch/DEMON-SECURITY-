import {SlashCommandBuilder,PermissionsBitField,ChannelType} from 'discord.js';
import {createRulesVerificationService,buildRulesPanel,imageAttachment} from '../../services/rulesVerification.js';
export default {
 category:'rules',
 data:new SlashCommandBuilder().setName('rules').setDescription('Configure and publish your server rules panel.')
 .addSubcommand(s=>s.setName('setup').setDescription('Create or update the rules panel.')
  .addChannelOption(o=>o.setName('channel').setDescription('Panel channel').addChannelTypes(ChannelType.GuildText).setRequired(true))
  .addStringOption(o=>o.setName('title').setDescription('Panel title').setMaxLength(256).setRequired(true))
  .addStringOption(o=>o.setName('description').setDescription('Your server rules').setMaxLength(4000).setRequired(true))
  .addAttachmentOption(o=>o.setName('banner').setDescription('Optional banner image')))
 .addSubcommand(s=>s.setName('status').setDescription('Show rules panel configuration.'))
 .addSubcommand(s=>s.setName('publish').setDescription('Publish the saved rules panel again.')),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(!i.memberPermissions.has(PermissionsBitField.Flags.ManageGuild))return i.reply({content:'You need Manage Server permission.',ephemeral:true});
  const svc=createRulesVerificationService(client.database),sub=i.options.getSubcommand();
  if(sub==='status'){const r=svc.getRules(i.guildId);return i.reply({content:r?'Rules panel configured in <#'+r.channel_id+'>.':'Rules panel is not configured. Run /rules setup.',ephemeral:true});}
  let row=svc.getRules(i.guildId);
  if(sub==='setup'){
   let banner;try{banner=imageAttachment(i,'banner');}catch(e){return i.reply({content:e.message,ephemeral:true});}
   const channel=i.options.getChannel('channel',true),bot=await i.guild.members.fetchMe();
   if(!bot.permissions.has(PermissionsBitField.Flags.SendMessages)||!bot.permissions.has(PermissionsBitField.Flags.EmbedLinks))return i.reply({content:'DEMON needs Send Messages and Embed Links permissions.',ephemeral:true});
   row=svc.saveRules({guildId:i.guildId,channelId:channel.id,title:i.options.getString('title',true),description:i.options.getString('description',true),bannerUrl:banner,actorId:i.user.id});
  }else if(!row)return i.reply({content:'Run /rules setup first.',ephemeral:true});
  const channel=sub==='setup'?i.options.getChannel('channel',true):await i.guild.channels.fetch(row.channel_id).catch(()=>null);
  if(!channel||channel.type!==ChannelType.GuildText||channel.guild?.id!==i.guildId)return i.reply({content:'Configured rules channel is unavailable. Run /rules setup again.',ephemeral:true});
  const bot=await i.guild.members.fetchMe();
  const required=[PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks];
  if(!channel.permissionsFor(bot)?.has(required))return i.reply({content:'DEMON needs View Channel, Send Messages and Embed Links in the rules channel.',ephemeral:true});
  const message=await channel.send(buildRulesPanel(row,i.guild.name));
  svc.setRulesPanelMessage(i.guildId,message.id);
  return i.reply({content:'Rules panel published in <#'+channel.id+'>. Only this latest panel can record rule acceptance.',ephemeral:true});
 }
};