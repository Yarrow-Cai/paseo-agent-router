Agent Router 帮助编排型智能体决定一个子任务该交给哪个编码智能体 provider 或模型。它通过 Cloudflare Workers AI 的 Clef 决策模型，在你配置的候选智能体里挑选，并返回推荐结果和置信度。当创建智能体时带了任务描述，它也可以自动应用这个推荐。

## 工作方式

插件把任务描述和候选列表发给一个小型决策模型，读回它选择的候选和置信度。模型只会看到任务描述（按配置的长度截断）以及每个候选的 id 和 description，不会拿到对话历史、文件或工具结果，除非这些内容本身写在你传入的任务描述里。如果没配凭据、网络失败、返回格式不对、模型选了 other，或者置信度低于阈值，插件不会改动调用方原来的 provider 选择。每次判断都不会超过配置的超时时间，失败时什么也不会改。

## 设置

打开 Settings → Plugins，在 Agent router 这一行点设置按钮，填写：

- Cloudflare Account ID。
- Cloudflare API token，需要 Workers AI Read 权限。
- 决策模型：`clef-flash`（默认，快且便宜，24K 上下文）或 `clef`（64K 上下文，费用更高）。
- 候选智能体 JSON 数组。每项包含 `id`、`provider`、可选的 `model` 和描述该智能体擅长什么的 `description`。至少要有一个候选，路由才会生效。

凭据输入框留空时会回退到 `CLOUDFLARE_ACCOUNT_ID` 和 `CLOUDFLARE_AUTH_TOKEN` 环境变量（也支持 `AGENT_ROUTER_CF_ACCOUNT_ID` 和 `AGENT_ROUTER_CF_TOKEN`）。模型、置信度、超时、任务长度和候选列表也可以通过 `AGENT_ROUTER_MODEL`、`AGENT_ROUTER_MIN_CONFIDENCE`、`AGENT_ROUTER_TIMEOUT_MS`、`AGENT_ROUTER_MAX_TASK_CHARS` 和 `AGENT_ROUTER_CONFIG` 设置。

支持桌面端、网页端、iOS 和 Android 客户端，daemon 版本需为 0.14.0-beta.1 或更高。插件运行在 daemon 主机上，需要能通过 HTTPS 访问 `api.cloudflare.com`。

## 设置项说明

- Account ID 和 API token：Cloudflare 凭据，保存在主机的插件设置 JSON 中。
- 决策模型：`clef-flash` 或 `clef`。
- Auto-route when `router/task` metadata is present：开启后，通过 SDK、CLI 或 MCP 创建智能体且 metadata 里带 `router/task` 字符串时，会用置信度足够的推荐结果替换 provider 和模型。在 metadata 里设 `router/auto` 为 `false` 可跳过单次请求。
- Minimum confidence：低于此值的推荐会被忽略。
- Timeout：模型调用硬上限（毫秒），默认 4000。
- Max task characters：发送前任务文本的最大长度，默认 6000。
- Candidates：JSON 数组，包含 `id`、`provider`、可选的 `model` 和 `description`，对应你在 Paseo 里实际启用的智能体。

## 能力与数据

- 为非后台智能体增加 `recommend_agent` 工具，返回推荐的 provider 和置信度。
- 可选地在创建带 `router/task` metadata 的智能体时改写 provider 和模型，并把判断记录到 `router/decision` metadata。
- 将任务文本和候选描述连同你的 API token 发送到 `api.cloudflare.com` 的 Cloudflare Workers AI。这是插件唯一的网络请求。
- 除 Paseo 的插件设置存储外，不读取或写入任何文件，不启动子进程，也不修改仓库。
- 路由是尽力而为：不会让创建智能体等待超过配置的超时时间，也不会向宿主抛出异常。

## 限制

- 需要 Cloudflare 账号和 Workers AI 访问权限，用量可能受 Cloudflare 定价和速率限制约束。
- 只会从你配置的候选中推荐，不会自动检测 Paseo 里安装了或启用了哪些 provider。
- 模型唯一的输入是任务描述和候选描述，所以推荐质量取决于描述写得是否具体。
- 没有配置任何候选时，插件不会做任何事。
