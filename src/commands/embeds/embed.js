import { SlashCommandBuilder, PermissionsBitField, ChannelType } from 'discord.js';
import { createEmbedService, buildCustomEmbed, buildEmbedComponents, parseFields, parseSelectOptions } from '../../services/embeds.js';
import { buildEmbedSetupPanel } from '../../services/embedSetupPanel.js';
import { hasInteractionPermission } from '../../services/access.js';
const manage=PermissionsBitField.Flags.ManageMessages;
function attachmentUrl(i,key){const a=i.options.getAttachment(key);if(!a)return undefined;if(!/^https:\/\//i.test(a.url)||!/^image\//i.test(a.contentType||''))throw new TypeError('Upload a valid image attachment.');if(a.size>8*1024*1024)throw new TypeError('Image must be 8 MB or smaller.');return a.url;}
export default {
 category:'embeds',
 data:new SlashCommandBuilder().setName('embed').setDescription('Create and manage custom embeds.')
  .addSubcommand(s=>s.setName('setup').setDescription('Open the Embed Builder Control Center.')),
 async execute(i,client){
  if(!i.inGuild())return i.reply({content:'Use this command in a server.',ephemeral:true});
  if(!hasInteractionPermission(i,manage,client.database))return i.reply({content:'You need Manage Messages permission.',ephemeral:true});
  const svc=createEmbedService(client.database),sub=i.options.getSubcommand();
  if(sub==='setup')return i.reply(buildEmbedSetupPanel(i,client));
  if(sub==='create'){
   const color=i.options.getString('color')||'9f1239';if(!/^[0-9a-fA-F]{6}$/.test(color))return i.reply({content:'Color must be six hexadecimal characters, without #.',ephemeral:true});
   let fields;try{fields=parseFields(i.options.getString('fields'));}catch(e){return i.reply({content:e.message,ephemeral:true});}
   if(fields.length>25)return i.reply({content:'Discord allows at most 25 embed fields.',ephemeral:true});
   let thumb,image;try{thumb=attachmentUrl(i,'thumbnail');image=attachmentUrl(i,'image');}catch(e){return i.reply({content:e.message,ephemeral:true});}
   const values={guildId:i.guildId,name:i.options.getString('name',true),title:i.options.getString('title'),description:i.options.getString('description'),color,author:i.options.getString('author'),footer:i.options.getString('footer'),fields,thumbnailUrl:thumb,imageUrl:image,actorId:i.user.id};
   if(!values.title&&!values.description&&!values.imageUrl&&!values.thumbnailUrl&&!fields.length)return i.reply({content:'Add at least a title, description, image, thumbnail or field.',ephemeral:true});
   const row=svc.create(values);return i.reply({content:'Embed draft saved. Template ID: '+row.template_id+'. Preview with /embeds setup id:'+row.template_id+'.',ephemeral:true});
  }
  if(sub==='list'){const rows=svc.list(i.guildId);return i.reply({content:rows.length?rows.map(x=>'#'+x.template_id+' • **'+x.name+'** • '+(x.title||'Untitled')+(x.published_channel_id?' • published <#'+x.published_channel_id+'>':' • draft')).join('\n'):'No saved embed templates.',ephemeral:true});}
  const id=i.options.getInteger('id',true),row=svc.get(id,i.guildId);if(!row)return i.reply({content:'Template not found in this server.',ephemeral:true});
  if(sub==='link-add'){
   const label=i.options.getString('label',true).trim(),url=i.options.getString('url',true).trim();
   let parsedUrl;try{parsedUrl=new URL(url);}catch{}
   if(!label||label.length>80||!parsedUrl||parsedUrl.protocol!=='https:'||!parsedUrl.hostname||parsedUrl.username||parsedUrl.password)return i.reply({content:'Provide a button label (1–80 chars) and a valid HTTPS URL without embedded credentials.',ephemeral:true});
   const links=row.components.links||[];if(links.length>=5)return i.reply({content:'A template can have at most five URL buttons.',ephemeral:true});
   links.push({label,url});svc.setComponents(id,i.guildId,{...row.components,links});
   return i.reply({content:'URL button added. Preview the template before publishing.',ephemeral:true});
  }
  if(sub==='links-clear'){svc.setComponents(id,i.guildId,{...row.components,links:[]});return i.reply({content:'URL buttons cleared.',ephemeral:true});}
  if(sub==='select-set'){
   let options;try{options=parseSelectOptions(i.options.getString('options',true));}catch(e){return i.reply({content:e.message,ephemeral:true});}
   const placeholder=i.options.getString('placeholder')||'Choose an option';
   svc.setComponents(id,i.guildId,{...row.components,select:{placeholder,options}});
   return i.reply({content:'Interactive dropdown saved. Each choice displays its configured response privately to the member.',ephemeral:true});
  }
  if(sub==='select-clear'){svc.setComponents(id,i.guildId,{...row.components,select:null});return i.reply({content:'Dropdown cleared.',ephemeral:true});}
  if(sub==='preview'){
   try{return i.reply({embeds:[buildCustomEmbed(row)],components:buildEmbedComponents(row),ephemeral:true});}
   catch(error){return i.reply({content:'This template cannot be previewed. Check that it has valid embed content and component settings.',ephemeral:true});}
  }
  if(sub==='publish'){
   const channel=i.options.getChannel('channel')||i.channel;
   if(!channel?.isTextBased()||!channel.guild||channel.guild.id!==i.guildId)return i.reply({content:'Choose a text channel in this server.',ephemeral:true});
   const bot=await i.guild.members.fetchMe(),perms=channel.permissionsFor(bot);
   if(!perms?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages,PermissionsBitField.Flags.EmbedLinks]))return i.reply({content:'DEMON needs View Channel, Send Messages and Embed Links in the target channel.',ephemeral:true});
   try{
    const sent=await channel.send({embeds:[buildCustomEmbed(row)],components:buildEmbedComponents(row),allowedMentions:{parse:[]}});
    svc.markPublished(id,i.guildId,channel.id,sent.id);
    return i.reply({content:'Embed published in <#'+channel.id+'>.',ephemeral:true});
   }catch(error){return i.reply({content:'Could not publish this embed. Check channel permissions and template content, then try again.',ephemeral:true});}
  }
  if(sub==='delete'){svc.remove(id,i.guildId);return i.reply({content:'Embed template deleted. Previously published messages are not deleted.',ephemeral:true});}
  const patch={};if(i.options.getBoolean('clear_title'))patch.title=null;if(i.options.getBoolean('clear_description'))patch.description=null;if(i.options.getBoolean('clear_thumbnail'))patch.thumbnail_url=null;if(i.options.getBoolean('clear_image'))patch.image_url=null;for(const [key,option] of [['name','name'],['title','title'],['description','description'],['color','color'],['author','author'],['footer','footer']]){const value=i.options.getString(option);if(value!==null)patch[key]=value;}
  if(patch.color&&!/^[0-9a-fA-F]{6}$/.test(patch.color))return i.reply({content:'Color must be six hexadecimal characters, without #.',ephemeral:true});
  try{const raw=i.options.getString('fields');if(raw!==null)patch.fields=parseFields(raw);const thumb=attachmentUrl(i,'thumbnail'),image=attachmentUrl(i,'image');if(thumb)patch.thumbnail_url=thumb;if(image)patch.image_url=image;}catch(e){return i.reply({content:e.message,ephemeral:true});}
  if(patch.fields?.length>25)return i.reply({content:'Discord allows at most 25 embed fields.',ephemeral:true});
  const updated=svc.update(id,i.guildId,patch);return i.reply({content:'Template updated. Preview it with /embeds setup id:'+updated.template_id+'.',ephemeral:true});
 }
};
