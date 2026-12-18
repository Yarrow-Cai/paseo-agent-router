import { readFileSync } from "node:fs";
import { DEFAULT_CANDIDATES, type Candidate, type RouterConfig } from "./router";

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

/** Read on every call so `paseo plugin reload agent-router` picks up edits. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): RouterConfig {
  const { candidates, defaultCandidateId } = readCandidates(env.AGENT_ROUTER_CONFIG);
  return {
    accountId: env.AGENT_ROUTER_CF_ACCOUNT_ID ?? env.CLOUDFLARE_ACCOUNT_ID,
    authToken: env.AGENT_ROUTER_CF_TOKEN ?? env.CLOUDFLARE_AUTH_TOKEN,
    model: env.AGENT_ROUTER_MODEL === "clef" ? "clef" : "clef-flash",
    candidates,
    defaultCandidateId,
    minConfidence: num(env.AGENT_ROUTER_MIN_CONFIDENCE, 0.5),
    // Keep well below Paseo's 30 s hook limit: a slow model must never stall agent creation.
    timeoutMs: num(env.AGENT_ROUTER_TIMEOUT_MS, 4000),
    maxTaskChars: num(env.AGENT_ROUTER_MAX_TASK_CHARS, 6000),
    baseUrl: env.AGENT_ROUTER_BASE_URL ?? "https://api.cloudflare.com",
  };
}
