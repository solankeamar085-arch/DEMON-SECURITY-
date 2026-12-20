import { SlashCommandBuilder } from 'discord.js';
import { buildProtectedRoleSetupPanel } from '../../services/protectedRoleSetupPanel.js';
export default {
 category:'roles',
 data:new SlashCommandBuilder().setName('protectedrole').setDescription('Manage roles protected from DEMON automation.')
  .addSubcommand(s=>s.setName('setup').setDescription('Open the independent ProtectedRole Control Center.')),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(i.user.id!==i.guild.ownerId)return i.reply({content:'Only the server owner can use ProtectedRole setup.',ephemeral:true});
  return i.reply(buildProtectedRoleSetupPanel(i,client));
 }
};
