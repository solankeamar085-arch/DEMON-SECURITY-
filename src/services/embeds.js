import { EmbedBuilder } from 'discord.js';

const COLORS = /^[0-9a-fA-F]{6}$/;
function parseFields(raw) {
  if (!raw) return [];
  return raw.split(';').map(part => {
    const split = part.indexOf('|');
    if (split < 1) throw new TypeError('Fields must use Name|Value;Name|Value format.');
    const name = part.slice(0, split).trim(), value = part.slice(split + 1).trim();
    if (!name || !value || name.length > 256 || value.length > 1024) throw new TypeError('Each field needs a name (max 256) and value (max 1024).');
    return { name, value, inline: false };
  });
}
export function createEmbedService(db) {
  function create(v) {
    const id = db.prepare('INSERT INTO embed_templates (guild_id,name,title,description,color,author,footer,thumbnail_url,image_url,fields_json,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(v.guildId,v.name,v.title||null,v.description||null,v.color||'9f1239',v.author||null,v.footer||null,v.thumbnailUrl||null,v.imageUrl||null,JSON.stringify(v.fields||[]),v.actorId).lastInsertRowid;
    return get(Number(id),v.guildId);
  }
  function get(id,guildId) { const row=db.prepare('SELECT * FROM embed_templates WHERE template_id=? AND guild_id=?').get(id,guildId); return row ? {...row,fields:JSON.parse(row.fields_json||'[]')} : null; }
  function list(guildId) { return db.prepare('SELECT template_id,name,title,created_at,published_channel_id,published_message_id FROM embed_templates WHERE guild_id=? ORDER BY template_id DESC LIMIT 25').all(guildId); }
  function update(id,guildId,patch) {
    const current=get(id,guildId); if(!current)return null;
    const next={...current,...patch};
    db.prepare('UPDATE embed_templates SET name=?,title=?,description=?,color=?,author=?,footer=?,thumbnail_url=?,image_url=?,fields_json=?,updated_at=CURRENT_TIMESTAMP WHERE template_id=? AND guild_id=?')
      .run(next.name,next.title||null,next.description||null,next.color||'9f1239',next.author||null,next.footer||null,next.thumbnail_url||null,next.image_url||null,JSON.stringify(next.fields||[]),id,guildId);
    return get(id,guildId);
  }
  function markPublished(id,guildId,channelId,messageId) { return db.prepare('UPDATE embed_templates SET published_channel_id=?,published_message_id=?,updated_at=CURRENT_TIMESTAMP WHERE template_id=? AND guild_id=?').run(channelId,messageId,id,guildId).changes>0; }
  function remove(id,guildId) { return db.prepare('DELETE FROM embed_templates WHERE template_id=? AND guild_id=?').run(id,guildId).changes>0; }
  return {create,get,list,update,markPublished,remove};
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
export { parseFields };
