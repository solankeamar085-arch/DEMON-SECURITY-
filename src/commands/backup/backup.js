import {SlashCommandBuilder,EmbedBuilder,PermissionsBitField} from 'discord.js';
import {createBackupService} from '../../services/backups.js';
import {buildBackupSetupPanel} from '../../services/backupSetupPanel.js';
const ownerOnly=i=>i.user.id===i.guild.ownerId;
export default {
 category:'backup',
 data:new SlashCommandBuilder().setName('backup').setDescription('Create and manage server configuration backups.')
 .addSubcommand(s=>s.setName('setup').setDescription('Open the Backup Control Center.'))
 .addSubcommand(s=>s.setName('create').setDescription('Save the current server configuration.'))
 .addSubcommand(s=>s.setName('list').setDescription('List saved configuration backups.'))
 .addSubcommand(s=>s.setName('restore').setDescription('Replace current configuration with a saved backup.')
  .addIntegerOption(o=>o.setName('id').setDescription('Backup ID').setRequired(true).setMinValue(1))
  .addBooleanOption(o=>o.setName('confirm').setDescription('Confirm replacing current configuration').setRequired(true)))
 .addSubcommand(s=>s.setName('delete').setDescription('Delete a saved backup.')
  .addIntegerOption(o=>o.setName('id').setDescription('Backup ID').setRequired(true).setMinValue(1))),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(!ownerOnly(i))return i.reply({content:'Only the server owner can create, restore or delete configuration backups.',ephemeral:true});
  const svc=createBackupService(client.database),sub=i.options.getSubcommand();
  if(sub==='setup')return i.reply(buildBackupSetupPanel(i,client));
  if(sub==='create'){
   await i.deferReply({ephemeral:true});
   try{const b=svc.create(i.guildId,i.user.id);const lines=Object.entries(b.counts).filter(([,n])=>n).map(([k,n])=>`${k}: ${n}`);return i.editReply({content:`**Configuration backup created • #${b.id}**\nSaved tables: ${Object.keys(b.counts).length}\n${lines.join('\n')||'No configuration rows found.'}\n\nThis backup is stored in DEMON's SQLite database; download an external copy through your hosting backup system for disaster recovery.`});}
   catch(e){return i.editReply(`Backup failed: ${e.message}`);}
  }
  if(sub==='list'){
   const rows=svc.list(i.guildId,20);const desc=rows.length?rows.map(r=>{const counts=Object.entries(r.metadata.counts||{}).filter(([,n])=>n).map(([k,n])=>`${k}:${n}`).join(', ')||'empty';return `**#${r.backup_id}** • <t:${Math.floor(new Date(r.created_at+' UTC').getTime()/1000)}:R>\nBy <@${r.created_by}> • ${counts}`;}).join('\n\n'):'No backups saved yet.';
   return i.reply({embeds:[new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Configuration Backups').setDescription(desc)],ephemeral:true,allowedMentions:{parse:[]}});
  }
  const id=i.options.getInteger('id',true);
  if(sub==='delete'){
   if(!svc.remove(i.guildId,id))return i.reply({content:'Backup not found in this server.',ephemeral:true});
   return i.reply({content:`Backup #${id} deleted.`,ephemeral:true});
  }
  if(!i.options.getBoolean('confirm',true))return i.reply({content:'Restore cancelled. Current configuration was not changed.',ephemeral:true});
  const backup=svc.get(i.guildId,id);if(!backup)return i.reply({content:'Backup not found in this server or its data is invalid.',ephemeral:true});
  await i.deferReply({ephemeral:true});
  try{
   const result=svc.restore(i.guildId,id,i.user.id);
   return i.editReply(`**Configuration restored from backup #${result.id}.**\nSaved configuration tables have replaced their current contents for this server. DEMON may need a restart or panel republish for some already-published Discord messages to reflect restored settings. Deleted messages, channels, roles, members, attachments or other Discord resources are not recreated.`);
  }catch(e){return i.editReply(`Restore failed; database transaction was rolled back. ${e.message}`);}
 }
};
