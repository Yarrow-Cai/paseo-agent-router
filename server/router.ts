/**
 * Pure routing logic: ask a decision model (Cloudflare Clef) which candidate agent fits a task.
 *
 * Contract: `routeTask` NEVER throws and NEVER takes longer than `timeoutMs`.
 * Any failure (no credentials, network error, timeout, bad response, low confidence)
 * resolves to `{ source: "fallback" }` so callers can keep their original behaviour.
 */

export interface Candidate {
  /** Short stable id used as the option key sent to the model, e.g. "claude". */
  id: string;
  /** Paseo provider string, e.g. "claude" or "codex/gpt-5.5". */
  provider: string;
  /** Optional model; when omitted the provider default is used. */
  model?: string;
  /** What this agent is good at. This text is the only thing the model knows about it. */
  description: string;
}

export interface RouterConfig {
  accountId?: string;
  authToken?: string;
  /** "clef-flash" (cheap, 24K context) or "clef" (64K context). */
  model: "clef-flash" | "clef";
  candidates: Candidate[];
  /** Used when the model is unsure or unavailable. Must be a candidate id. */
  defaultCandidateId?: string;
  /** Below this model confidence the result is a fallback. 0..1. */
  minConfidence: number;
  /** Hard wall-clock budget for the whole model call. */
  timeoutMs: number;
  /** Task text is truncated to this many characters before sending. */
  maxTaskChars: number;
  /** Override for tests / gateways. */
  baseUrl: string;
}

export type RouteResult =
  | {
      source: "model";
      candidate: Candidate;
      confidence: number;
      probabilities: Record<string, number>;
      latencyMs: number;
    }
  | {
      source: "fallback";
      /** The default candidate, if one is configured. Callers may ignore it. */
      candidate?: Candidate;
      reason: string;
      latencyMs: number;
    };

const OTHER = "other";

export const DEFAULT_CANDIDATES: Candidate[] = [
  {
    id: "claude",
    provider: "claude",
    description:
      "Complex reasoning: architecture and design, large refactors, debugging subtle or cross-cutting bugs, code review.",
  },
  {
    id: "codex",
    provider: "codex",
    description:
      "Well-specified implementation: building a feature from clear requirements, writing tests, mechanical changes across many files.",
  },
  {
    id: "opencode",
    provider: "opencode",
    description:
      "Small quick jobs: simple edits, one-off scripts, renames, formatting, documentation tweaks.",
  },
];

export function buildRequestBody(task: string, cfg: RouterConfig) {
  const criteria: Record<string, string> = {};
  for (const c of cfg.candidates) criteria[c.id] = c.description;
  criteria[OTHER] = "The task is unclear, or none of the agents above clearly fits.";
  return {
    model: cfg.model,
    state: task.length > cfg.maxTaskChars ? task.slice(0, cfg.maxTaskChars) : task,
    questions: {
      agent: {
        type: "choice",
        instructions:
          "Which coding agent is best suited to carry out this software task? Judge only by the described strengths.",
        criteria,
      },
    },
  };
}

interface ChoiceAnswer {
  choice: string;
  confidence: number;
  probabilities: Record<string, number>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Accepts both the raw binding shape and the REST shape wrapped in `{ result }`. */
export function parseChoice(body: unknown, questionId: string): ChoiceAnswer | undefined {
  const root = isRecord(body) && isRecord(body.result) ? body.result : body;
  if (!isRecord(root) || !isRecord(root.answers)) return undefined;
  const a = root.answers[questionId];
  if (!isRecord(a) || a.type !== "choice") return undefined;
  if (typeof a.choice !== "string" || typeof a.confidence !== "number") return undefined;
  const probabilities: Record<string, number> = {};
  if (isRecord(a.probabilities)) {
    for (const [k, v] of Object.entries(a.probabilities)) {
      if (typeof v === "number") probabilities[k] = v;
    }
  }
  return { choice: a.choice, confidence: a.confidence, probabilities };
}

export async function routeTask(
  task: string,
  cfg: RouterConfig,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<RouteResult> {
  const started = Date.now();
  const fallbackCandidate = cfg.candidates.find((c) => c.id === cfg.defaultCandidateId);
  const fallback = (reason: string): RouteResult => ({
    source: "fallback",
    candidate: fallbackCandidate,
    reason,
    latencyMs: Date.now() - started,
  });

  if (!task.trim()) return fallback("empty task");
  if (cfg.candidates.length === 0) return fallback("no candidates configured");
  if (!cfg.accountId || !cfg.authToken) return fallback("missing Cloudflare credentials");

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, cfg.timeoutMs);
  const onOuterAbort = () => controller.abort();
  if (options.signal?.aborted) controller.abort();
  options.signal?.addEventListener("abort", onOuterAbort, { once: true });

  try {
    const url = `${cfg.baseUrl}/client/v4/accounts/${encodeURIComponent(cfg.accountId)}/ai/run/@cf/cloudflare/${cfg.model}`;
    const fetchImpl = options.fetchImpl ?? fetch;
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.authToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildRequestBody(task, cfg)),
      signal: controller.signal,
    });
    if (!response.ok) return fallback(`HTTP ${response.status}`);
    const answer = parseChoice(await response.json(), "agent");
    if (!answer) return fallback("unexpected response shape");
    if (answer.choice === OTHER) return fallback("model chose 'other'");
    const candidate = cfg.candidates.find((c) => c.id === answer.choice);
    if (!candidate) return fallback(`unknown choice '${answer.choice}'`);
    if (answer.confidence < cfg.minConfidence) {
      return fallback(`low confidence ${answer.confidence.toFixed(2)} for '${answer.choice}'`);
    }
    return {
      source: "model",
      candidate,
      confidence: answer.confidence,
      probabilities: answer.probabilities,
      latencyMs: Date.now() - started,
    };
  } catch (error) {
    if (timedOut) return fallback(`timeout after ${cfg.timeoutMs}ms`);
    return fallback(`request failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onOuterAbort);
  }
}
