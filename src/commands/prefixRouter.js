import { Collection, CommandInteractionOptionResolver, PermissionsBitField } from 'discord.js';
import { hasGuildPermission } from '../services/access.js';

const CATEGORIES = {
  moderation: ['automod','ban','kick','lockdown','modlog','purge','slowmode','timeout','unban','untimeout','warn','warnconfig','warnings'],
  roles: ['autorole','permissions','reactionrole','role','rolepanel','staff','temprole'],
  community: ['community','giveaway','invites','starboard'],
  security: ['security','scan'],
  general: ['botinfo','help','logs','ping','setup'],
  welcome: ['welcome','goodbye'],
  utility: ['avatar','channelinfo','servericon','serverinfo','userinfo'],
  embeds: ['embed'], tickets: ['ticket']
};
const TYPES = {STRING:3,INTEGER:4,BOOLEAN:5,USER:6,CHANNEL:7,ROLE:8,MENTIONABLE:9,NUMBER:10,ATTACHMENT:11};

function words(input) {
  return input.match(/"[^"]*"|'[^']*'|\S+/g)?.map(v => v.replace(/^(["'])(.*)\1$/, '$2')) || [];
}
function idOf(value) { return value?.match(/\d{15,22}/)?.[0] || null; }
function resolveValue(def, raw, message, resolved) {
  if (def.type === TYPES.STRING) return raw;
  if (def.type === TYPES.INTEGER) { const n=Number.parseInt(raw,10); return Number.isFinite(n)?n:null; }
  if (def.type === TYPES.NUMBER) { const n=Number(raw); return Number.isFinite(n)?n:null; }
  if (def.type === TYPES.BOOLEAN) return /^(true|yes|on|1)$/i.test(raw)?true:/^(false|no|off|0)$/i.test(raw)?false:null;
  if (def.type === TYPES.ATTACHMENT) { const a=message.attachments.first(); if(a){resolved.attachments.set(a.id,a);return a.id;} return null; }
  const id=idOf(raw); if(!id)return null;
  if(def.type===TYPES.USER||def.type===TYPES.MENTIONABLE){
    const member=message.guild.members.cache.get(id), user=member?.user||message.client.users.cache.get(id);
    if(user){resolved.users.set(id,user);if(member)resolved.members.set(id,member);return id;}
  }
  if(def.type===TYPES.ROLE||def.type===TYPES.MENTIONABLE){const role=message.guild.roles.cache.get(id);if(role){resolved.roles.set(id,role);return id;}}
  if(def.type===TYPES.CHANNEL){const channel=message.guild.channels.cache.get(id);if(channel){resolved.channels.set(id,channel);return id;}}
  return null;
}
function parse(definitions,args,message){
  const resolved={users:new Collection(),members:new Collection(),roles:new Collection(),channels:new Collection(),messages:new Collection(),attachments:new Collection()};
  const options=[];let n=0;
  for(const def of definitions||[]){
    if(def.type===1||def.type===2)continue;
    const raw=args[n++];
    if(raw===undefined){if(def.required)throw new Error('Missing required option: '+def.name);continue;}
    const value=resolveValue(def,raw,message,resolved);
    if(value===null)throw new Error('Invalid value for option: '+def.name);
    if(def.choices&&!def.choices.some(c=>c.value===value))throw new Error('Invalid choice for option: '+def.name);
    options.push({name:def.name,type:def.type,value});
  }
  if(n<args.length)throw new Error('Too many arguments. Put multi-word text in quotes.');
  return {options,resolved};
}
function fakeInteraction(message,commandName,parsed,nested,client){
  let sent=null;
  const send=async payload=>{const p=typeof payload==='string'?{content:payload}:{...payload};delete p.ephemeral;sent=await message.reply(p);return sent;};
  const resolver=new CommandInteractionOptionResolver(client,parsed.options,parsed.resolved);
  const options=new Proxy(resolver,{get(t,p){if(p==='getSubcommand')return(required=true)=>{if(nested)return nested;if(required)throw new Error('No subcommand selected.');return null;};if(p==='getSubcommandGroup')return()=>null;const v=Reflect.get(t,p,t);return typeof v==='function'?v.bind(t):v;}});
  const base={client,guild:message.guild,guildId:message.guildId,channel:message.channel,channelId:message.channelId,user:message.author,member:message.member,memberPermissions:message.member?.permissions,commandName,createdTimestamp:message.createdTimestamp,options,inGuild:()=>Boolean(message.guild),isChatInputCommand:()=>true,reply:send,followUp:send,deferReply:async()=>null,editReply:async p=>sent?sent.edit(p):send(p),deleteReply:async()=>sent?.delete(),fetchReply:async()=>sent};
  return new Proxy(base,{get(t,p){return p in t?t[p]:message[p];}});
}
export async function handlePrefixMessage(message,client,prefix){
  const args=words(message.content.slice(prefix.length).trim());
  const category=args.shift()?.toLowerCase();if(!category)return;
  if(category==='help')return message.reply('DEMON Prefix Help\nCategories: moderation, roles, community, security, general, welcome, utility, embeds, tickets, backup, rules, verification.\nExample: d!moderation ban @member "reason" or d!security status.');
  if(category==='ping')return message.reply('Pong! Gateway latency: '+client.ws.ping+'ms.');
  if(category==='prefix'){
    if(args[0]?.toLowerCase()!=='set')return message.reply('Usage: d!prefix set new-prefix');
    if(!message.guild || !message.member || !hasGuildPermission(message.member, PermissionsBitField.Flags.ManageGuild, client.database))return message.reply('Manage Server permission required (or eligible DEMON High Staff access).');
    const next=args[1];if(!next||next.length>5||/\s/.test(next))return message.reply('Prefix must be 1–5 characters.');
    client.database.prepare('INSERT INTO guild_settings (guild_id,prefix) VALUES (?,?) ON CONFLICT(guild_id) DO UPDATE SET prefix=excluded.prefix,updated_at=CURRENT_TIMESTAMP').run(message.guild.id,next);
    return message.reply('Prefix updated to '+next+'.');
  }
  const standaloneCategory = ['backup','rules','verification'].includes(category);
  let action = standaloneCategory ? category : args.shift()?.toLowerCase();
  if(!action)return message.reply('Choose an action under '+category+'.');
  let commandName=action,nested=null;
  if(category==='community'||category==='security'){commandName=category;nested=action;}
  else if(category==='embeds'&&action==='embed')commandName='embed';
  else if(category==='tickets'&&action==='ticket')commandName='ticket';
  else if(!['backup','rules','verification'].includes(category)&&!CATEGORIES[category]?.includes(action))return message.reply('Unknown category/action. Use d!help.');
  let command=client.legacyCommands.get(commandName);
  if(!command)return message.reply('Command unavailable.');
  let json=command.data.toJSON();
  if(nested&&!json.options?.some(o=>o.type===1&&o.name===nested)){
    commandName=nested;nested=null;command=client.legacyCommands.get(commandName);
    if(!command)return message.reply('Command unavailable.');
    json=command.data.toJSON();
  }
  if(!nested&&json.options?.some(o=>o.type===1||o.type===2))nested=args.shift()?.toLowerCase();
  if(json.options?.some(o=>o.type===1||o.type===2)&&!nested)return message.reply('Choose a subcommand for '+commandName+'.');
  const nestedDef=nested?(json.options||[]).find(o=>o.type===1&&o.name===nested):null;
  if(nested&&!nestedDef)return message.reply('Unknown action: '+nested);
  const defs=nestedDef?.options||(nested?[]:json.options||[]);
  if(json.default_member_permissions){
    const required=BigInt(json.default_member_permissions),actual=message.member?.permissions?.bitfield??0n;
    if((BigInt(actual)&required)!==required)return message.reply('Required Discord permissions are missing.');
  }
  try{const parsed=parse(defs,args,message);await command.execute(fakeInteraction(message,commandName,parsed,nested,client),client);}
  catch(error){await message.reply(error.message||'Prefix command failed.');}
}
