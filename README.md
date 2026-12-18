# agent-router(Paseo 插件)

用 Cloudflare 的决策模型 Clef(默认 `clef-flash`)为编排任务挑选子智能体。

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
| Account ID | - | Cloudflare 账户 ID,必填 |
| API token | - | Cloudflare API token,需要 Workers AI Read 权限 |
| Decision model | `clef-flash` | 或 `clef`(上下文更长,贵约 6 倍) |
| Auto-route when router/task metadata is present | 开 | 关闭后只保留 `recommend_agent` 工具,创建智能体时不改写 provider |
| Minimum confidence (0–1) | `0.5` | 低于此置信度不改写 |
| Timeout (ms) | `4000` | 模型调用硬上限,超时即回退。Paseo 自己的钩子上限是 30 秒 |
| Max task characters | `6000` | 发给模型的任务描述截断长度 |
| Candidates (JSON) | `[]` | 候选智能体列表,至少配一个才会路由 |

### 候选智能体

```json
[
  { "id": "claude", "provider": "claude", "description": "架构设计、疑难调试、代码审查" },
  { "id": "codex",  "provider": "codex",  "description": "按明确需求写功能、补测试、批量机械修改" }
]
```

- `provider` 是 Paseo 的 provider id(可在 Settings → Providers 或 `paseo provider ls` 里看)
- `model` 可选;不写就用该 provider 的默认模型
- `description` 是模型了解各智能体的唯一依据,写得越具体越准
- 写进候选的 provider 应该是你实际已启用的;默认是空列表,不会推荐你没有的 provider

### 环境变量(可选,设置页留空时生效)

| 变量 | 默认 | 说明 |
|---|---|---|
| `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_AUTH_TOKEN` | - | 也可用 `AGENT_ROUTER_CF_*` |
| `AGENT_ROUTER_MODEL` | `clef-flash` | 或 `clef` |
| `AGENT_ROUTER_TIMEOUT_MS` | `4000` | 模型调用硬上限 |
| `AGENT_ROUTER_MIN_CONFIDENCE` | `0.5` | 低于此置信度不改写 |
| `AGENT_ROUTER_CONFIG` | 内置三个示例 | 候选智能体 JSON 文件路径 |

## 保证

`routeTask` 不会抛错、不会超过超时:没配凭据、断网、HTTP 错误、返回格式不对、模型选 `other`、
置信度低,一律回退成"不改动",只是创建智能体最多多等 `AGENT_ROUTER_TIMEOUT_MS`。

## 测试

```bash
npm install && npm run typecheck && npm test
```
