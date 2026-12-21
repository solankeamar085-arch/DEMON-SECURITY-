import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionsBitField, RoleSelectMenuBuilder, StringSelectMenuBuilder, UserSelectMenuBuilder } from 'discord.js';
import { createRoleService } from './roles.js';
const PREFIX='demon:staffsetup:';
function build(i,client,notice='',target=null,tier='support'){
 const rows=createRoleService(client.database).listStaff(i.guildId);
 const embed=new EmbedBuilder().setColor(0x9f1239).setTitle('DEMON • Staff Access Control Center')
  .setDescription((notice?notice+'\n\n':'')+'Server-owner controlled staff delegation. This panel manages only DEMON access grants; it does not assign Discord permissions.')
  .addFields(
   {name:'Configured grants',value:String(rows.length),inline:true},
   {name:'Access levels',value:'Support • Moderator • High Staff',inline:true},
   {name:'Current grants',value:rows.slice(0,15).map(x=>(x.grant_type==='role'?'<@&':'<@')+x.subject_id+'> — '+x.access_level.toUpperCase()).join('\n').slice(0,1000)||'No staff grants configured.'},
   {name:'Important',value:'Only the server owner can grant or revoke access. Higher matching access level takes precedence.'}
  ).setFooter({text:i.guild.name+' • Owner only'});
 const targetLabel=target?(target.type==='role'?'Role':'Member')+' '+target.id:'No target selected';
 const components=[
  new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId(PREFIX+'role').setPlaceholder('Select a staff role').setMinValues(1).setMaxValues(1)),
  new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(PREFIX+'user').setPlaceholder('Select a staff member').setMinValues(1).setMaxValues(1)),
  new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(PREFIX+'tier'+(target?':'+target.type+':'+target.id:'' )).setPlaceholder('Choose access level').addOptions(
   {label:'Support',value:'support',default:tier==='support'},
   {label:'Moderator',value:'moderator',default:tier==='moderator'},
   {label:'High Staff',value:'high',default:tier==='high'}
  )),
  new ActionRowBuilder().addComponents(
   new ButtonBuilder().setCustomId(target?PREFIX+'grant:'+target.type+':'+target.id+':'+tier:PREFIX+'grant').setLabel('Save staff grant').setStyle(ButtonStyle.Success).setDisabled(!target),
   new ButtonBuilder().setCustomId(target?PREFIX+'revoke:'+target.type+':'+target.id:PREFIX+'revoke').setLabel('Revoke selected grant').setStyle(ButtonStyle.Danger).setDisabled(!target),
   new ButtonBuilder().setCustomId(PREFIX+'refresh').setLabel('Refresh').setStyle(ButtonStyle.Secondary)
  )
 ];
 return {embeds:[embed],components,ephemeral:true};
}
export function buildStaffSetupPanel(i,client,notice=''){return build(i,client,notice);}
export async function handleStaffSetupPanel(i,client){
 if(!i.inGuild()||i.user.id!==i.guild.ownerId){
  const p={content:'Only the server owner can use Staff setup.',ephemeral:true};
  return i.deferred||i.replied?i.followUp(p):i.reply(p);
 }
 const service=createRoleService(client.database),parts=i.customId.slice(PREFIX.length).split(':');
 const action=parts[0];
 if(i.isRoleSelectMenu()&&action==='role')return i.update(build(i,client,'Role selected. Choose access level and save.',{type:'role',id:i.values[0]}));
 if(i.isUserSelectMenu()&&action==='user')return i.update(build(i,client,'Member selected. Choose access level and save.',{type:'user',id:i.values[0]}));
 if(i.isStringSelectMenu()&&action==='tier'){
  const [,type,id]=parts;
  if(!type||!id)return i.reply({content:'Select a staff role or member first.',ephemeral:true});
  return i.update(build(i,client,'Access level selected: '+i.values[0]+'.',{type,id},i.values[0]));
 }
 if(!i.isButton())return;
 if(action==='refresh')return i.update(build(i,client));
 if(action==='grant'){
  const [,type,id,tier]=parts;
  if(!['role','user'].includes(type)||!/^\d{17,20}$/.test(id)||!['support','moderator','high'].includes(tier))return i.reply({content:'Select a valid staff target and access level first.',ephemeral:true});
  if(type==='role'){
   const role=await i.guild.roles.fetch(id).catch(()=>null);
   if(!role||role.id===i.guildId||role.managed)return i.reply({content:'Choose a normal, non-managed role other than @everyone.',ephemeral:true});
  }else{
   const member=await i.guild.members.fetch(id).catch(()=>null);
   if(!member)return i.reply({content:'That member is no longer in this server.',ephemeral:true});
  }
  service.grantStaff({guildId:i.guildId,subjectId:id,grantType:type,level:tier,actorId:i.user.id});
  return i.update(build(i,client,'Staff '+tier.toUpperCase()+' access saved for '+(type==='role'?'<@&'+id+'>':'<@'+id+'>')+'.'));
 }
 if(action==='revoke'){
  const [,type,id]=parts;
  if(!['role','user'].includes(type)||!/^\d{17,20}$/.test(id))return i.reply({content:'Select a valid staff target first.',ephemeral:true});
  const removed=service.revokeStaff(i.guildId,id,type,i.user.id);
  return i.update(build(i,client,removed?'Staff grant revoked.':'No matching grant was found.'));
 }
}
