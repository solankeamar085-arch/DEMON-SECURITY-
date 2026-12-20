import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
  PermissionsBitField, StringSelectMenuBuilder
} from 'discord.js';
import { createBackupService } from './backups.js';

const PREFIX='demon:backuppanel:';
const owner=i=>i.inGuild()&&i.user.id===i.guild.ownerId;
const id=(action,selectedId=0)=>PREFIX+action+':'+selectedId;

function panelPayload(i,client,selectedId=0,confirm='none',notice=''){
 const service=createBackupService(client.database),rows=service.list(i.guildId,20);
 const selected=selectedId?service.get(i.guildId,selectedId):null;
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Backup Control Center')
  .setDescription((notice?notice+'\n\n':'')+'Create and manage server configuration snapshots. Restore replaces saved configuration data for this server; it does not recreate deleted Discord channels, roles, messages or members.')
  .addFields(
   {name:'Saved backups',value:String(rows.length),inline:true},
   {name:'Selected backup',value:selected?'#'+selected.backup_id+' • '+selected.created_at:'None selected',inline:true},
   {name:'Backup contents',value:'Guild settings, staff grants, whitelists, roles, log channels, member messages, tickets, embeds, verification, AutoMod and other supported configuration.'},
   {name:'Storage note',value:'Backups are stored in DEMON SQLite. Keep an external hosting database backup for disaster recovery.'}
  ).setFooter({text:i.guild.name+' • Only the server owner can manage backups.'});
 const menu=new StringSelectMenuBuilder().setCustomId(id('select',selectedId)).setPlaceholder('Select a saved backup');
 if(rows.length)menu.addOptions(rows.map(row=>({label:'#'+row.backup_id+' • '+row.created_at.slice(0,16),value:String(row.backup_id),description:'Created by '+row.created_by,default:selectedId===row.backup_id})));
 else menu.addOptions({label:'No backups saved yet',value:'none',description:'Create your first configuration backup.'}).setDisabled(true);
 const top=new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(id('create')).setLabel('Create Backup').setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId(id('refresh',selectedId)).setLabel('Refresh').setStyle(ButtonStyle.Secondary)
 );
 const actions=confirm==='restore'
  ?new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(id('confirm-restore',selectedId)).setLabel('Confirm Restore').setStyle(ButtonStyle.Danger).setDisabled(!selected),
    new ButtonBuilder().setCustomId(id('cancel',selectedId)).setLabel('Cancel').setStyle(ButtonStyle.Secondary))
  :confirm==='delete'
  ?new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(id('confirm-delete',selectedId)).setLabel('Confirm Delete').setStyle(ButtonStyle.Danger).setDisabled(!selected),
    new ButtonBuilder().setCustomId(id('cancel',selectedId)).setLabel('Cancel').setStyle(ButtonStyle.Secondary))
  :new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(id('restore',selectedId)).setLabel('Restore').setStyle(ButtonStyle.Primary).setDisabled(!selected),
    new ButtonBuilder().setCustomId(id('delete',selectedId)).setLabel('Delete').setStyle(ButtonStyle.Danger).setDisabled(!selected)
  );
 return {embeds:[embed],components:[top,new ActionRowBuilder().addComponents(menu),actions],ephemeral:true};
}

export function buildBackupSetupPanel(i,client){return panelPayload(i,client);}

export async function handleBackupSetupPanel(i,client){
 if(!owner(i)){
  const payload={content:'Only the server owner can use the Backup Control Center.',ephemeral:true};
  if(i.deferred||i.replied)return i.followUp(payload);
  return i.reply(payload);
 }
 const service=createBackupService(client.database),parts=i.customId.slice(PREFIX.length).split(':');
 const action=parts[0],selectedId=Number(parts[1])||0;
 if(i.isStringSelectMenu()&&action==='select'){
  const next=Number(i.values[0])||0;
  return i.update(panelPayload(i,client,next));
 }
 if(!i.isButton())return;
 if(action==='create'){
  try{
   const backup=service.create(i.guildId,i.user.id);
   return i.update(panelPayload(i,client,backup.id,'none','Configuration backup #'+backup.id+' created. A separate external database copy is still recommended.'));
  }catch(error){return i.reply({content:'Backup could not be created: '+error.message,ephemeral:true});}
 }
 if(action==='refresh')return i.update(panelPayload(i,client,selectedId));
 if(!selectedId||!service.get(i.guildId,selectedId))return i.reply({content:'Select a valid backup first.',ephemeral:true});
 if(action==='restore')return i.update(panelPayload(i,client,selectedId,'restore','Restore replaces the saved configuration for this server. Confirm only if you are sure.'));
 if(action==='delete')return i.update(panelPayload(i,client,selectedId,'delete','Delete this saved backup permanently? Confirm to continue.'));
 if(action==='cancel')return i.update(panelPayload(i,client,selectedId,'none','Action cancelled.'));
 if(action==='confirm-delete'){
  const removed=service.remove(i.guildId,selectedId);
  return i.update(panelPayload(i,client,0,'none',removed?'Backup #'+selectedId+' deleted.':'Backup was already deleted.'));
 }
 if(action==='confirm-restore'){
  try{
   const safety=service.create(i.guildId,i.user.id);
   const restored=service.restore(i.guildId,selectedId,i.user.id);
   return i.update(panelPayload(i,client,restored.id,'none','Backup #'+restored.id+' restored. Pre-restore safety backup: #'+safety.id+'.'));
  }catch(error){return i.reply({content:'Restore failed. The current configuration was not intentionally changed if the database transaction rolled back. '+error.message,ephemeral:true});}
 }
}
