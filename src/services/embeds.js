import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, StringSelectMenuBuilder } from 'discord.js';

const COLORS = /^[0-9a-fA-F]{6}$/;
export function parseFields(raw) {
  if (!raw) return [];
  return raw.split(';').map(part => {
    const split = part.indexOf('|');
    if (split < 1) throw new TypeError('Fields must use Name|Value;Name|Value format.');
    const name = part.slice(0, split).trim(), value = part.slice(split + 1).trim();
    if (!name || !value || name.length > 256 || value.length > 1024) throw new TypeError('Each field needs a name (max 256) and value (max 1024).');
    return { name, value, inline: false };
  });
}
export function parseSelectOptions(raw) {
  if (!raw) throw new TypeError('Add at least one dropdown option.');
  const options = raw.split(';').map((part, index) => {
    const bits = part.split('|').map(value => value.trim());
    if (bits.length !== 3 || bits.some(value => !value)) throw new TypeError('Dropdown options use Label|Description|Response;Label|Description|Response format.');
    const [label, description, response] = bits;
    if (label.length > 100 || description.length > 100 || response.length > 1800) throw new TypeError('Dropdown label/description max 100 characters; response max 1800.');
    return { label, description, response, value: String(index) };
  });
  if (options.length > 25) throw new TypeError('Discord allows at most 25 dropdown options.');
  return options;
}
function parseComponents(value) {
  if (!value) return { links: [], select: null };
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return { links: Array.isArray(parsed.links) ? parsed.links : [], select: parsed.select || null };
  } catch { return { links: [], select: null }; }
}
export function createEmbedService(db) {
  function create(v) {
    const components = parseComponents(v.components);
    const id = db.prepare('INSERT INTO embed_templates (guild_id,name,title,description,color,author,footer,thumbnail_url,image_url,fields_json,created_by,components_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(v.guildId,v.name,v.title||null,v.description||null,v.color||'9f1239',v.author||null,v.footer||null,v.thumbnailUrl||null,v.imageUrl||null,JSON.stringify(v.fields||[]),v.actorId,JSON.stringify(components)).lastInsertRowid;
    return get(Number(id),v.guildId);
  }
  function get(id,guildId) {
    const row=db.prepare('SELECT * FROM embed_templates WHERE template_id=? AND guild_id=?').get(id,guildId);
    return row ? {...row,fields:JSON.parse(row.fields_json||'[]'),components:parseComponents(row.components_json)} : null;
  }
  function list(guildId) { return db.prepare('SELECT template_id,name,title,created_at,published_channel_id,published_message_id FROM embed_templates WHERE guild_id=? ORDER BY template_id DESC LIMIT 25').all(guildId); }
  function update(id,guildId,patch) {
    const current=get(id,guildId); if(!current)return null;
    const next={...current,...patch};
    const components=parseComponents(next.components);
    db.prepare('UPDATE embed_templates SET name=?,title=?,description=?,color=?,author=?,footer=?,thumbnail_url=?,image_url=?,fields_json=?,components_json=?,updated_at=CURRENT_TIMESTAMP WHERE template_id=? AND guild_id=?')
      .run(next.name,next.title||null,next.description||null,next.color||'9f1239',next.author||null,next.footer||null,next.thumbnail_url||null,next.image_url||null,JSON.stringify(next.fields||[]),JSON.stringify(components),id,guildId);
    return get(id,guildId);
  }
  function setComponents(id,guildId,components) { return update(id,guildId,{components:parseComponents(components)}); }
  function markPublished(id,guildId,channelId,messageId) { return db.prepare('UPDATE embed_templates SET published_channel_id=?,published_message_id=?,updated_at=CURRENT_TIMESTAMP WHERE template_id=? AND guild_id=?').run(channelId,messageId,id,guildId).changes>0; }
  function remove(id,guildId) { return db.prepare('DELETE FROM embed_templates WHERE template_id=? AND guild_id=?').run(id,guildId).changes>0; }
  return {create,get,list,update,setComponents,markPublished,remove};
}
export function buildCustomEmbed(template) {
  const color=COLORS.test(template.color||'')?parseInt(template.color,16):0x9f1239;
  const embed=new EmbedBuilder().setColor(color);
  if(template.title)embed.setTitle(template.title);
  if(template.description)embed.setDescription(template.description);
  if(template.author)embed.setAuthor({name:template.author.slice(0,256)});
  if(template.footer)embed.setFooter({text:template.footer.slice(0,2048)});
  if(template.thumbnail_url)embed.setThumbnail(template.thumbnail_url);
  if(template.image_url)embed.setImage(template.image_url);
  const fields=template.fields||[];
  if(fields.length)embed.addFields(fields.slice(0,25));
  return embed;
}
export function buildEmbedComponents(template) {
  const config=parseComponents(template.components||template.components_json);
  const rows=[];
  if(config.links.length) {
    const row=new ActionRowBuilder();
    for(const link of config.links.slice(0,5))row.addComponents(new ButtonBuilder().setLabel(link.label).setStyle(ButtonStyle.Link).setURL(link.url));
    rows.push(row);
  }
  if(config.select?.options?.length) {
    const menu=new StringSelectMenuBuilder()
      .setCustomId('demon:embed:select:'+template.guild_id+':'+template.template_id)
      .setPlaceholder((config.select.placeholder||'Choose an option').slice(0,150))
      .addOptions(config.select.options.slice(0,25).map((option,index)=>({label:option.label,description:option.description,value:String(index)})));
    rows.push(new ActionRowBuilder().addComponents(menu));
  }
  return rows;
}
export function getEmbedSelectResponse(template, value) {
  const config=parseComponents(template.components||template.components_json);
  const index=Number(value);
  if(!Array.isArray(config.select?.options)||!Number.isInteger(index)||index<0||index>=config.select.options.length)return null;
  return config.select.options[index].response||null;
}
