# After the River · 河牌之后

[简体中文](README.md) · **English**

Practice no-limit Texas Hold’em with virtual chips at a table for two to six players. Play against bots with different styles or invite friends. After a hand, step through each street, bookmark a decision and add a private note.

**Try a hand without a model key.** Start the app, switch to **EN** in the header, sign in and choose a nickname. Pick **Heads-up vs AI**, keep **Local rules bot** selected, then create a table and deal. **EN / 中文** remembers your preference on this device.

## Run locally

Use Node.js 22.13 or later, npm and Git. Run these commands in a macOS or Linux shell, or Git Bash on Windows.

```sh
git clone https://github.com/Jason-Maaaa/after-the-river.git
cd after-the-river
cp -n .openai/hosting.example.json .openai/hosting.json
npm ci
npm run db:local
npm run dev -- --hostname 127.0.0.1 --port 5173
```

Open the [local practice room](http://127.0.0.1:5173/poker/). When prompted, confirm that the migration target is local. You can run `npm run db:local` again to apply pending migrations. For later sessions, just run the last command.

Local sign-in uses one fictional player. No real account or password is required. All local tabs share that identity. To play with separate accounts, set up the authentication and storage services described below.

## At the table

| Mode or feature | How it works |
| --- | --- |
| Practice | Start with 2,000 chips and 5/10 blinds by default. Both are configurable. Between hands, add one starting stack at a time. Each seat has its own rebuy count. |
| Tournament | Select a starting level. Blinds rise every five minutes. A player with no chips left is eliminated. No rebuys. |
| Your turn | Each decision has a 30-second clock. Spend 10 chips for another 30 seconds. Fees are tracked separately. Preset check/fold or sit out while keeping your seat. |
| Review and stats | Replay actions, inspect pots and results, or export visible history. Track VPIP, PFR and BB/100 in your profile and optionally request an AI analysis. |
| Public chat | The lobby and tables share a channel. Expand or minimize it, read the last 100 messages or withdraw your own messages. |

Solo training has a special fold rule. When the human folds, the hand ends immediately. The remaining bots split or win the pot based on their current hand strength. Play continues normally at tables with other humans. All chips are virtual.

## Optional model service

For model opponents or style reports, create `.dev.vars` at the repository root. Supply these two values locally and restart the development server.

```dotenv
MODEL_API_URL=
DEEPSEEK_API_KEY=
```

- Set `MODEL_API_URL` to the full HTTPS chat completions endpoint of a trusted service. The client uses bearer authentication, non-streaming JSON and DeepSeek-compatible parameters. See [poker-models.js](lib/poker-models.js) for accepted model IDs.
- Use your own `DEEPSEEK_API_KEY`. Keep it out of the browser, commits, screenshots and issues. Model calls may cost money. A transient failure can trigger up to three additional attempts.
- A bot receives information available to its seat. Reports send anonymous aggregate statistics only when you request generation. English and Chinese reports are saved separately. Switching languages does not trigger generation. Chat and private notes stay out of model requests.

## Code and data

| Path | Contents |
| --- | --- |
| [public/poker](public/poker) | Table, chat, replay and language controls. The [English dictionary](public/poker/english.js) translates interface labels. Nicknames, messages and notes keep their original text. |
| [app/api](app/api) · [lib](lib) | Player, table, chat and report APIs, game rules, statistics and model calls. |
| [db/schema.ts](db/schema.ts) · [drizzle](drizzle) | Schema and migrations, including the `poker_public_chat` table. |
| [examples/chat.json](examples/chat.json) | Fictional chat response including a withdrawn message. The app never imports it into the database. |
| [tests](tests) | Game rules, privacy, localization, model mocks and database checks. |

Accounts, hands, messages, reports and notes live in each deployment’s own database. Local D1 data lives under `.wrangler/state`. The repository ships example bindings and excludes production endpoints, credentials and database backups.

**Deployment requirements.** The UI requires server routes and D1. For a hosted instance, provision your own database, server secrets and trusted identity gateway. Strip incoming `oai-authenticated-user-*` headers, authenticate the user, then inject verified identity headers. Block direct access that bypasses the gateway. See the [identity adapter](app/chatgpt-auth.ts) to integrate your own sign-in system. Keep the development sign-in service on loopback. The optional chat assistant seat requires MCP support from the host.

## Checks and maintenance

```sh
npm test
python3 tests/test-public-chat.py
python3 tests/test-retention.py
npx tsc --noEmit --incremental false
npm run build
```

The database checks use Python 3 and SQLite. Model tests use simulated responses. Update both languages with UI changes and keep the [Chinese](README.md) and [English](README.en.md) guides in sync when features or setup steps change. Review staged files before publishing and exclude local settings, logs, exports and real player information.
