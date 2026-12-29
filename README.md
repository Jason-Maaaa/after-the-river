<p align="center">
  <img src="docs/images/cover.jpg" width="100%" alt="河牌之后 · After the River">
</p>

<p align="center">
  <strong>和朋友或 AI 打一手德州，再回到让你犹豫的那一刻。</strong><br>
  2–6 人无限注德州扑克 · 虚拟筹码 · 逐街复盘 · 本地练习无需密钥
</p>

<p align="center">
  <b>简体中文</b> · <a href="README.en.md">English</a>
  &nbsp; │ &nbsp;
  <a href="#快速开始">快速开始</a> ·
  <a href="#牌桌玩法">牌桌玩法</a> ·
  <a href="#模型配置">模型配置</a> ·
  <a href="#自行部署">自行部署</a>
</p>

## 河牌圈，这 70 码你跟吗？

你在按钮位拿到 **A♠ Q♠**，翻牌击中顶对。转牌双方过牌。河牌发出 **2♥**，对手往 140 码的底池里下注 70。

<p align="center">
  <img src="docs/images/table-zh.jpg" width="680" alt="虚构练习局。你的底牌是黑桃 A 和黑桃 Q，公共牌为 Q♦ 8♠ 3♣ 5♠ 2♥。对手下注后底池共 210 码。">
</p>

<details>
<summary><strong>翻开对手的底牌，看看跟注后发生了什么</strong></summary>

对手亮出 **K♠ J♠**。河牌没能让他的黑桃听牌变成同花。你用一对 Q 赢下 **280 码**的底池，扣除自己投入的 140 码，**净赢 140 码**。

| 阶段 | 行动 | 底池 |
| :--- | :--- | ---: |
| 翻前 | 盲注 5/10。你加注到 30，对手跟注。 | 60 |
| 翻牌 · Q♦ 8♠ 3♣ | 对手过牌，你下注 40，对手跟注。 | 140 |
| 转牌 · 5♠ | 双方过牌。 | 140 |
| 河牌 · 2♥ | 对手下注 70，你跟注 70。 | 280 |

**值得记下的问题**　如果把对手的底牌重新盖上，哪些牌会用同样的方式打到河牌？你手里的 A♠ 和 Q♠ 又排除了哪些可能？

这是一手为演示构造的牌例。实际练习中，打开 **牌局复盘**，点选任一街查看当时的公共牌和行动。写下你的判断，点击 **收藏这手牌**，以后可以在 **我的战绩 → 我的收藏** 里重看。

</details>

## 快速开始

准备好 **Git、Node.js 22.13+ 和 npm**。在 macOS、Linux 终端或 Windows Git Bash 中运行以下命令。首次迁移时确认目标为本地数据库。

```sh
git clone https://github.com/Jason-Maaaa/after-the-river.git
cd after-the-river
cp -n .openai/hosting.example.json .openai/hosting.json
npm ci
npm run db:local
npm run dev -- --hostname 127.0.0.1 --port 5173
```

