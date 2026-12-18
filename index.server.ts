import { z } from "zod";
import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { loadConfig } from "./server/config";
import { routeTask, type RouteResult } from "./server/router";
import { routerSettings } from "./shared/settings";

/** Metadata keys a caller may set when creating an agent through the SDK, CLI or MCP. */
export const TASK_KEY = "router/task";
export const OPT_OUT_KEY = "router/auto";
export const DECISION_KEY = "router/decision";

function describe(result: RouteResult): string {
  if (result.source === "model") {
    const probs = Object.entries(result.probabilities)
      .sort((a, b) => b[1] - a[1])
      .map(([id, p]) => `${id}=${p.toFixed(2)}`)
      .join(", ");
    return `Recommended agent: ${result.candidate.provider}${
      result.candidate.model ? `/${result.candidate.model}` : ""
    } (confidence ${result.confidence.toFixed(2)}; ${probs}; ${result.latencyMs}ms).`;
  }
  const fb = result.candidate ? ` Default: ${result.candidate.provider}.` : "";
  return `No confident recommendation (${result.reason}). Choose yourself.${fb}`;
}

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(routerSettings);

  const readConfig = async () => {
    try {
      const current = await settings.read();
      if (current.status === "ready") return loadConfig(process.env, current.values);
    } catch (error) {
      console.warn(`[agent-router] cannot read settings: ${String(error)}`);
    }
    return loadConfig(process.env);
  };

  const recommendAgent = defineAgentTool({
    name: "recommend_agent",
    description:
      "Before delegating a subtask, get a fast recommendation for which coding agent provider should " +
      "do it. Returns a provider id and confidence, or says no confident recommendation exists. " +
      "The result is advice: you decide.",
    input: z.object({
      task: z.string().min(1).describe("The subtask you are about to delegate, in a few sentences"),
    }),
    async execute({ task }, { signal }) {
      const result = await routeTask(task, await readConfig(), { signal });
      return {
        text: describe(result),
        structuredContent: JSON.parse(JSON.stringify(result)) as Record<string, unknown>,
      };
    },
  });

  // 1. Tool for orchestrator agents. Skipped for background helper agents.
  server.addHook("agent.open.before", async ({ request }) => {
    if (request.background) return;
    return { ...request, tools: [...request.tools, recommendAgent] };
  });

  // 2. Optional automatic routing: only when the caller put the task in metadata.
  //    This hook blocks agent creation for up to routeTask's timeout (default 4 s) and,
  //    by contract, can never throw, so a slow or failing model only costs that budget.
  server.addHook("agent.create.before", async ({ request }, ctx) => {
    const task = request.metadata?.[TASK_KEY];
    if (typeof task !== "string" || task.trim() === "") return;
    if (request.metadata?.[OPT_OUT_KEY] === false) return;

    const config = await readConfig();
    if (!config.autoRoute) return;

    const result = await routeTask(task, config, { signal: ctx?.signal });
    const decision = {
      source: result.source,
      provider: result.candidate?.provider ?? null,
      ...(result.source === "model"
        ? { confidence: result.confidence }
        : { reason: result.reason }),
      latencyMs: result.latencyMs,
    };
    console.log(`[agent-router] ${JSON.stringify(decision)}`);

    // Fallback keeps the caller's own choice: never override on a non-confident answer.
    if (result.source !== "model") {
      return { ...request, metadata: { ...request.metadata, [DECISION_KEY]: decision } };
    }
    const { candidate } = result;
    if (candidate.provider === request.config.provider && !candidate.model) {
      return { ...request, metadata: { ...request.metadata, [DECISION_KEY]: decision } };
    }
    // Switching provider invalidates provider-specific selections, so reset them.
    const { model: _model, modeId: _m, thinkingOptionId: _t, providerOptions: _p, ...rest } = request.config;
    return {
      ...request,
      config: { ...rest, provider: candidate.provider, ...(candidate.model ? { model: candidate.model } : {}) },
      metadata: { ...request.metadata, [DECISION_KEY]: decision },
    };
  });

  return () => {};
}
