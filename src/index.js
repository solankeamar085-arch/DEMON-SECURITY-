const {Client,GatewayIntentBits,Partials}=require('discord.js');
const {loadConfig}=require('./config');
const {createDatabase}=require('./database');
const {loadCommands}=require('./commands/loader');
const {resolveAccess,hasAccess}=require('./security/access');
const {startAntiNuke}=require('./security/antiNuke');
const {makeEmbed}=require('./utils/embeds');
async function main(){
 const config=loadConfig(),database=createDatabase(config.databasePath,config.prefix);
 const client=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers,GatewayIntentBits.GuildMessages,GatewayIntentBits.MessageContent,GatewayIntentBits.GuildModeration],partials:[Partials.Channel]});
 const commands=loadCommands();console.log('[DEMON] Loaded '+commands.size+' categorized commands.');
 client.once('clientReady',c=>console.log('[DEMON] Ready as '+c.user.tag));
 startAntiNuke(client,database,config);
 client.on('messageCreate',async message=>{if(!message.guild||message.author.bot)return;try{const settings=database.ensureGuild(message.guild.id);if(!message.content.startsWith(settings.prefix))return;const parts=message.content.slice(settings.prefix.length).trim().split(/\s+/),name=(parts.shift()||'').toLowerCase();if(!name)return;const command=commands.get(name);if(!command)return;const access=resolveAccess({message,database,botOwnerId:config.ownerId});if(!hasAccess(access,command.access||'NONE'))return message.reply('You do not have permission to use this DEMON security command.');await command.execute({message,client,args:parts,commands,database,config,access,makeEmbed:(title,description)=>makeEmbed(config,title,description)});}catch(error){console.error('[DEMON] Command error:',error);await message.reply('DEMON could not complete that command. The error has been logged.').catch(()=>{});}});
 const shutdown=signal=>{console.log('[DEMON] '+signal+' received; shutting down.');client.destroy();try{database.close();}catch{}process.exit(0);};process.once('SIGINT',()=>shutdown('SIGINT'));process.once('SIGTERM',()=>shutdown('SIGTERM'));await client.login(config.token);
}
main().catch(error=>{console.error('[DEMON] Startup failed:',error);process.exitCode=1;});
