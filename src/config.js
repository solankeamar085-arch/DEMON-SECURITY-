const path = require('node:path');
require('dotenv').config();
function required(name) { const value = process.env[name]?.trim(); if (!value) throw new Error(`Missing required environment variable: ${name}`); return value; }
function loadConfig() {
 const prefix=(process.env.COMMAND_PREFIX||'!').trim(); if(!prefix||prefix.length>5||/\s/.test(prefix)) throw new Error('COMMAND_PREFIX must be 1–5 non-space characters.');
 const color=process.env.EMBED_COLOR||'#B42336'; if(!/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error('EMBED_COLOR must be a hex colour.');
 return {token:required('DISCORD_TOKEN'),prefix,databasePath:path.resolve(process.env.DATABASE_PATH||'./storage/demon.sqlite'),ownerId:process.env.BOT_OWNER_ID||null,embedColor:color};
}
module.exports={loadConfig};
