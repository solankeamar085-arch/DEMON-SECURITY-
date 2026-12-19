# DEMON — Advanced Discord Security

Security-only Discord bot using Node.js 22+, discord.js 14 and SQLite.

## Current commands
- help — categorized command directory
- ping — gateway latency
- security — module configuration (READ)
- overview — server security overview (READ)
- scan — read-only sensitive permission scan (READ)
- module <name> on|off — module configuration (CONFIG)
- prefix <prefix> — per-server prefix (CONFIG)
- staff add @role read|config — delegate a role (OWNER)
- staff remove @role — revoke a delegated role (OWNER)
- staff list — list delegated roles (OWNER)

## Access
OWNER is the Discord server owner or optional configured bot owner. CONFIG is OWNER, Manage Server, or a delegated CONFIG role. READ includes CONFIG and delegated READ roles. Only OWNER can delegate roles; maximum 10 roles per server.

## Setup
Copy .env.example to .env, set DISCORD_TOKEN, run npm install and npm start. Enable Message Content Intent in the Discord Developer Portal.

GitHub stores source code; it does not host a continuously running bot. Deploy to a Node.js host and set secrets there.

## Limitations
Module switches save configuration only. Anti-nuke, anti-raid, anti-spam, link/phishing detection, quarantine automation, punishment workflows and automated remediation are not implemented yet. Permission scanning is report-only and never changes roles. Test in a private server before production.
