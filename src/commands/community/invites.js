import {SlashCommandBuilder,PermissionsBitField} from 'discord.js';
import {createInviteTrackingService} from '../../services/inviteTracking.js';
const manage=PermissionsBitField.Flags.ManageGuild;
export default {
 category:'community',
 data:new SlashCommandBuilder().setName('invites').setDescription('Track invite usage and member referrals.')
  .addSubcommand(s=>s.setName('setup').setDescription('Enable invite tracking for this server.'))
  .addSubcommand(s=>s.setName('disable').setDescription('Disable invite tracking.'))
  .addSubcommand(s=>s.setName('status').setDescription('Show invite tracking status.'))
  .addSubcommand(s=>s.setName('leaderboard').setDescription('Show the top inviters.'))
  .addSubcommand(s=>s.setName('user').setDescription('Show invite count for a member.')
   .addUserOption(o=>o.setName('member').setDescription('Member to check.'))),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  const svc=createInviteTrackingService(client.database),sub=i.options.getSubcommand(),cfg=svc.settings(i.guildId);
  if(sub==='status')return i.reply({content:cfg?.enabled?'Invite tracking: enabled. Invite attribution requires DEMON to have Manage Server permission and the Server Invites intent.':'Invite tracking is disabled.',ephemeral:true});
  if(sub==='setup'||sub==='disable'){
   if(!i.memberPermissions.has(manage))return i.reply({content:'You need Manage Server permission.',ephemeral:true});
   const bot=await i.guild.members.fetchMe();
   if(!bot.permissions.has(manage))return i.reply({content:'DEMON needs Manage Server permission to read invite usage. Grant it and try again.',ephemeral:true});
   if(sub==='disable'){const ok=svc.disable(i.guildId,i.user.id);return i.reply({content:ok?'Invite tracking disabled. Existing records are retained.':'Invite tracking was not enabled.',ephemeral:true});}
   try{const invites=await i.guild.invites.fetch();const map=new Map(invites.map(x=>[x.code,{code:x.code,uses:Number(x.uses||0),inviterId:x.inviter?.id||null,channelId:x.channel?.id||null}]));let vanityUses=null;if(i.guild.vanityURLCode){const vanity=await i.guild.fetchVanityData().catch(()=>null);vanityUses=vanity?.uses??null;}const saved=svc.enable(i.guildId,i.user.id);const {setInviteCache}=await import('../../services/inviteTracking.js');setInviteCache(i.guildId,{invites:map,vanityUses});return i.reply({content:'Invite tracking enabled. Cached '+invites.size+' invite(s). New joins will be attributed when Discord provides a clear invite-use change.',ephemeral:true});}
   catch(error){return i.reply({content:'Could not read server invites. Check DEMON’s Manage Server permission and try again.',ephemeral:true});}
  }
  if(sub==='leaderboard'){
   if(!cfg?.enabled)return i.reply({content:'Invite tracking is not enabled. Ask an administrator to run /invites setup.',ephemeral:true});
   const rows=svc.leaderboard(i.guildId,10);return i.reply({content:rows.length?rows.map((x,n)=>(n+1)+'. <@'+x.inviter_id+'> — **'+x.uses+'** invite(s)').join('\n'):'No attributed invites recorded yet.',ephemeral:true,allowedMentions:{parse:[]}});
  }
  const member=i.options.getUser('member')||i.user;if(!cfg?.enabled)return i.reply({content:'Invite tracking is not enabled.',ephemeral:true});
  return i.reply({content:'<@'+member.id+'> has **'+svc.userStats(i.guildId,member.id)+'** attributed join(s).',ephemeral:true,allowedMentions:{parse:[]}});
 }
};