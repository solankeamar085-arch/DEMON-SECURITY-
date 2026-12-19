import {SlashCommandBuilder,PermissionsBitField,ChannelType} from 'discord.js';
import {createRulesVerificationService,buildVerificationPanel,imageAttachment} from '../../services/rulesVerification.js';
export default {
 category:'verification',
 data:new SlashCommandBuilder().setName('verification').setDescription('Configure the server verification button and roles.')
 .addSubcommand(s=>s.setName('setup').setDescription('Configure and publish verification.')
  .addChannelOption(o=>o.setName('channel').setDescription('Verification channel').addChannelTypes(ChannelType.GuildText).setRequired(true))
  .addRoleOption(o=>o.setName('verified_role').setDescription('Role granted after verification').setRequired(true))
  .addRoleOption(o=>o.setName('unverified_role').setDescription('Optional role removed after verification'))
  .addChannelOption(o=>o.setName('log_channel').setDescription('Optional verification log channel').addChannelTypes(ChannelType.GuildText))
  .addStringOption(o=>o.setName('message').setDescription('Panel message').setMaxLength(1500))
  .addAttachmentOption(o=>o.setName('banner').setDescription('Optional banner image')))
 .addSubcommand(s=>s.setName('status').setDescription('Show verification configuration.'))
 .addSubcommand(s=>s.setName('enable').setDescription('Enable the configured verification panel.'))
 .addSubcommand(s=>s.setName('disable').setDescription('Disable verification button processing.')),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(!i.memberPermissions.has(PermissionsBitField.Flags.ManageRoles))return i.reply({content:'You need Manage Roles permission.',ephemeral:true});
  const svc=createRulesVerificationService(client.database),sub=i.options.getSubcommand(),cfg=svc.getVerification(i.guildId);
  if(sub==='status')return i.reply({content:cfg?'Verification: **'+(cfg.enabled?'Enabled':'Disabled')+'**\nChannel: <#'+cfg.channel_id+'>\nVerified role: <@&'+cfg.verified_role_id+'>\nUnverified role: '+(cfg.unverified_role_id?'<@&'+cfg.unverified_role_id+'>':'Not set'):'Verification is not configured. Run /verification setup.',ephemeral:true});
  if(sub==='enable'||sub==='disable'){if(!cfg)return i.reply({content:'Run /verification setup first.',ephemeral:true});svc.setVerificationEnabled(i.guildId,sub==='enable',i.user.id);return i.reply({content:'Verification '+(sub==='enable'?'enabled':'disabled')+'.',ephemeral:true});}
  const channel=i.options.getChannel('channel',true),verified=i.options.getRole('verified_role',true),unverified=i.options.getRole('unverified_role'),log=i.options.getChannel('log_channel'),bot=await i.guild.members.fetchMe();
  if(verified.managed||verified.id===i.guild.id||verified.position>=bot.roles.highest.position)return i.reply({content:'Verified role must be a normal role below DEMON’s highest role.',ephemeral:true});
  if(unverified&&(unverified.managed||unverified.id===verified.id||unverified.position>=bot.roles.highest.position))return i.reply({content:'Unverified role must be a separate normal role below DEMON’s highest role.',ephemeral:true});
  if(!bot.permissions.has(PermissionsBitField.Flags.ManageRoles)||!bot.permissions.has(PermissionsBitField.Flags.SendMessages)||!bot.permissions.has(PermissionsBitField.Flags.EmbedLinks))return i.reply({content:'DEMON needs Manage Roles, Send Messages and Embed Links permissions.',ephemeral:true});
  let banner;try{banner=imageAttachment(i,'banner');}catch(e){return i.reply({content:e.message,ephemeral:true});}
  const row=svc.saveVerification({guildId:i.guildId,channelId:channel.id,verifiedRoleId:verified.id,unverifiedRoleId:unverified?.id,logChannelId:log?.id,message:i.options.getString('message')||'Press Verify below to receive access to the server.',bannerUrl:banner,actorId:i.user.id});
  await channel.send(buildVerificationPanel(row,i.guild.name));
  return i.reply({content:'Verification panel published in <#'+channel.id+'>. Button verification is enabled. This is a role-assignment gate, not CAPTCHA or proof of human identity.',ephemeral:true});
 }
};