# DEMON — All-in-One Discord Bot

A public, multi-server Discord management bot configured entirely inside Discord. **There is no web dashboard.**

## Product rules
- Slash commands are for common actions and interactive setup.
- Prefix commands (default `d!`) are for advanced configuration.
- Every guild's settings and records are isolated by Discord guild ID.
- Slash and prefix interfaces must call shared services as modules are added.
- Premium black/crimson visual identity.
- Excluded: AI, music, games, and a general notification system.

## Planned modules
1. General and Help Center
2. Security: anti-nuke, raid, bot, spam, link, phishing, webhook, mass mention, alt/scam signals, scans and incident audit
3. Moderation and AutoMod
4. Roles, staff permissions, button/reaction/self roles, auto and temporary roles
5. Welcome and Goodbye
6. Tickets
7. Embeds and panels
8. Rules and verification
9. Community tools (suggestions, polls, giveaways, starboard, invite tracking)
10. Backup and logs
11. Utility

A module must not be advertised as active until implementation and tests are complete.

## Current implementation
- Node.js 22+ and discord.js v14 runtime.
- SQLite database with guild settings and audit-event foundation.
- Slash command loader and General commands: `/help` lists loaded categories and `/help category:<name>` shows command options; `/ping` reports response and gateway latency; `/botinfo` shows runtime and bot statistics.
- Utility commands: `/userinfo [user]`, `/serverinfo`, `/channelinfo channel:<channel>`, `/avatar [user]`, and `/servericon`; `/role info` remains available in the Roles category.
- AutoMod: `/automod status`, `/automod enable|disable`, `/automod filter`, `/automod exempt-add|exempt-remove`, and channel exemption commands. Configurable invite-link, external-link, mass-mention, excessive-caps and repeated-message filters; matching messages are deleted only when DEMON has Manage Messages. Per-guild user/role/channel exemptions and security incident logging; no automatic timeout or ban.
- Moderation commands: `/ban`, `/unban`, `/kick`, `/warn`, `/warnings`, `/timeout`, `/untimeout`, `/modlog`, `/purge`, `/slowmode`, `/lockdown`, and `/warnconfig`. Case numbering, lookup, and member histories are guild-scoped. Purge is capped at 100 recent messages (Discord excludes messages older than 14 days from bulk deletion). Slowmode supports 0–21600 seconds. Lockdown stores and restores the prior @everyone Send Messages state for the selected channel; explicit role allows may still grant access. Warning thresholds (default 3) count recorded warnings cumulatively and generate staff-review notices only; no automatic timeout or ban. Actions write audit records and moderation logs when configured.
- Role tools: `/role info`, `/role create`, `/role protect`, `/role unprotect`, `/role protected`, and `/permissions` read-only risk scan. Role event logs include exact permission additions/removals and role-position changes when Discord supplies the update event. The server owner maintains a per-guild protected-role registry; protected roles are excluded from DEMON role panels, reaction roles, auto-role, temporary-role assignment and verification grants. Protection is enforced by DEMON automation only; it does not prevent administrators from changing the role directly in Discord. Protect/unprotect actions are recorded in audit events, and the registry is included in backups. The scanner fetches the latest role list, includes @everyone, skips integration-managed roles, and ranks Administrator grants as critical with separate high/medium/low permission findings.
- Button role panels: `/rolepanel create`, `/rolepanel publish`, `/rolepanel list`, `/rolepanel delete`; panel buttons toggle safe, non-privileged roles with bot hierarchy validation.
- Reaction Roles: `/reactionrole add`, `/reactionrole remove`, `/reactionrole list`; Unicode and custom emoji reactions toggle safe roles with bot hierarchy checks and role-change logging.
- Auto Role: `/autorole set`, `/autorole disable`, `/autorole status`; new members receive the configured safe role when enabled.
- Welcome and Goodbye: `/welcome` and `/goodbye` each support `setup`, `edit`, `preview`, `test`, `status`, `enable`, and `disable`; settings are independent per server and per message type. The member's current Discord avatar is rendered as the thumbnail, while the separately uploaded banner is rendered as the embed image. Banner proportions are left to Discord's native embed rendering (no forced crop or stretch). Templates support `{user}`, `{username}`, `{server}`, `{memberCount}` / `{memberNumber}`, `{userId}`, `{createdAt}`, and `{joinedAt}`; user-controlled templates cannot trigger mentions.
- Tickets: `/ticket setup|status|list|claim|assign|priority|category|transcript|close|reopen|add|remove`; private per-ticket channels, one-open-ticket-per-member check, opener/support access controls, support claiming and assignment, Low/Normal/High/Urgent priority, General/Billing/Report/Technical category labels, member access management, close/reopen, ticket logs, and optional transcript archive. Transcript export pages through up to the latest 500 messages and includes available text and attachment URLs; deleted content and attachment files themselves cannot be reconstructed.
- Embeds: `/embed create|edit|preview|publish|list|delete|link-add|links-clear|select-set|select-clear`; guild-scoped saved templates, title/description/color/author/footer/fields, image and thumbnail uploads, reusable HTTPS URL buttons (up to five), interactive dropdowns (up to 25 choices with private response text), preview and channel publishing. Existing templates are migrated with empty component settings; component configuration is included in the existing embed-template backup table.
- Log channel configuration: `/logs set`, `/logs status`; per-guild destinations for security, moderation, members, messages, roles, channels, voice and tickets. Rich event embeds require View Channel, Send Messages and Embed Links.
- Owner-only Auto Setup: `/setup start` creates a private `DEMON LOGS` category and eight destinations (security, moderation, members, roles, channels, messages, voice, tickets), then saves each destination to that server's database. `/setup status` checks the saved destinations.
- Staff access registry: `/staff grant`, `/staff revoke`, `/staff list`; only the server owner can change grants. High Staff can use the configured moderation permissions plus Manage Messages and Manage Server; Moderator can use Ban Members, Kick Members and Moderate Members; Support is a ticket/support designation and does not bypass Discord permissions. The grant system is guild-scoped. Delegated access is checked again inside supported command and setup-panel actions: Moderator grants cover the configured routine moderation permissions; High Staff additionally covers Manage Messages and eligible Manage Server workflows (including supported AutoMod, Community/Giveaway, and prefix configuration actions). Role administration and channel-management actions continue to require their native Discord permissions; no staff tier grants Administrator or bypasses target/bot role hierarchy. No staff tier grants Administrator or bypasses target/bot role hierarchy.
- Backup & Restore: `/backup create`, `/backup list`, `/backup restore id:<id> confirm:true`, and `/backup delete`; server-owner-only, guild-scoped configuration snapshots stored in SQLite with transactional restore and audit records. Backups cover DEMON-managed configuration tables only, including AutoMod and moderation threshold/lockdown settings; they do not recreate deleted Discord messages, channels, roles, members or attachment data. Export the hosting database separately for disaster recovery.
- Security controls: `/security status`, `/security module`, `/security incidents`, `/security incident-close`, `/security raid-config`, `/security nuke-config`, `/security whitelist-add|whitelist-remove|whitelist-list`, and `/scan`; per-guild module settings, severity-validated incident records, open/closed incident review, and audit entries when settings or incident status change. Security whitelist supports trusted user/role entries scoped to one detection module or all security modules; trusted entries suppress the matching detection for that user or role, are isolated per guild, and are included in configuration backups. Manage them with `/security whitelist-add`, `/security whitelist-remove`, and `/security whitelist-list` (Manage Server/server owner required). Anti-Nuke has per-server sensitive audit-action threshold (2–15) and time window (5–60 seconds), defaulting to 5 actions in 10 seconds; it monitors channel/role deletion, bans/kicks, webhook changes, bot additions, server settings and role updates, grouped by attributed executor, with a 60-second alert cooldown per actor. Anti-Raid has per-server join threshold (3–30), time window (5–120 seconds), and new-account age signal (0–720 hours). Defaults are 8 joins in 10 seconds and 168-hour account-age signal. A rapid-join pattern creates a high/critical incident and security log alert with a 60-second alert cooldown. Anti-Nuke records a high/critical suspicious-administrator-activity incident only after the configured threshold is reached. It also watches role create/update audit entries for newly granted dangerous permissions (including Administrator) and records a dedicated critical/high incident with the actor, role and newly added permission names; repeated alerts for the same role are cooled down for 30 seconds. These checks do not automatically ban/kick, remove permissions, or roll back server changes. Anti-Alt uses the configured account-age threshold. Incident closure records review only; it does not take action against members or alter server resources.
- Server event logs: member join/leave and nickname changes; message edits/deletes/bulk deletes; role create/delete/update and member role changes; channel create/delete/update; voice join/leave/move, mute/deafen, stream and camera state changes; moderation timeout changes. Message content is included only when Discord supplies a cached message. Voice logs require the Guild Voice States intent. Logs are informational records and do not automatically punish members.
- Prefix parser with `help`, `ping`, and `prefix set`.
- Prefix is guild-specific; changing it requires Manage Server.
- Graceful shutdown and centralized error logging.

