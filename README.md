# DEMON — Advanced Discord Security

Security-only Discord bot using Node.js 22+, discord.js 14 and SQLite.

## Current commands
- `!help` — categorized command directory
- `!ping` — gateway latency
- `!security` — module configuration (READ)
- `!overview` — server overview (READ)
- `!scan` — read-only sensitive permission scan (READ)
- `!module <name> on|off` — module configuration (CONFIG)
- `!prefix <prefix>` — per-server prefix (CONFIG)
- `!staff add @role read|config`, `!staff remove @role`, `!staff list` — staff delegation (OWNER)
- `!antinuke status` — Anti-Nuke detector settings (CONFIG)
- `!antinuke threshold <2-10> <5-60>` — configure event threshold and time window (CONFIG)
- `!securitylog set #channel`, `!securitylog off` — alert destination (CONFIG)

## Anti-Nuke detection (initial report-only release)
When the `anti_nuke` module is enabled, DEMON monitors Discord audit-log events for channel/role deletion, member bans/kicks, bot additions and webhook creation/deletion. Repeated actions by the same actor inside a configurable time window create an incident and, when a log channel is configured, an alert. Duplicate audit entries are ignored. No automatic punishment or restoration is performed.

Required bot permissions include View Audit Log, View Channels and Send Messages in the configured alert channel. Enable the Guild Moderation gateway intent in the bot code and ensure the bot has View Audit Log permission in the server. Message Content Intent is also required for prefix commands.

## Setup
Copy `.env.example` to `.env`, set `DISCORD_TOKEN`, run `npm install` and `npm start`.

GitHub stores source code; it does not host a continuously running bot. Deploy to a Node.js host and set secrets there.

## Limitations
Anti-Nuke is report-only and does not guarantee prevention. Detection depends on Discord audit-log event delivery and permissions. Module switches for Anti-Raid, Anti-Bot, Anti-Spam, Anti-Mention, Anti-Link, Anti-Phishing, Anti-Webhook, permission guard and quarantine are configuration only; their detectors are not implemented yet. Permission scanning is report-only and never changes roles. Test in a private server before production.
