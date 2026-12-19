import {SlashCommandBuilder,EmbedBuilder,PermissionsBitField} from 'discord.js';
import {requireGuildAccess} from '../../services/access.js';
import {createModerationService} from '../../services/moderation.js';
export default {
 category:'moderation',
 data:new SlashCommandBuilder().setName('modlog').setDescription('View a case or a member moderation history.')
 .setDefaultMemberPermissions(PermissionsBitField.Flags.ModerateMembers)
 .addIntegerOption(o=>o.setName('case').setDescription('Case number').setMinValue(1))
 .addUserOption(o=>o.setName('member').setDescription('Member whose history to view')),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(!(await requireGuildAccess(i,{permissions:PermissionsBitField.Flags.ModerateMembers})))return;
  const number=i.options.getInteger('case'),member=i.options.getUser('member');
  if(Boolean(number)===Boolean(member))return i.reply({content:'Provide exactly one option: case OR member.',ephemeral:true});
  const s=createModerationService(client.database);
  if(number){
   const r=s.getCase(i.guildId,number);if(!r)return i.reply({content:`Case #${number} was not found in this server.`,ephemeral:true});
   const e=new EmbedBuilder().setColor(0x9f1239).setTitle(`Moderation Case #${r.case_number}`)
    .addFields(
     {name:'Action',value:r.action,inline:true},
     {name:'Target',value:`<@${r.target_id}>\n${r.target_id}`,inline:true},
     {name:'Moderator',value:`<@${r.moderator_id}>`,inline:true},
     {name:'Reason',value:r.reason.slice(0,1024)},
     {name:'Status',value:r.status,inline:true},
     {name:'Created',value:r.created_at,inline:true}
    );
   return i.reply({embeds:[e],ephemeral:true,allowedMentions:{parse:[]}});
  }
  const rows=s.listCases(i.guildId,member.id,15);
  const desc=rows.length?rows.map(r=>`**#${r.case_number} • ${r.action.toUpperCase()}** — <t:${Math.floor(new Date(r.created_at+' UTC').getTime()/1000)}:R>\nModerator: <@${r.moderator_id}>\n${r.reason}`).join('\n\n').slice(0,3900):'No moderation cases recorded for this member.';
  const e=new EmbedBuilder().setColor(0x9f1239).setTitle(`Case History • ${member.tag}`).setDescription(desc).setFooter({text:'Latest 15 cases • server-scoped'});
  return i.reply({embeds:[e],ephemeral:true,allowedMentions:{parse:[]}});
 }
};
