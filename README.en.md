<p align="center">
  <img src="docs/images/cover.jpg" width="100%" alt="After the River · 河牌之后">
</p>

<p align="center">
  <strong>Play a hand with friends or bots. Revisit the decision that gave you pause.</strong><br>
  No-limit Hold’em for 2–6 players · Virtual chips · Street-by-street replay · No key needed for local play
</p>

<p align="center">
  <a href="README.md">简体中文</a> · <b>English</b>
  &nbsp; │ &nbsp;
  <a href="#quick-start">Quick start</a> ·
  <a href="#at-the-table">At the table</a> ·
  <a href="#model-setup">Model setup</a> ·
  <a href="#self-hosting">Self-hosting</a>
</p>

## Would you call 70 on the river?

You flop top pair with **A♠ Q♠** on the button. Both players check the turn. The river is the **2♥**. Your opponent bets 70 into 140.

<p align="center">
  <img src="docs/images/table-en.jpg" width="680" alt="Illustrative hand. You hold A♠ Q♠ on Q♦ 8♠ 3♣ 5♠ 2♥. The pot is 210 after your opponent’s bet.">
</p>

<details>
<summary><strong>Reveal the other hand and see what happens if you call</strong></summary>

Your opponent turns over **K♠ J♠**. The spade draw missed. Your pair of queens wins the **280-chip pot**. You put in 140, for a **net gain of 140**.

| Street | Action | Pot |
| :--- | :--- | ---: |
| Preflop | Blinds are 5/10. You raise to 30. The big blind calls. | 60 |
| Flop · Q♦ 8♠ 3♣ | Your opponent checks, you bet 40, and they call. | 140 |
| Turn · 5♠ | Both players check. | 140 |
| River · 2♥ | Your opponent bets 70. You call. | 280 |

**A question for your notes** — If you covered those cards again, which hands could have taken the same line? Which ones can you rule out because you hold the A♠ and Q♠?

This hand was staged for the walkthrough. In a real session, open **Hand history** and select a street to see the board and actions at that point. Write down your read and choose **Bookmark hand**. Return to it under **My stats → Bookmarks**.

</details>

## Quick start

Install **Git, Node.js 22.13+ and npm**. Run the following in a macOS or Linux terminal, or Git Bash on Windows. When prompted, confirm the migration target is local.

```sh
git clone https://github.com/Jason-Maaaa/after-the-river.git
cd after-the-river
cp -n .openai/hosting.example.json .openai/hosting.json
npm ci
npm run db:local
npm run dev -- --hostname 127.0.0.1 --port 5173
```

