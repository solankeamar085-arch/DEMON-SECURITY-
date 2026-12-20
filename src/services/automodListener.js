import {Events,PermissionsBitField} from 'discord.js';
import {createAutoModService} from './automod.js';
import {createSecurityService} from './security.js';
import {sendGuildLog} from './logChannels.js';
export function registerAutoModListeners(client){
 const service=createAutoModService(client.database),security=createSecurityService(client.database),recent=new Map();
 client.on(Events.MessageCreate,async message=>{
  if(!message.guild||message.author.bot||message.webhookId||message.system)return;
  const guildId=message.guild.id;
  const prefix=client.database.prepare('SELECT prefix FROM guild_settings WHERE guild_id=?').get(guildId)?.prefix||'d!';
  if(message.content.startsWith(prefix))return;
  const settings=service.getSettings(guildId);if(!settings?.enabled)return;
  const roleIds=message.member?.roles?.cache?.map(role=>role.id)||[];
  if(service.isExempt(guildId,{userId:message.author.id,channelId:message.channelId,roleIds}))return;
  const text=message.content||'',filters=settings.filters;let reason=null;
  if(filters.invite_links&&/(?:discord\.gg|discord(?:app)?\.com\/invite)\/[a-z0-9-]+/i.test(text))reason='invite_links';
  else if(filters.external_links&&/https?:\/\/[^\s<>]+/i.test(text))reason='external_links';
  else if(filters.mass_mentions&&(/@(everyone|here)\b/i.test(text)||(message.mentions.users?.size||0)+(message.mentions.roles?.size||0)>=5))reason='mass_mentions';
  else if(filters.caps){
   const letters=text.match(/[a-z]/gi)||[];
   const upper=letters.filter(char=>char===char.toUpperCase()).length;
   if(letters.length>=12&&upper/letters.length>=0.75)reason='caps';
  }
  if(!reason&&filters.repeated_text&&text.trim().length>=5){
   const key=guildId+':'+message.author.id,normalized=text.trim().toLowerCase().replace(/\s+/g,' ');
   const prior=recent.get(key);recent.set(key,{text:normalized,at:Date.now()});
   if(prior&&prior.text===normalized&&Date.now()-prior.at<=10000)reason='repeated_text';
   if(recent.size>5000)for(const [key,value] of recent)if(Date.now()-value.at>10000)recent.delete(key);
  }
  if(!reason||!message.guild.members.me?.permissionsIn(message.channel).has(PermissionsBitField.Flags.ManageMessages))return;
  try{
   await message.delete();
   const incidentId=security.recordIncident({guildId,type:'automod_'+reason,severity:'medium',actorId:message.author.id,details:{channelId:message.channelId,messageId:message.id}});
   await sendGuildLog(client,guildId,'security',{content:'[AUTOMOD] Removed a message • Rule: '+reason+' • Member: <@'+message.author.id+'> • Incident #'+incidentId,allowedMentions:{parse:[]}});
  }catch(error){
   client.logger?.error?.('AutoMod message removal failed',{guildId,channelId:message.channelId,error:error.message});
  }
 });
 return {recent};
}
