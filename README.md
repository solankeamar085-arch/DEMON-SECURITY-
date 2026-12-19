# DEMON — Advanced Discord Security

Security-only Discord bot using Node.js 22+, discord.js 14 and SQLite.

## Current commands
- `!help` — categorized command directory
- `!ping` — gateway latency
- `!security` — module configuration
- `!overview` — server overview
- `!scan` — read-only sensitive permission scan
- `!module <name> on|off` — module configuration
- `!prefix <prefix>` — per-server prefix
- `!staff add @role read|config`, `!staff remove @role`, `!staff list` — staff delegation
- `!antinuke status` — Anti-Nuke settings
- `!antinuke threshold <2-10> <5-60>` — configure event threshold and time window
- `!securitylog set #channel`, `!securitylog off` — alert destination
- `!whitelist add user|role @target [global|anti_nuke]`
- `!whitelist remove user|role @target [global|anti_nuke]`
- `!whitelist list`

## Anti-Nuke detection
When `anti_nuke` is enabled, DEMON monitors audit-log events for channel/role deletion, member bans/kicks, bot additions and webhook creation/deletion. Repeated actions by one non-whitelisted actor inside a configurable time window create an incident and, when configured, an alert. User and role whitelist entries scoped to `global` or `anti_nuke` are excluded from Anti-Nuke detection. Whitelist management is server-owner only. No automatic punishment or restoration is performed.

Required bot permissions include View Audit Log, View Channels, Send Messages in the configured alert channel, and access to server members for role-based whitelist checks. Enable Guild Moderation and Message Content intents as applicable in the Discord Developer Portal.

## Setup
Copy `.env.example` to `.env`, set `DISCORD_TOKEN`, run `npm install` and `npm start`. Deploy to a Node.js host for continuous runtime; GitHub stores source only.

## Limitations
Anti-Nuke is report-only and does not guarantee prevention. Detection depends on Discord audit-log event delivery and permissions. Other module switches remain configuration-only until their detectors are implemented. Permission scanning is read-only. Test in a private server before production.
