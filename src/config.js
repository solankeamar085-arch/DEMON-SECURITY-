import 'dotenv/config';

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export const config = Object.freeze({
  token: required('DISCORD_TOKEN'),
  clientId: required('DISCORD_CLIENT_ID'),
  ownerId: process.env.BOT_OWNER_ID?.trim() || null,
  prefix: process.env.COMMAND_PREFIX?.trim() || 'd!',
  databasePath: process.env.DATABASE_PATH?.trim() || './storage/demon.sqlite',
  nodeEnv: process.env.NODE_ENV || 'production'
});
