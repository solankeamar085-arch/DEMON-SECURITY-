import {SlashCommandBuilder,PermissionsBitField} from 'discord.js';
import {createRulesVerificationService} from '../../services/rulesVerification.js';
import {buildVerificationSetupPanel} from '../../services/verificationSetupPanel.js';
import {validateVerificationSetup} from '../../services/verificationSafety.js';
export default {
 category:'verification',
 data:new SlashCommandBuilder().setName('verification').setDescription('Configure the server verification button and roles.')
 .addSubcommand(s=>s.setName('setup').setDescription('Open the Verification Control Center.'))
 .addSubcommand(s=>s.setName('status').setDescription('Show verification configuration.'))
 .addSubcommand(s=>s.setName('enable').setDescription('Enable the configured verification panel.'))
 .addSubcommand(s=>s.setName('disable').setDescription('Disable verification button processing.')),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(!i.memberPermissions.has(PermissionsBitField.Flags.ManageRoles))return i.reply({content:'You need Manage Roles permission.',ephemeral:true});
  const svc=createRulesVerificationService(client.database),sub=i.options.getSubcommand(),cfg=svc.getVerification(i.guildId);
  if(sub==='setup')return i.reply(buildVerificationSetupPanel(i,client));
  if(sub==='status')return i.reply({content:cfg?'Verification: **'+(cfg.enabled?'Enabled':'Disabled')+'**\nChannel: <#'+cfg.channel_id+'>\nVerified role: <@&'+cfg.verified_role_id+'>\nUnverified role: '+(cfg.unverified_role_id?'<@&'+cfg.unverified_role_id+'>':'Not set'):'Verification is not configured. Run /verification setup.',ephemeral:true});
  if(sub==='enable'||sub==='disable'){
   if(!cfg)return i.reply({content:'Run /verification setup first.',ephemeral:true});
   if(sub==='enable'){
    if(!cfg.panel_message_id)return i.reply({content:'Publish the verification panel from /verification setup before enabling verification.',ephemeral:true});
    const validation=await validateVerificationSetup(i.guild,cfg,client.database);
    if(!validation.ok)return i.reply({content:validation.reason,ephemeral:true});
   }
   svc.setVerificationEnabled(i.guildId,sub==='enable',i.user.id);
   return i.reply({content:'Verification '+(sub==='enable'?'enabled':'disabled')+'.',ephemeral:true});
  }
  return i.reply({content:'Unknown verification action.',ephemeral:true});
 }
};
