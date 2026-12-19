# DEMON — All-in-One Discord Bot

A multi-server Discord management bot with a Discord-only configuration experience. No web dashboard.

## Product rules
- Slash commands for common actions and interactive setup.
- Prefix commands (default `d!`) for advanced configuration.
- Guild-scoped settings and data.
- Shared services and permission checks across command interfaces.
- Black/crimson premium identity.
- No AI, music, games, or notification system.

## Planned modules
Security, moderation, roles and button roles, welcome/goodbye, tickets, embeds, rules and verification, community tools, backup, logs, and utilities.

## Current status
This branch is the clean rebuild foundation. Only General commands and the runtime/database foundation are included initially. Other modules must be implemented and tested before being advertised as available.

## Requirements
- Node.js 22+
- Discord application and bot token
- SQLite support for the hosting environment

## Setup
1. Copy `.env.example` to `.env` and fill in the values.
2. Install dependencies with `npm install`.
3. Register commands with `npm run deploy:commands`.
4. Start with `npm start`.

Never commit `.env` or a bot token.
