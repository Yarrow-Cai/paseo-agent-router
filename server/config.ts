import { readFileSync } from "node:fs";
import { DEFAULT_CANDIDATES, type Candidate } from "../shared/settings";
import type { RouterSettings } from "../shared/settings";
import type { RouterConfig } from "./router";

function num(value: string | undefined, fallback: number): number {
  const n = value === undefined ? NaN : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function readCandidates(path: string | undefined): {
  candidates: Candidate[];
  defaultCandidateId?: string;
} {
  if (!path) return { candidates: DEFAULT_CANDIDATES };
  try {
    const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
    const obj = (raw ?? {}) as { candidates?: unknown; default?: unknown };
    const list = Array.isArray(obj.candidates) ? obj.candidates : [];
    const candidates = list.filter(
      (c): c is Candidate =>
        typeof c === "object" &&
        c !== null &&
        typeof (c as Candidate).id === "string" &&
        typeof (c as Candidate).provider === "string" &&
        typeof (c as Candidate).description === "string",
    );
    if (candidates.length === 0) return { candidates: DEFAULT_CANDIDATES };
    return {
      candidates,
      defaultCandidateId: typeof obj.default === "string" ? obj.default : undefined,
    };
  } catch (error) {
    console.warn(`[agent-router] cannot read ${path}: ${String(error)}; using defaults`);
    return { candidates: DEFAULT_CANDIDATES };
  }
}

/**
 * Build the routing config from persisted plugin settings.
 * Without saved settings (or for blank credentials) the AGENT_ROUTER_* /
 * CLOUDFLARE_* environment variables keep working as an override.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, saved?: RouterSettings): RouterConfig {
  const fromEnv = readCandidates(env.AGENT_ROUTER_CONFIG);
  const candidates = saved ? saved.candidates : fromEnv.candidates;
  return {
    accountId: saved?.accountId || env.AGENT_ROUTER_CF_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID,
    authToken: saved?.authToken || env.AGENT_ROUTER_CF_TOKEN || env.CLOUDFLARE_AUTH_TOKEN,
    model: saved ? saved.model : env.AGENT_ROUTER_MODEL === "clef" ? "clef" : "clef-flash",
    autoRoute: saved ? saved.autoRoute : true,
    candidates,
    defaultCandidateId: saved ? candidates[0]?.id : fromEnv.defaultCandidateId,
    minConfidence: saved ? saved.minConfidence : num(env.AGENT_ROUTER_MIN_CONFIDENCE, 0.5),
    timeoutMs: saved ? saved.timeoutMs : num(env.AGENT_ROUTER_TIMEOUT_MS, 4000),
    maxTaskChars: saved ? saved.maxTaskChars : num(env.AGENT_ROUTER_MAX_TASK_CHARS, 6000),
    baseUrl: env.AGENT_ROUTER_BASE_URL ?? "https://api.cloudflare.com",
  };
}
