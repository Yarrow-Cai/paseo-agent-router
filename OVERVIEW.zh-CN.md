Agent Router 帮助编排型智能体决定一个子任务该交给哪个编码智能体 provider 或模型。它通过类型化决策模型——Cloudflare Workers AI（Clef）或 jev / TypeSafe System One 接口——在候选智能体里挑选，并返回推荐结果和置信度。当创建智能体时带了任务描述，它也可以自动应用这个推荐。

## 工作方式

插件把任务描述和候选列表发给一个小型决策模型，读回它选择的候选和置信度。模型只会看到任务描述（按配置的长度截断）以及每个候选的 id 和 description，不会拿到对话历史、文件或工具结果，除非这些内容本身写在你传入的任务描述里。如果没配凭据、网络失败、返回格式不对、模型选了 other，或者置信度低于阈值，插件不会改动调用方原来的 provider 选择。每次判断都不会超过配置的超时时间，失败时什么也不会改。

## 设置

打开 Settings → Plugins，在 Agent router 这一行点设置按钮，填写：

- Cloudflare Account ID。
- Cloudflare API token，需要 Workers AI Read 权限。
- 决策模型：`clef-flash`（默认，快且便宜，24K 上下文）或 `clef`（64K 上下文，费用更高）。
- TypeSafe API key 与 jev 模型（默认 `jev-latest`）。
- 候选智能体：设置页直接列出 Paseo 的 agent profiles（名称、provider、model、notes），勾选最多 8 个即导入；每个档案按 provider + model + 名称 + notes 变成候选。

凭据输入框留空时会回退到 `CLOUDFLARE_ACCOUNT_ID` 和 `CLOUDFLARE_AUTH_TOKEN`（也支持 `AGENT_ROUTER_CF_*`）；TypeSafe 用 `TYPESAFE_API_KEY` 或 `AGENT_ROUTER_TYPESAFE_API_KEY`。厂商、模型、置信度、超时、任务长度可通过 `AGENT_ROUTER_PROVIDER`、`AGENT_ROUTER_MODEL`、`AGENT_ROUTER_TYPESAFE_MODEL`、`AGENT_ROUTER_MIN_CONFIDENCE`、`AGENT_ROUTER_TIMEOUT_MS`、`AGENT_ROUTER_MAX_TASK_CHARS` 和 `AGENT_ROUTER_CONFIG` 设置。

支持桌面端、网页端、iOS 和 Android 客户端，daemon 版本需为 0.14.0-beta.1 或更高。插件运行在 daemon 主机上，需要能通过 HTTPS 访问 `api.cloudflare.com`。

## 设置项说明

- Account ID 和 API token：Cloudflare 凭据，保存在主机的插件设置 JSON 中。
- 决策模型：`clef-flash` 或 `clef`。
- Auto-route when `router/task` metadata is present：开启后，通过 SDK、CLI 或 MCP 创建智能体且 metadata 里带 `router/task` 字符串时，会用置信度足够的推荐结果替换 provider 和模型。在 metadata 里设 `router/auto` 为 `false` 可跳过单次请求。
- Minimum confidence：低于此值的推荐会被忽略。
- Timeout：模型调用硬上限（毫秒），默认 4000。
- Max task characters：发送前任务文本的最大长度，默认 6000。
- Judge model vendor：Cloudflare Workers AI（Clef）或 TypeSafe jev（System One），统一使用类型化决策契约（choice / score / noul + 概率 + 置信度）。
- 候选智能体：在设置页从 Paseo 的 agent profiles 勾选导入（最多 8 个），通过 Paseo 配置 RPC 读取。

## 能力与数据

- 为非后台智能体增加 `recommend_agent` 工具，返回推荐的 provider 和置信度。
- 可选地在创建带 `router/task` metadata 的智能体时改写 provider 和模型，并把判断记录到 `router/decision` metadata。
- 将任务文本和候选描述连同 API key 发送到所选厂商：`api.cloudflare.com`（Workers AI）或 `api.typesafe.ai`（jev）。这是插件唯一的网络请求。
- 通过 Paseo 配置 RPC 读取 agent profiles（回退读 `~/.paseo/config.json`），并使用 Paseo 的插件设置存储；不写其他文件，不启动子进程，也不修改仓库。
- 路由是尽力而为：不会让创建智能体等待超过配置的超时时间，也不会向宿主抛出异常。

## 限制

- 需要 Cloudflare 账号和 Workers AI 访问权限，用量可能受 Cloudflare 定价和速率限制约束。
- 只会从候选中推荐（默认来自 Paseo 的 agentProfiles）。
- 模型唯一的输入是任务描述和候选描述，所以推荐质量取决于描述写得是否具体。
- 没有配置任何候选时，插件不会做任何事。
