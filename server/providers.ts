/**
 * Judge model vendors. Every provider speaks the same jev-style typed decision contract
 * (`state` + `questions` in, typed `answers` out), so adding a vendor means adding one case here.
 */
import type { JudgeRequest, JudgeResponse, Question } from "../shared/decision";
import { parseJudgeResponse } from "../shared/decision";

export type JudgeProviderId = "cloudflare" | "typesafe";

export interface CloudflareProviderConfig {
  provider: "cloudflare";
  accountId?: string;
  authToken?: string;
  /** "clef-flash" or "clef". */
  model: string;
  /** Override for tests / gateways. */
  baseUrl: string;
}

export interface TypesafeProviderConfig {
  provider: "typesafe";
  apiKey?: string;
  /** e.g. "jev-latest". */
  model: string;
  /** Override for tests / gateways. */
  baseUrl: string;
}

export type ProviderConfig = CloudflareProviderConfig | TypesafeProviderConfig;

/** Build the vendor-specific HTTP request for a judge call. */
export function buildJudgeHttpRequest(
  cfg: ProviderConfig,
  request: JudgeRequest,
  model: string,
): { url: string; headers: Record<string, string>; body: unknown } {
  if (cfg.provider === "cloudflare") {
    return {
      url: `${cfg.baseUrl}/client/v4/accounts/${encodeURIComponent(cfg.accountId ?? "")}/ai/run/@cf/cloudflare/${model}`,
      headers: {
        Authorization: `Bearer ${cfg.authToken ?? ""}`,
        "Content-Type": "application/json",
      },
      body: { model, state: request.state, questions: request.questions },
    };
  }
  return {
    url: `${cfg.baseUrl}/v1/systemone`,
    headers: {
      Authorization: `Bearer ${cfg.apiKey ?? ""}`,
      "Content-Type": "application/json",
    },
    body: { model, state: request.state, questions: request.questions },
  };
}

/** True when the provider has the credentials it needs. */
export function hasProviderCredentials(cfg: ProviderConfig): boolean {
  if (cfg.provider === "cloudflare") return Boolean(cfg.accountId && cfg.authToken);
  return Boolean(cfg.apiKey);
}

export async function callJudgeProvider(
  cfg: ProviderConfig,
  request: JudgeRequest,
  model: string,
  options: { fetchImpl?: typeof fetch; signal?: RequestInit["signal"] } = {},
): Promise<JudgeResponse | undefined> {
  const http = buildJudgeHttpRequest(cfg, request, model);
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(http.url, {
    method: "POST",
    headers: http.headers,
    body: JSON.stringify(http.body),
    signal: options.signal,
  });
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return parseJudgeResponse(await response.json());
}
