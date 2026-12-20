import {SlashCommandBuilder,PermissionsBitField,EmbedBuilder,ChannelType} from 'discord.js';
import {createAutoModService} from '../../services/automod.js';
import {buildAutoModSetupPanel} from '../../services/autoModSetupPanel.js';
import {hasInteractionPermission} from '../../services/access.js';
const canManage=(i,client)=>hasInteractionPermission(i,PermissionsBitField.Flags.ManageGuild,client.database);
const filterChoices=[['Discord invite links','invite_links'],['External links','external_links'],['Mass mentions','mass_mentions'],['Excessive caps','caps'],['Repeated messages','repeated_text']];
export default {
 category:'moderation',
 data:new SlashCommandBuilder().setName('automod').setDescription('Configure DEMON automatic message filters.')
 .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
 .addSubcommand(s=>s.setName('setup').setDescription('Open the AutoMod Control Center.'))
 .addSubcommand(s=>s.setName('status').setDescription('View AutoMod status and filters.'))
 .addSubcommand(s=>s.setName('enable').setDescription('Enable configured AutoMod filters.'))
 .addSubcommand(s=>s.setName('disable').setDescription('Disable AutoMod message filtering.'))
 .addSubcommand(s=>s.setName('filter').setDescription('Enable or disable one filter.')
  .addStringOption(o=>o.setName('name').setDescription('Filter').setRequired(true).addChoices(...filterChoices.map(([name,value])=>({name,value}))))
  .addBooleanOption(o=>o.setName('enabled').setDescription('Filter state').setRequired(true)))
 .addSubcommand(s=>s.setName('exempt-add').setDescription('Exempt a member or role from AutoMod.')
  .addMentionableOption(o=>o.setName('target').setDescription('Member or role').setRequired(true)))
 .addSubcommand(s=>s.setName('exempt-remove').setDescription('Remove a member or role exemption.')
  .addMentionableOption(o=>o.setName('target').setDescription('Member or role').setRequired(true)))
 .addSubcommand(s=>s.setName('channel-exempt-add').setDescription('Exempt a channel from AutoMod.')
  .addChannelOption(o=>o.setName('channel').setDescription('Channel').addChannelTypes(ChannelType.GuildText).setRequired(true)))
 .addSubcommand(s=>s.setName('channel-exempt-remove').setDescription('Remove a channel exemption.')
  .addChannelOption(o=>o.setName('channel').setDescription('Channel').addChannelTypes(ChannelType.GuildText).setRequired(true)))
 .addSubcommand(s=>s.setName('channel-exempt-list').setDescription('List channels exempt from AutoMod.')),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(!canManage(i,client))return i.reply({content:'Server owner or Manage Server permission required.',ephemeral:true});
  const svc=createAutoModService(client.database),sub=i.options.getSubcommand();
  if(sub==='setup')return i.reply(buildAutoModSetupPanel(i,client));
  if(sub==='status'){
   const settings=svc.getSettings(i.guildId),exemptions=svc.listExemptions(i.guildId);
   const filters=Object.entries(settings.filters).map(([key,value])=>(value?'ON  ':'OFF ')+key.replaceAll('_',' ')).join('\n');
   const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • AutoMod')
    .setDescription('Status: **'+(settings.enabled?'ENABLED':'DISABLED')+'**\n\n'+filters+'\n\nExemptions: **'+exemptions.length+'**\nAction: **Delete matching message only**')
    .setFooter({text:'Per-server configuration • No automatic timeout or ban'});
   return i.reply({embeds:[embed],ephemeral:true});
  }
  if(sub==='enable'||sub==='disable'){
   const enabled=sub==='enable';svc.setEnabled(i.guildId,enabled,i.user.id);
   return i.reply({content:'AutoMod is now **'+(enabled?'ENABLED':'DISABLED')+'**. Review /automod status and configure filters.',ephemeral:true});
  }
  if(sub==='filter'){
   const name=i.options.getString('name',true),enabled=i.options.getBoolean('enabled',true);
   svc.setFilter(i.guildId,name,enabled,i.user.id);
   return i.reply({content:'AutoMod filter **'+name+'** is now **'+(enabled?'ON':'OFF')+'**.',ephemeral:true});
  }
  if(sub==='exempt-add'||sub==='exempt-remove'){
   const target=i.options.getMentionable('target',true),type=(target.user||target.username)?'user':'role';
   const changed=sub==='exempt-add'?svc.addExemption(i.guildId,type,target.id,i.user.id):svc.removeExemption(i.guildId,type,target.id,i.user.id);
   const mention=type==='role'?'<@&'+target.id+'>':'<@'+target.id+'>';
   return i.reply({content:changed?'Exemption updated for '+mention+'.':'No change was needed.',ephemeral:true,allowedMentions:{parse:[]}});
  }
  if(sub==='channel-exempt-list'){
   const channels=svc.listExemptions(i.guildId).filter(row=>row.subject_type==='channel');
   const content=channels.length?'**AutoMod channel exemptions**\n'+channels.map(row=>'<#'+row.subject_id+'>').join('\n'):'No channels are exempt from AutoMod.';
   return i.reply({content,ephemeral:true});
  }
  const channel=i.options.getChannel('channel',true);
  const changed=sub==='channel-exempt-add'?svc.addExemption(i.guildId,'channel',channel.id,i.user.id):svc.removeExemption(i.guildId,'channel',channel.id,i.user.id);
  return i.reply({content:changed?'Channel exemption updated for <#'+channel.id+'>.':'No change was needed.',ephemeral:true});
 }
};
