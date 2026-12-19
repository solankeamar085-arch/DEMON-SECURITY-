import {SlashCommandBuilder,PermissionsBitField} from 'discord.js';
import {requireGuildAccess} from '../../services/access.js';
import {createModerationToolsService} from '../../services/moderationTools.js';
export default {
 category:'moderation',
 data:new SlashCommandBuilder().setName('warnconfig').setDescription('Configure warning escalation notifications.')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
  .addSubcommand(s=>s.setName('status').setDescription('View the warning threshold.'))
  .addSubcommand(s=>s.setName('set').setDescription('Set the warning notification threshold.')
   .addIntegerOption(o=>o.setName('count').setDescription('Number of recorded warnings (1–25)').setRequired(true).setMinValue(1).setMaxValue(25))),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(!(await requireGuildAccess(i,{permissions:PermissionsBitField.Flags.ManageGuild})))return;
  const svc=createModerationToolsService(client.database),sub=i.options.getSubcommand();
  if(sub==='status')return i.reply({content:'Warning notification threshold: **'+svc.getWarningThreshold(i.guildId)+'** recorded warning(s). This is an alert threshold only; DEMON does not automatically timeout or ban.',ephemeral:true});
  const count=i.options.getInteger('count',true);
  svc.setWarningThreshold(i.guildId,count,i.user.id);
  return i.reply({content:'Warning notification threshold set to **'+count+'** recorded warning(s). DEMON will flag the threshold in moderation logs; no automatic punishment is applied.',ephemeral:true});
 }
};
