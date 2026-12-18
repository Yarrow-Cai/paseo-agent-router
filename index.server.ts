import { z } from "zod";
import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import {
  loadConfig,
  normalizeProfile,
  profilesFromConfig,
  readPaseoProfileListFromFile,
  type PaseoProfileListEntry,
} from "./server/config";
import { routeTask, type RouteResult } from "./server/router";
import { ListProfilesRpc } from "./shared/rpc";
import { routerSettings } from "./shared/settings";

/** Metadata keys a caller may set when creating an agent through the SDK, CLI or MCP. */
export const TASK_KEY = "router/task";
export const OPT_OUT_KEY = "router/auto";
export const DECISION_KEY = "router/decision";

/** Minimal structural view of the Paseo API we use (config RPC + hook context). */
interface PaseoConfigReader {
  config?: { get?: () => Promise<unknown> };
}

async function readProfileList(
  paseo?: PaseoConfigReader,
): Promise<{ profiles: PaseoProfileListEntry[]; error?: string }> {
  let error: string | undefined;
  try {
    const result = await paseo?.config?.get?.();
    const config = (result as { config?: unknown } | undefined)?.config ?? result;
    const raw = profilesFromConfig(config);
    if (raw.length > 0) {
      const profiles = raw.map(normalizeProfile).filter((p): p is PaseoProfileListEntry => Boolean(p));
      if (profiles.length > 0) return { profiles };
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const profiles = readPaseoProfileListFromFile(process.env);
  if (profiles.length === 0 && !error) error = "No Paseo agent profiles found in ~/.paseo/config.json.";
  return { profiles, error };
}

function describe(result: RouteResult): string {
  if (result.source === "model") {
    const probs = Object.entries(result.probabilities)
      .sort((a, b) => b[1] - a[1])
      .map(([id, p]) => `${id}=${p.toFixed(2)}`)
      .join(", ");
    return `Recommended agent: ${result.candidate.provider}${
      result.candidate.model ? `/${result.candidate.model}` : ""
    } (confidence ${result.confidence.toFixed(2)}; ${probs}; ${result.latencyMs}ms; via ${result.provider}).`;
  }
  return `No confident recommendation (${result.reason}). No default applied — choose the agent yourself.`;
}

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(routerSettings);

  const readConfig = async (paseo?: PaseoConfigReader) => {
    let values: Awaited<ReturnType<typeof settings.read>> | undefined;
    try {
      values = await settings.read();
    } catch (error) {
      console.warn(`[agent-router] cannot read settings: ${String(error)}`);
    }
    const { profiles } = await readProfileList(paseo);
    if (values && values.status === "ready") return loadConfig(process.env, values.values, profiles);
    return loadConfig(process.env, undefined, profiles);
  };

  server.handle(ListProfilesRpc, async (_input, context) => readProfileList(context.paseo));

  const recommendAgent = defineAgentTool({
    name: "recommend_agent",
    description:
      "Before delegating a subtask, get a fast recommendation for which coding agent provider should " +
      "do it. Returns a provider id and confidence, or says no confident recommendation exists. " +
      "The result is advice: you decide.",
    input: z.object({
      task: z.string().min(1).describe("The subtask you are about to delegate, in a few sentences"),
    }),
    async execute({ task }, context) {
      const result = await routeTask(task, await readConfig(context.paseo), { signal: context.signal });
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

    const config = await readConfig(ctx?.paseo);
    if (!config.autoRoute) return;

    const result = await routeTask(task, config, { signal: ctx?.signal });
    const decision: Record<string, string | number | null> =
      result.source === "model"
        ? {
            source: result.source,
            provider: result.candidate.provider,
            candidate: result.candidate.id,
            model: result.candidate.model ?? null,
            confidence: result.confidence,
            judge: result.provider,
            latencyMs: result.latencyMs,
          }
        : { source: result.source, provider: null, reason: result.reason, latencyMs: result.latencyMs };
    console.log(`[agent-router] ${JSON.stringify(decision)}`);

    // Fallback keeps the caller's own choice: never override on a non-confident answer.
    if (result.source !== "model") {
      return { ...request, metadata: { ...request.metadata, [DECISION_KEY]: decision } };
    }
    const { candidate } = result;
    if (
      candidate.provider === request.config.provider &&
      (!candidate.model || candidate.model === request.config.model)
    ) {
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
