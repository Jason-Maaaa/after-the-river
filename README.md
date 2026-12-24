# 河牌之后 · After the River

**简体中文** · [English](README.en.md)

一个用虚拟筹码练习无限注德州扑克的网页应用。你可以和朋友开 2–6 人桌，也可以单人对战不同牌风的 AI。每手结束后，按翻前、翻牌、转牌、河牌回看自己的决定，收藏值得复盘的牌并记下想法。

**第一次试用**　无需模型密钥。启动后点击登录，设置昵称，选择「单挑 AI」，确认使用「本地规则 AI」，然后开桌发牌。右上角的 **EN / 中文** 会记住这台设备上的语言偏好。

## 在本机运行

准备 Node.js 22.13 或更高版本、npm 和 Git。以下命令适用于 macOS 或 Linux。Windows 可在 Git Bash 里执行。

```sh
git clone https://github.com/Jason-Maaaa/after-the-river.git
cd after-the-river
cp -n .openai/hosting.example.json .openai/hosting.json
npm ci
npm run db:local
npm run dev -- --hostname 127.0.0.1 --port 5173
```

打开 [本机练习室](http://127.0.0.1:5173/poker/)。第一次运行数据库迁移时，确认目标为本地数据库。重复执行 `npm run db:local` 只会应用未执行过的迁移。以后启动直接执行最后一行。

本机登录使用一个固定的虚构身份，无需输入真实账号或密码。多个标签页共用该身份。想和不同账号的朋友联机，需要先配置下文所述的登录和存储服务。

## 玩法

| 场景 | 功能 |
| --- | --- |
| 普通练习 | 默认每人 2,000 码，盲注 5/10。可自定带入和盲注，两手之间可补一份初始码量，每个座位单独计次。 |
| 锦标赛 | 每 5 分钟升盲，筹码耗尽即淘汰。可选起始级别，不允许补码。 |
| 轮到你 | 每次 30 秒。花 10 码再加 30 秒，费用单列。可预选过牌或弃牌，也可起身保留座位。 |
| 复盘与战绩 | 查看行动、底池、盈亏和位置统计，导出可见记录。个人页提供 VPIP、PFR、BB/100 和可选的 AI 牌风分析。 |
| 公共聊天 | 大厅和牌桌共享一个可收起、放大的频道。保留最近 100 条，可撤回本人消息。 |

单人训练有一条特殊规则。真人弃牌后立即结束该手，按当时牌力在未弃牌的 AI 间分配底池。多人对局按常规流程继续。项目仅使用虚拟筹码。

## 可选的模型服务

如需模型对手或牌风报告，在项目根目录新建 `.dev.vars`，仅在本机填写以下两个值，重启开发服务器。

```dotenv
MODEL_API_URL=
DEEPSEEK_API_KEY=
```

- `MODEL_API_URL` 填写受信任的完整 HTTPS 聊天补全接口地址。请求使用 Bearer 鉴权、非流式 JSON 和 DeepSeek 兼容参数。可选模型标识见 [poker-models.js](lib/poker-models.js)。
- `DEEPSEEK_API_KEY` 使用你自己的密钥。不要把它放进网页、提交记录、错误截图或 Issue。使用模型可能计费，临时错误最多自动重试 3 次。
- AI 对手收到当前 AI 座位可见的牌局信息。牌风报告只在点击生成时发送匿名汇总统计，中文与英文分开保存。切换语言不会请求新报告。聊天内容和私人笔记不发送给模型。

## 源码与数据

| 路径 | 用途 |
| --- | --- |
| [public/poker](public/poker) | 牌桌、聊天、复盘与中英文界面。静态文案使用 [英文词典](public/poker/english.js)，昵称、消息、笔记原样显示。 |
| [app/api](app/api) · [lib](lib) | 账号、牌桌、公共聊天和分析接口，游戏规则、统计与模型调用。 |
| [db/schema.ts](db/schema.ts) · [drizzle](drizzle) | 数据表结构与迁移。公共消息表为 `poker_public_chat`。 |
| [examples/chat.json](examples/chat.json) | 虚构的聊天接口响应，含撤回示例。不会自动写入数据库。 |
| [tests](tests) | 规则、隐私边界、语言切换、模型模拟和数据库测试。 |

真实账号、对局、聊天、报告和笔记留在各自实例的数据库。本地 D1 保存在 `.wrangler/state`。仓库只提供示例绑定，未包含生产地址、生产凭据或数据库备份。

**部署边界**　前端依赖服务端接口和 D1。正式部署时需要独立数据库、服务端密钥以及可信登录网关。网关必须移除外部传入的 `oai-authenticated-user-*` 请求头，完成身份验证后再注入可信身份，并阻止绕过网关直连后端。可按 [身份适配代码](app/chatgpt-auth.ts) 接入自己的登录系统。请将本机模拟登录限定在回环地址。聊天助手席位还需要宿主的 MCP 集成。

## 验证与维护

```sh
npm test
python3 tests/test-public-chat.py
python3 tests/test-retention.py
npx tsc --noEmit --incremental false
npm run build
```

数据库测试使用 Python 3 和 SQLite，模型测试使用模拟响应。修改界面时同步维护两种语言，变更功能或启动步骤时同步更新 [中文说明](README.md) 和 [英文说明](README.en.md)。提交前检查暂存区，排除本机配置、日志、数据导出和真实玩家信息。
