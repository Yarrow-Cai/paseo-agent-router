# agent-router(Paseo 插件)

用决策模型为编排任务挑选子智能体。支持两种模型厂商：Cloudflare Workers AI (Clef，默认) 和 TypeSafe jev (System One)。

## 两种用法

1. **工具 `recommend_agent`**:装上后,每个非后台智能体都多一个工具。编排者在委派子任务前
   调一下,得到 "推荐哪个 provider + 置信度";置信度不够时会明说"没有把握",由编排者自己定。
2. **自动改写 provider(可选)**:通过 SDK/CLI 创建智能体时,在 `metadata` 里放
   `router/task`(任务描述),插件会在创建前判断并替换 `provider`/`model`。
   不放就完全不介入;设 `router/auto: false` 可单次关闭。判断结果写回 `metadata["router/decision"]`。

```ts
await client.agents.create({
  config: { provider: "claude/claude-sonnet-5-5" },   // 模型没把握/超时时保持这个
  cwd: "/path/to/repo",
  metadata: { "router/task": "为日期解析模块补单元测试" },
});
```

## 安装

```bash
paseo plugin install /absolute/path/to/paseo-agent-router
# 插件默认全局关闭:在 Settings → Plugins 打开 "Enable plugins",
# 或在 config.json 设 "pluginsEnabled": true 后执行 paseo reload
paseo plugin reload agent-router
```

## 配置

在 **Settings → Plugins → Agent router** 的设置页(齿轮)里填写并保存:

| 设置 | 默认 | 说明 |
|---|---|---|
| Judge model vendor | `cloudflare` | `cloudflare` (Workers AI Clef) 或 `typesafe` (jev / System One) |
| Cloudflare Account ID / API token | - | 选 Cloudflare 时使用；token 需要 Workers AI Read 权限 |
| Decision model | `clef-flash` | Cloudflare 用，或 `clef`(上下文更长,贵约 6 倍) |
| TypeSafe API key / Jev model | - / `jev-latest` | 选 TypeSafe 时使用；发送到 `api.typesafe.ai/v1/systemone` |
| Auto-route when router/task metadata is present | 开 | 关闭后只保留 `recommend_agent` 工具,创建智能体时不改写 provider |
| Minimum confidence (0–1) | `0.5` | 低于此置信度不改写 |
| Timeout (ms) | `4000` | 模型调用硬上限,超时即回退。Paseo 自己的钩子上限是 30 秒 |
| Max task characters | `6000` | 发给模型的任务描述截断长度 |
| 候选模型（从 Paseo 导入） | - | 设置页列出 Paseo 的 agent profiles，勾选最多 8 个作为候选 |

### 候选模型与界面

设置页直接列出 Paseo 的 agent profiles（来自 Paseo 配置接口 `config.get()`，读不到时回退读 `~/.paseo/config.json`）：名称、provider/model、notes，勾选即导入，不再手写 JSON 或 profile id。每个档案变成一条候选，`provider`/`model` 取档案值，`description` 为 `名称: notes`，因此同一 provider 下的不同模型也能区分路由。界面中英双语，跟随 Paseo 语言。

### 决策模型厂商接口

两家厂商使用同一套 jev 风格的类型化决策契约：请求发送 `state` + `questions`（`choice` / `score` / `noul`），返回带概率和置信度的答案。新增厂商只需在 `server/providers.ts` 增加一个分支。

### 语言

设置界面通过 Paseo 插件翻译接口提供 `en` / `zh` / `zh-TW` 文案，跟随应用语言自动切换。

### 环境变量(可选,设置页留空时生效)

| 变量 | 默认 | 说明 |
|---|---|---|
| `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_AUTH_TOKEN` | - | 也可用 `AGENT_ROUTER_CF_*` |
| `AGENT_ROUTER_MODEL` | `clef-flash` | 或 `clef` |
| `AGENT_ROUTER_TIMEOUT_MS` | `4000` | 模型调用硬上限 |
| `AGENT_ROUTER_MIN_CONFIDENCE` | `0.5` | 低于此置信度不改写 |
| `AGENT_ROUTER_PROVIDER` | `cloudflare` | 或 `typesafe` |
| `TYPESAFE_API_KEY` / `AGENT_ROUTER_TYPESAFE_API_KEY` | - | TypeSafe jev API key |
| `AGENT_ROUTER_TYPESAFE_MODEL` | `jev-latest` | Jev 模型名 |
| `AGENT_ROUTER_CONFIG` | 内置三个示例 | 候选智能体 JSON 文件路径（仅后备） |

## 保证

`routeTask` 不会抛错、不会超过超时:没配凭据、断网、HTTP 错误、返回格式不对、模型选 `other`、
置信度低,一律回退成"不改动",由调用方模型自己选,不附带默认候选;只是创建智能体最多多等 `AGENT_ROUTER_TIMEOUT_MS`。已保存设置但未勾选任何 profile 时同样返回空候选并回退。

## 测试

```bash
npm install && npm run typecheck && npm test
```
