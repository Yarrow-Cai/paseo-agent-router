/**
 * Pure routing logic: ask a decision model (Cloudflare Clef or a jev / TypeSafe System One
 * compatible endpoint) which candidate agent fits a task.
 *
 * Contract: `routeTask` NEVER throws and NEVER takes longer than `timeoutMs`.
 * Any failure (no credentials, network error, timeout, bad response, low confidence)
 * resolves to `{ source: "fallback" }` so callers can keep their original behaviour.
 */

import type { ChoiceQuestion, DecisionAnswer } from "../shared/decision";
import { choiceConfidence } from "../shared/decision";
import { DEFAULT_CANDIDATES, type Candidate } from "../shared/settings";
import {
  callJudgeProvider,
  hasProviderCredentials,
  type JudgeProviderId,
  type ProviderConfig,
} from "./providers";

export type { Candidate };
export { DEFAULT_CANDIDATES };

export interface RouterConfig {
  /** Which judge vendor handles the decision. */
  provider: JudgeProviderId;
  /** Cloudflare Workers AI credentials. */
  accountId?: string;
  authToken?: string;
  /** Cloudflare decision model: "clef-flash" (cheap, 24K context) or "clef" (64K context). */
  model: string;
  /** TypeSafe (jev) API key and model. */
  typesafeApiKey?: string;
  typesafeModel?: string;
  candidates: Candidate[];
  /** Used when the model is unsure or unavailable. Must be a candidate id. */
  defaultCandidateId?: string;
  /** Below this model confidence the result is a fallback. 0..1. */
  minConfidence: number;
  /** Hard wall-clock budget for the whole model call. */
  timeoutMs: number;
  /** When false, the create hook leaves provider selection to the caller. */
  autoRoute: boolean;
  /** Task text is truncated to this many characters before sending. */
  maxTaskChars: number;
  /** Cloudflare API base URL override (tests / gateways). */
  baseUrl: string;
  /** TypeSafe API base URL override (tests / gateways). */
  typesafeBaseUrl?: string;
}

export type RouteResult =
  | {
      source: "model";
      candidate: Candidate;
      confidence: number;
      probabilities: Record<string, number>;
      latencyMs: number;
      provider: JudgeProviderId;
    }
  | {
      source: "fallback";
      /** The default candidate, if one is configured. Callers may ignore it. */
      candidate?: Candidate;
      reason: string;
      latencyMs: number;
    };

const OTHER = "other";

export function buildRequestBody(task: string, cfg: RouterConfig) {
  const criteria: Record<string, string> = {};
  for (const c of cfg.candidates) criteria[c.id] = c.description;
  criteria[OTHER] = "The task is unclear, or none of the agents above clearly fits.";
  const question: ChoiceQuestion = {
    type: "choice",
    instructions:
      "Which coding agent is best suited to carry out this software task? Judge only by the described strengths.",
    criteria,
  };
  return {
    model: cfg.provider === "typesafe" ? cfg.typesafeModel ?? "jev-latest" : cfg.model,
    state: task.length > cfg.maxTaskChars ? task.slice(0, cfg.maxTaskChars) : task,
    questions: { agent: question },
  };
}

function providerConfig(cfg: RouterConfig): ProviderConfig {
  if (cfg.provider === "typesafe") {
    return {
      provider: "typesafe",
      apiKey: cfg.typesafeApiKey,
      model: cfg.typesafeModel ?? "jev-latest",
      baseUrl: cfg.typesafeBaseUrl ?? "https://api.typesafe.ai",
    };
  }
  return {
    provider: "cloudflare",
    accountId: cfg.accountId,
    authToken: cfg.authToken,
    model: cfg.model,
    baseUrl: cfg.baseUrl,
  };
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
  const pc = providerConfig(cfg);
  if (!hasProviderCredentials(pc)) {
    return fallback(
      cfg.provider === "typesafe" ? "missing TypeSafe credentials" : "missing Cloudflare credentials",
    );
  }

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
    const body = buildRequestBody(task, cfg);
    const response = await callJudgeProvider(
      pc,
      { state: body.state, questions: body.questions },
      body.model,
      { fetchImpl: options.fetchImpl, signal: controller.signal as RequestInit["signal"] },
    );
    if (!response) return fallback("unexpected response shape");
    const answer: DecisionAnswer | undefined = response.answers.agent;
    if (!answer || typeof answer.choice !== "string") return fallback("unexpected response shape");
    if (answer.choice === OTHER) return fallback("model chose 'other'");
    const candidate = cfg.candidates.find((c) => c.id === answer.choice);
    if (!candidate) return fallback(`unknown choice '${answer.choice}'`);
    const probabilities = answer.probabilities ?? {};
    const keys = Object.keys(body.questions.agent.criteria);
    const confidence = answer.confidence ?? choiceConfidence(probabilities, keys);
    if (confidence < cfg.minConfidence) {
      return fallback(`low confidence ${confidence.toFixed(2)} for '${answer.choice}'`);
    }
    return {
      source: "model",
      candidate,
      confidence,
      probabilities,
      latencyMs: Date.now() - started,
      provider: cfg.provider,
    };
  } catch (error) {
    if (timedOut) return fallback(`timeout after ${cfg.timeoutMs}ms`);
    return fallback(`request failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onOuterAbort);
  }
}
