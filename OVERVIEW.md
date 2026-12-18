Agent Router helps an orchestrating agent decide which coding agent provider or model should handle a subtask. It uses Cloudflare's Workers AI decision model Clef to rank the candidate agents you configure and returns a recommendation with a confidence score. It can also apply that recommendation automatically when an agent is created.

## How it works

The plugin asks a small decision model about the task text and the candidate list, then reads the chosen candidate and its confidence. The model only sees the task description (truncated to your configured length) and each candidate's id and description. It does not receive your conversation history, files, or tool results unless that text is part of the task description you pass in. If credentials are missing, the network fails, the answer is malformed, the choice is "other", or confidence is below your threshold, the plugin leaves the caller's original provider selection unchanged. Every decision stays within the configured timeout; nothing is changed on failure.

## Setup

Open Settings, then Plugins, then the settings button on the Agent router row. Enter:

- Cloudflare account ID.
- Cloudflare API token with the Workers AI Read permission.
- Decision model: `clef-flash` (default, fast and low cost, 24K context) or `clef` (64K context, higher cost).
- Candidate agents as a JSON array. Each entry has `id`, `provider`, an optional `model`, and a `description` explaining what that agent is good at. At least one candidate is required for routing to do anything.

The `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_AUTH_TOKEN` environment variables (or `AGENT_ROUTER_CF_ACCOUNT_ID` and `AGENT_ROUTER_CF_TOKEN`) are used when the credential fields are blank. Model, confidence, timeout, task length, and candidates can also be set through `AGENT_ROUTER_MODEL`, `AGENT_ROUTER_MIN_CONFIDENCE`, `AGENT_ROUTER_TIMEOUT_MS`, `AGENT_ROUTER_MAX_TASK_CHARS`, and `AGENT_ROUTER_CONFIG`.

Supported on desktop, web, iOS, and Android clients with a Paseo daemon running 0.14.0-beta.1 or later. The plugin runs on the daemon host and needs outbound HTTPS access to `api.cloudflare.com`.

## Settings

- Account ID and API token: Cloudflare credentials. They are stored in the host's plugin settings JSON.
- Decision model: `clef-flash` or `clef`.
- Auto-route when `router/task` metadata is present: when enabled, an agent created through the SDK, CLI, or MCP with a `router/task` metadata string has its provider and model replaced by the confident recommendation. Set `router/auto` to `false` in metadata to skip one request.
- Minimum confidence: recommendations below this value are ignored.
- Timeout: hard limit in milliseconds for the model call, default 4000.
- Max task characters: task text is truncated to this length before being sent, default 6000.
- Candidates: JSON array of `id`, `provider`, optional `model`, and `description` for the agents you actually have enabled in Paseo.

## Capabilities and data

- Adds the `recommend_agent` tool to non-background agents, which returns the recommended provider and confidence.
- Optionally rewrites the provider and model when an agent is created with `router/task` metadata, and records the decision in `router/decision` metadata.
- Sends the task text and candidate descriptions to Cloudflare Workers AI at `api.cloudflare.com` with your API token. This is the only network request the plugin makes.
- Reads and writes no files other than through Paseo's plugin settings storage. It does not launch subprocesses or modify repositories.
- Routing is best-effort: it never blocks agent creation for longer than the configured timeout and never throws to the host.

## Limitations

- Requires a Cloudflare account and Workers AI access; usage may be subject to Cloudflare pricing and rate limits.
- Only recommends from the candidates you configure. It does not detect which Paseo providers are installed or enabled.
- The task description and candidate descriptions are the only input to the model, so recommendation quality depends on how specific those descriptions are.
- If no candidates are configured, the plugin does nothing.