Open the [local practice room](http://127.0.0.1:5173/poker/), select **EN** in the header, sign in and choose a nickname.

1. Choose **Heads-up vs AI** and leave **Local rules bot** selected.
2. Select **Create table → Deal first hand**. Your local session stays on your computer.
3. Open **Hand history** after the hand. Switch between **EN / 中文** at any time. Your browser remembers the setting.

> [!NOTE]
> Local sign-in uses one fictional account shared by all tabs. See <a href="#self-hosting">Self-hosting</a> to play with separate accounts. On later runs, use just the last command. Run `npm run db:local` first if migrations have changed.

## At the table

| Practice | Tournament |
| :--- | :--- |
| Start with 10,000 chips and 5/10 blinds by default. Adjust either setting. | Choose the starting level. Blinds rise every five minutes. |
| Add one starting stack between hands. Rebuys are counted per seat. | No rebuys. Lose your stack and you’re out. Last player wins. |

- **Net points and rankings.** The lobby shows your all-time points, hands and rank for each of the five formats. Each chip won or lost counts as one point. Initial stacks, rebuys and time fees are excluded. Signed-in players can see nicknames, net points and hand counts on the combined, human and AI leaderboards. Old rooms are indexed on demand after migration 0010. Background self-play is excluded.
- **Mix playing styles.** Give each bot its own [style](lib/poker-styles.js). Try a tight-aggressive player, a loose-aggressive player and an opponent who puts pressure on you with big bets at the same table.
- **Play with friends.** Include the host in the human seat count. Enter for automatic seating or use **Pick seat** after typing the room code. Everyone can use **Sit here** to move to an open human seat until they receive their first cards. Mid-game arrivals join on the next deal. Full tables and tournaments already underway allow spectators. Players who sit out or disconnect keep their seats.
- **Choose a format.** Practice tables support Squid and Mushroom side games. After an all-in, a second board requires a majority of the humans still contesting the pot.
- **Set your pace.** Each turn lasts 30 seconds. Use one time card per turn to add 30 seconds for 10 chips, tracked separately. You can preset check/fold or sit out. The host can opt into free local bots if they disconnect.
- **Chat across tables.** The lobby and tables share one public channel with the latest 100 messages. Expand it, minimize it or withdraw your own messages.
- **Review patterns.** Filter hands by wins, losses, showdowns or bookmarks. Export visible history. Track how often you enter a pot voluntarily (VPIP), raise preflop (PFR) and how many big blinds you win per 100 hands (BB/100).

**Solo training rule.** In solo practice, folding returns uncalled bets and settles each pot by current hand strength among eligible players. Tournaments play out normally. When only bots contest the pot, local rules finish the hand for free. If only bots remain in the event, the host can choose Fast finish.

**AI agents.** Each deployment has eight persistent players. Each trains separate policies for heads-up, multiway, Squid, Mushroom and tournaments. Self-play runs locally. Personal reads from solo tables stay separate by account. You can pause or clear memory and pin a practice version. See the [agent design and testing guide in Chinese](docs/table-agent.md).

## Model setup

The local rules bot works out of the box. For model opponents or a personal style report, create `.dev.vars` in the project root, supply your own settings and restart the development server.

```dotenv
MODEL_API_URL=
DEEPSEEK_API_KEY=
```

Set `MODEL_API_URL` to the full HTTPS chat completions endpoint of a trusted service. The client expects bearer authentication, non-streaming JSON and DeepSeek-compatible parameters. See [poker-models.js](lib/poker-models.js) for accepted model IDs.

> [!IMPORTANT]
> Keep keys on the server and out of frontend code, commits, screenshots and issues. Model calls can incur charges. A transient failure can trigger up to three additional attempts.

<details>
<summary><strong>What does the model see?</strong></summary>

A bot receives the game information visible to its seat. When you request a style report, the model receives anonymous aggregate statistics from settled hands. The report covers preflop choices, postflop actions, responses to bets and a drill for your next session.

English and Chinese reports are saved separately. Switching languages never triggers a new report. Chat messages and private notes stay out of model requests.

</details>

## Self-hosting

The UI requires server routes and a D1 database. Each instance stores its own accounts, hands, messages, notes and reports. Local D1 lives under `.wrangler/state`. The repository includes example settings, migrations and a [fictional chat response](examples/chat.json).

<details>
<summary><strong>Before inviting other players</strong></summary>

- Provision a dedicated D1 database and apply the [SQL migrations](drizzle) in order. Set any model secrets on the server.
- Integrate your sign-in system using the [identity adapter](app/chatgpt-auth.ts). Keep development sign-in on loopback.
- Strip incoming `oai-authenticated-user-*` headers at a trusted gateway. Authenticate each user, then inject verified identity headers. Block direct access to the backend that bypasses this gateway.
- The optional chat assistant seat requires MCP support from the host.

</details>

<details>
<summary><strong>Code map and tests</strong></summary>

| Start here | What you’ll find |
| :--- | :--- |
| [public/poker](public/poker) · [English dictionary](public/poker/english.js) | Table UI, chat, street-by-street replay and language controls |
| [app/api](app/api) · [lib](lib) | Accounts, tables, game engine, statistics and model calls |
| [db/schema.ts](db/schema.ts) · [drizzle](drizzle) | Schema, the `poker_public_chat` table and migrations |
| [tests](tests) | Game rules, privacy, language switching and database checks |

```sh
npm test
python3 tests/test-public-chat.py
python3 tests/test-retention.py
npx tsc --noEmit --incremental false
npm run build
node --import ./scripts/sites-env.mjs tests/verify-agent-worker.mjs
```

Database checks use Python 3 and SQLite. Model tests use simulated responses. Keep UI translations and the [Chinese guide](README.md) in sync with feature changes. Review staged files before publishing to exclude local settings, logs, exports and real player information.

</details>
