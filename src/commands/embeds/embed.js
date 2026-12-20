import { SlashCommandBuilder, PermissionsBitField, ChannelType } from 'discord.js';
import { createEmbedService, buildCustomEmbed, buildEmbedComponents, parseFields, parseSelectOptions } from '../../services/embeds.js';
import { buildEmbedSetupPanel } from '../../services/embedSetupPanel.js';
import { hasInteractionPermission } from '../../services/access.js';
const manage=PermissionsBitField.Flags.ManageMessages;
function attachmentUrl(i,key){const a=i.options.getAttachment(key);if(!a)return undefined;if(!/^https:\/\//i.test(a.url)||!/^image\//i.test(a.contentType||''))throw new TypeError('Upload a valid image attachment.');if(a.size>8*1024*1024)throw new TypeError('Image must be 8 MB or smaller.');return a.url;}
export default {
 category:'embeds',
 data:new SlashCommandBuilder().setName('embed').setDescription('Create and publish reusable custom embeds.')
  .addSubcommand(s=>s.setName('setup').setDescription('Open the Embed Builder Control Center.'))
  .addSubcommand(s=>s.setName('create').setDescription('Save a new embed template.')
   .addStringOption(o=>o.setName('name').setDescription('Template name').setRequired(true).setMaxLength(60))
   .addStringOption(o=>o.setName('title').setDescription('Embed title').setMaxLength(256))
   .addStringOption(o=>o.setName('description').setDescription('Embed description').setMaxLength(4000))
   .addStringOption(o=>o.setName('color').setDescription('Hex color without #, e.g. 9f1239').setMaxLength(6))
   .addStringOption(o=>o.setName('author').setDescription('Author label').setMaxLength(256))
   .addStringOption(o=>o.setName('footer').setDescription('Footer text').setMaxLength(2048))
   .addStringOption(o=>o.setName('fields').setDescription('Fields: Name|Value;Name|Value').setMaxLength(3000))
   .addAttachmentOption(o=>o.setName('thumbnail').setDescription('Upload thumbnail image'))
   .addAttachmentOption(o=>o.setName('image').setDescription('Upload main image')))
  .addSubcommand(s=>s.setName('edit').setDescription('Edit a saved template; omitted options stay unchanged.')
   .addIntegerOption(o=>o.setName('id').setDescription('Template ID').setRequired(true).setMinValue(1))
   .addStringOption(o=>o.setName('name').setDescription('Template name').setMaxLength(60))
   .addStringOption(o=>o.setName('title').setDescription('New title; use clear_title to clear').setMaxLength(256))
   .addStringOption(o=>o.setName('description').setDescription('New description').setMaxLength(4000))
   .addBooleanOption(o=>o.setName('clear_title').setDescription('Clear the current title'))
   .addBooleanOption(o=>o.setName('clear_description').setDescription('Clear the current description'))
   .addBooleanOption(o=>o.setName('clear_thumbnail').setDescription('Remove the current thumbnail'))
   .addBooleanOption(o=>o.setName('clear_image').setDescription('Remove the current main image'))
   .addStringOption(o=>o.setName('color').setDescription('Hex color without #').setMaxLength(6))
   .addStringOption(o=>o.setName('author').setDescription('Author text').setMaxLength(256))
   .addStringOption(o=>o.setName('footer').setDescription('Footer text').setMaxLength(2048))
   .addStringOption(o=>o.setName('fields').setDescription('Replace fields: Name|Value;Name|Value').setMaxLength(3000))
   .addAttachmentOption(o=>o.setName('thumbnail').setDescription('Replace thumbnail image'))
   .addAttachmentOption(o=>o.setName('image').setDescription('Replace main image')))
  .addSubcommand(s=>s.setName('preview').setDescription('Preview a saved template.')
   .addIntegerOption(o=>o.setName('id').setDescription('Template ID').setRequired(true).setMinValue(1)))
  .addSubcommand(s=>s.setName('publish').setDescription('Publish a template to a channel.')
   .addIntegerOption(o=>o.setName('id').setDescription('Template ID').setRequired(true).setMinValue(1))
   .addChannelOption(o=>o.setName('channel').setDescription('Target channel').addChannelTypes(ChannelType.GuildText)))
  .addSubcommand(s=>s.setName('list').setDescription('List saved templates.'))
  .addSubcommand(s=>s.setName('delete').setDescription('Delete a saved template.')
   .addIntegerOption(o=>o.setName('id').setDescription('Template ID').setRequired(true).setMinValue(1)))
  .addSubcommand(s=>s.setName('link-add').setDescription('Add a URL button to a template.')
   .addIntegerOption(o=>o.setName('id').setDescription('Template ID').setRequired(true).setMinValue(1))
   .addStringOption(o=>o.setName('label').setDescription('Button label (max 80)').setRequired(true).setMaxLength(80))
   .addStringOption(o=>o.setName('url').setDescription('HTTPS destination URL').setRequired(true).setMaxLength(500)))
  .addSubcommand(s=>s.setName('links-clear').setDescription('Remove all URL buttons from a template.')
   .addIntegerOption(o=>o.setName('id').setDescription('Template ID').setRequired(true).setMinValue(1)))
  .addSubcommand(s=>s.setName('select-set').setDescription('Configure an interactive dropdown.')
   .addIntegerOption(o=>o.setName('id').setDescription('Template ID').setRequired(true).setMinValue(1))
   .addStringOption(o=>o.setName('options').setDescription('Label|Description|Response;...').setRequired(true).setMaxLength(4000))
   .addStringOption(o=>o.setName('placeholder').setDescription('Dropdown prompt').setMaxLength(150)))
  .addSubcommand(s=>s.setName('select-clear').setDescription('Remove the dropdown from a template.')
   .addIntegerOption(o=>o.setName('id').setDescription('Template ID').setRequired(true).setMinValue(1))),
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
   const row=svc.create(values);return i.reply({content:'Embed draft saved. Template ID: '+row.template_id+'. Preview with /embed preview id:'+row.template_id+'.',ephemeral:true});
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
  const updated=svc.update(id,i.guildId,patch);return i.reply({content:'Template updated. Preview it with /embed preview id:'+updated.template_id+'.',ephemeral:true});
 }
};