打开 [本机练习室](http://127.0.0.1:5173/poker/)，点击登录并取个昵称。

1. 选择 **单挑 AI**，模型保留 **本地规则 AI**。
2. 点击 **创建云端牌桌 → 发牌，开始练习**。本地运行时，牌桌数据保存在你的电脑上。
3. 打完一手，打开 **牌局复盘**。右上角的 **EN / 中文** 可以随时切换，浏览器会记住偏好。

> [!NOTE]
> 本地登录使用一个虚构账号，所有标签页共用该身份。要让朋友用各自的账号入座，请先看<a href="#自行部署">自行部署</a>。下次启动只需执行最后一行命令。有新迁移时，先运行 `npm run db:local`。

## 牌桌玩法

| 普通练习 | 锦标赛 |
| :--- | :--- |
| 默认每人 2,000 码，盲注 5/10。初始码量和盲注都能调整。 | 自选起始级别，每 5 分钟升盲。 |
| 两手之间可随时补一份初始码量，按座位计次。 | 不允许补码，筹码耗尽即淘汰，最后一人获胜。 |

- **换个对手**　为每个 AI 座位指定[牌风](lib/poker-styles.js)。同一桌可以同时安排紧凶、松凶和偏好大注施压的对手。
- **和朋友同桌**　开桌时真人席人数包含房主。朋友可直接进入房间自动入座，或输入房间码后点「选座入房」。每个人在首次拿牌前都可点「坐这里」改选空闲真人席，拿过牌后座位固定。普通桌中途加入从下一手开始。满座或锦标赛开赛后可旁观，起身或离线会保留原座。
- **选择玩法**　普通练习可选经典鱿鱼或蘑菇池。全下后仍在争池的真人可以投票翻一次或两次，过半数选择两次才翻两次。
- **控制节奏**　每次行动 30 秒，限用一张加时卡，另加 30 秒并单独扣 10 码。可预选自动过牌或弃牌，也可以起身暂离。房主可开启离线后转用免费规则 AI。
- **和朋友交流**　大厅与牌桌共用一个公共频道，保留最近 100 条消息。可以放大、收起聊天框，或撤回自己的消息。
- **回看打法**　按输赢、摊牌或收藏筛选手牌，导出可见记录。在个人页查看主动入池率（VPIP）、翻前加注率（PFR）和每百手净赢大盲数（BB/100）。

**单人训练的特殊规则**　普通练习中只有一名真人对战 AI 时，真人弃牌后立即退还未跟注的超额筹码，按当前牌力和各池资格结算。锦标赛继续正常发牌。只剩 AI 争池时使用免费规则，所有真人出局且只剩 AI 时，房主可选择快速完赛。

**AI 牌手档案**　每个部署实例有八位长期牌手，分别训练单挑、多人、鱿鱼、蘑菇和锦标赛五套策略。自我对弈使用本地模拟。单人桌的跨桌记忆按账号隔离，可暂停、清除或锁定陪练版本。详见 [Agent 设计与验收手册](docs/table-agent.md)。

## 模型配置

本地规则 AI 可以直接使用。想换成模型对手，或在个人页生成牌风报告，在项目根目录创建 `.dev.vars`，填入你自己的配置并重启开发服务器。

```dotenv
MODEL_API_URL=
DEEPSEEK_API_KEY=
```

`MODEL_API_URL` 填写可信服务的完整 HTTPS 聊天补全地址。接口需支持 Bearer 鉴权、非流式 JSON 和 DeepSeek 兼容参数。支持的模型见 [poker-models.js](lib/poker-models.js)。

> [!IMPORTANT]
> 密钥只保存在服务端。请勿写进前端、提交记录、截图或 Issue。模型调用可能计费，临时错误最多额外重试 3 次。

<details>
<summary><strong>哪些信息会发给模型？</strong></summary>

AI 对手只能获得该座位可见的牌局信息。点击生成牌风报告时，模型会收到已结算手牌的匿名汇总统计，用于分析翻前选择、翻后行动和面对下注时的习惯，并给出下次练习建议。

中英文报告分开保存。切换语言不会触发生成。聊天内容和私人笔记不发送给模型。

</details>

## 自行部署

前端依赖服务端接口和 D1 数据库。每个实例独立保存账号、牌局、聊天、笔记和报告。本地 D1 位于 `.wrangler/state`。仓库提供示例配置、数据库结构和[虚构聊天样本](examples/chat.json)。

<details>
<summary><strong>多人联机前的配置清单</strong></summary>

- 为实例准备独立的 D1 数据库，按顺序应用 [SQL 迁移](drizzle)，在服务端单独配置可选的模型密钥。
- 参考[身份适配代码](app/chatgpt-auth.ts)接入登录系统。本地模拟登录只用于回环地址。
- 在可信网关移除客户端传入的 `oai-authenticated-user-*` 请求头，验证身份后再写入可信身份。限制后端入口，确保客户端无法绕过网关。
- 如要使用聊天助手席位，宿主还需提供 MCP 集成。

</details>

<details>
<summary><strong>代码导览与测试</strong></summary>

| 从这里开始 | 可以找到 |
| :--- | :--- |
| [public/poker](public/poker) · [英文词典](public/poker/english.js) | 牌桌界面、聊天、逐街复盘与中英文切换 |
| [app/api](app/api) · [lib](lib) | 账号、牌桌、规则引擎、统计和模型调用 |
| [db/schema.ts](db/schema.ts) · [drizzle](drizzle) | 表结构、公共聊天表 `poker_public_chat` 与迁移 |
| [tests](tests) | 牌局规则、隐私、语言切换和数据库测试 |

```sh
npm test
python3 tests/test-public-chat.py
python3 tests/test-retention.py
npx tsc --noEmit --incremental false
npm run build
node --import ./scripts/sites-env.mjs tests/verify-agent-worker.mjs
```

数据库测试依赖 Python 3 和 SQLite，模型测试使用模拟响应。变更功能时同步更新界面翻译与[英文说明](README.en.md)。提交前检查暂存区，排除本地配置、日志、数据导出和真实玩家信息。

</details>