## Discord Developer Portal setup
Enable the **Message Content Intent** and **Server Members Intent** in the Developer Portal. Anti-Raid and Anti-Alt require the Server Members intent to receive join events. Anti-Nuke and dangerous role-permission grant monitoring require the Guild Moderation intent and the bot's View Audit Log permission. The runtime also requests Guild Moderation events for audit-log based detections and Guild Voice States for voice activity logs. Keep the **Guilds**, **Guild Messages**, and **Guild Message Reactions** intents enabled. The Auto Setup command requires Manage Channels permission for DEMON. Grant only the permissions required by each module; do not grant Administrator by default.

## Hosting setup
1. Use Node.js 22 or newer.
2. Set `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, and optionally `BOT_OWNER_ID`.
3. Copy `.env.example` to `.env`; never commit secrets.
4. Install dependencies with `npm install`.
5. Register slash commands with `npm run deploy:commands`.
6. Start with `npm start`.

## Quality and safety
- Add automated tests for every service and command module. Permission scanner coverage includes Administrator severity, managed-role exclusion, and @everyone scanning.
- Enforce Discord permission and role-hierarchy checks on the server.
- Staff grant overrides are deliberately limited: `/ban` and `/warn` recognize the High Staff and Moderator tiers; all other commands retain their own native permission checks until explicitly integrated and tested.
- Button role panels, Reaction Roles, Auto Role, temporary-role assignment and verification role grants reject protected roles in addition to privileged roles and bot-hierarchy violations. Panel editing and multi-role dropdown panels remain pending.
- Auto Setup currently automates the private log category and log destinations. Welcome and Goodbye and Tickets have separate setup commands; verification and other module setup flows will be added with those modules.
- Embed and member-message templates store Discord attachment CDN URLs for uploaded images; Discord-hosted attachments remain subject to Discord's media availability and permissions. Published messages are not automatically edited when a template changes. Embed URL buttons open HTTPS destinations; dropdown selections return their configured text privately to the selecting member. Member-message preview is ephemeral and does not post a test message publicly.
- Ticket transcripts are plain-text exports of at most the latest 500 messages; they include available attachment URLs, not the attachment file contents, and cannot restore deleted messages. Ticket channels and transcripts require the bot's channel/message permissions.
- Log channel destinations are saved per server. Member, message, role, channel, voice and timeout event handlers are active when their destinations are configured. Deleted message content may be unavailable when Discord does not provide a cached message. Ticket and some moderation command log delivery also depends on the individual command handlers.
- Use confirmation for destructive actions and write audit records.
- Never claim backup can restore data Discord does not expose.
- Keep secrets out of source control and logs.


## Rules & Verification

- `/rules setup` publishes a guild-specific rules panel with an optional uploaded image banner; `/rules status` and `/rules publish` manage it.
- Members explicitly accept the rules with the panel button. Acceptance is stored per guild and member.
- `/verification setup` configures a verification channel, verified role, optional unverified role removal, optional log channel, message, and uploaded banner. `/verification status`, `/verification enable`, and `/verification disable` manage it.
- Verification only grants a configured normal role after a button click (and, when a rules panel exists, rules acceptance). It is not CAPTCHA, identity verification, or proof that a user is human. The configured role must be below DEMON's highest role; DEMON needs Manage Roles.
- Rules acceptance and verification records are guild-scoped. Existing published panels are not automatically edited when configuration changes; publish again to create an updated panel.


## Community (Suggestions & Polls)

- `/community suggestion-setup` configures the per-server public suggestion channel.
- `/community suggest` submits an idea; `/community suggestion-list`, `/community approve`, and `/community reject` manage pending suggestions. Review actions require Manage Server and update the original suggestion post when it is still available.
- `/community poll` creates a 2–5 option button poll; voters can change their vote. Optional duration is recorded as an end-time label, but automatic closure is not yet scheduled; use `/community poll-end` to close and publish results.
- `/community poll-list` lists recent polls. Polls and votes are isolated by guild.


## Giveaways

- `/giveaway start` creates a free-entry giveaway with a prize, 1–10 winners, a duration of 1 minute to 7 days, and an optional text channel. Start/end/reroll require Manage Server.
- Members enter using the message button; duplicate entries are ignored. Entry and winner records are scoped to the server.
- Giveaways end automatically while DEMON is online; active timers are restored after restart. If DEMON is offline at the deadline, it finalizes after the next startup recovery.
- `/giveaway end` ends early and draws winners; `/giveaway reroll` chooses one additional winner from remaining entrants; `/giveaway list` lists recent records.
- Winner selection uses Node's cryptographic random integer generator. Giveaways are free-entry; no purchase or payment feature is provided.
- No eligible entrants means no winner. Discord channel/message permissions are required to publish and update giveaway posts.


## Starboard

- `/starboard setup` configures a text channel, reaction threshold (1–50), and Unicode or custom server emoji. `/starboard status` shows settings; `/starboard disable` disables new updates.
- Messages reaching the threshold are featured once; reaction additions/removals update the count and remove the post if it falls below threshold. Source-message deletion removes its featured post.
- Bot authors and the original author’s own reactions are excluded. Configuration and source-to-featured-message mappings are guild-scoped.
- DEMON needs View Channel, Send Messages, Embed Links and Read Message History in the starboard channel. Reaction event delivery depends on the bot's Discord intents and channel access.



## Invite Tracking

- `/invites setup` enables per-server invite attribution; `/invites status`, `/invites leaderboard`, and `/invites user` show status and recorded referral counts. `/invites disable` stops new tracking but retains history. Setup/disable require Manage Server.
- DEMON requires the Discord Server Invites intent and the bot's Manage Server permission to fetch invite usage. Enable the Server Invites intent in the Developer Portal and grant Manage Server to the bot.
- Join attribution is recorded only when one invite's usage counter increases unambiguously. Vanity URL joins are identified when their usage counter increases. Multiple simultaneous counter changes or unavailable invite data are marked ambiguous/unknown rather than guessed.
- Invite usage snapshots are refreshed at startup and on invite create/delete events. Existing referral records are guild-scoped and retained after tracking is disabled.



## Backup & Restore

- Backups include DEMON configuration records such as module settings, staff grants, protected-role registry, role panels, logs, welcome/goodbye, ticket settings, embed templates, rules, verification, suggestions, starboard, invite settings, AutoMod, warning thresholds and saved channel lockdown states.
- `/backup restore` requires explicit confirmation and only the server owner can run backup management. Restore replaces the included configuration rows for that guild in one SQLite transaction; a failure rolls back the transaction.
- Backups are stored inside the same SQLite database, not as independent downloadable files. Copy the hosting database using the hosting provider's backup feature for off-host recovery.
- Discord messages, channels, roles, members, uploaded media and other remote resources cannot be reconstructed by this configuration backup.

## Temporary Roles

- `/temprole add` assigns a normal, non-privileged role to a member for 1 minute to 30 days. `/temprole remove` cancels an active timer and removes the role; `/temprole list` shows active assignments.
- Assignment and removal require Manage Roles. DEMON validates role hierarchy and rejects managed or privileged roles. Expiry jobs are stored in SQLite and resumed after restart; if Discord permissions or hierarchy prevent removal, DEMON logs the issue and retries on its next expiry cycle.
- Timed assignments are server-scoped. Removing a role manually in Discord does not automatically cancel its timer; the expiry worker will simply mark the assignment complete when due.
