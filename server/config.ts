import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CANDIDATES, type Candidate } from "../shared/settings";
import type { RouterSettings } from "../shared/settings";
import type { RouterConfig } from "./router";

function num(value: string | undefined, fallback: number): number {
  const n = value === undefined ? NaN : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export interface PaseoProfile {
  id?: unknown;
  name?: unknown;
  provider?: unknown;
  model?: unknown;
  notes?: unknown;
}

export interface PaseoProfileListEntry {
  id: string;
  name: string;
  provider: string;
  model?: string;
  notes?: string;
}

/** Path to the Paseo daemon config that holds agentProfiles (file fallback). */
export function paseoConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.PASEO_HOME || join(homedir(), ".paseo"), "config.json");
}

/** Pull `agentProfiles` out of a daemon config object (both file and config RPC shapes). */
export function profilesFromConfig(raw: unknown): PaseoProfile[] {
  const root = raw as { daemon?: { agentProfiles?: unknown }; agentProfiles?: unknown } | null;
  const list = root?.agentProfiles ?? root?.daemon?.agentProfiles;
  return Array.isArray(list) ? (list as PaseoProfile[]) : [];
}

export function normalizeProfile(profile: PaseoProfile): PaseoProfileListEntry | undefined {
  if (typeof profile.id !== "string" || !profile.id.trim()) return undefined;
  if (typeof profile.provider !== "string" || !profile.provider.trim()) return undefined;
  if (typeof profile.name !== "string" || !profile.name.trim()) return undefined;
  const entry: PaseoProfileListEntry = {
    id: profile.id.trim(),
    name: profile.name.trim(),
    provider: profile.provider.trim(),
  };
  if (typeof profile.model === "string" && profile.model.trim()) entry.model = profile.model.trim();
  if (typeof profile.notes === "string" && profile.notes.trim()) entry.notes = profile.notes.trim();
  return entry;
}

/** File fallback when the Paseo config RPC is unavailable (tests, env-only mode). */
export function readPaseoProfileListFromFile(env: NodeJS.ProcessEnv = process.env): PaseoProfileListEntry[] {
  try {
    const raw: unknown = JSON.parse(readFileSync(paseoConfigPath(env), "utf8"));
    const entries: PaseoProfileListEntry[] = [];
    for (const profile of profilesFromConfig(raw)) {
      const entry = normalizeProfile(profile);
      if (entry) entries.push(entry);
    }
    return entries;
  } catch (error) {
    console.warn(`[agent-router] cannot read Paseo agentProfiles from ${paseoConfigPath(env)}: ${String(error)}`);
    return [];
  }
}

/** Short, stable candidate id for a Paseo profile (fits the candidate id limit). */
function profileCandidateId(id: string, index: number): string {
  const raw = id.trim() || `profile-${index}`;
  return raw.replace(/^agent_profile_/, "").slice(0, 32);
}

/**
 * Notes may carry a 【路由】 marker: everything after it is the concise description sent to the
 * judge model, while the rest of the notes (ability / price / stability) stays human-facing.
 * Long structured notes dilute the judge's confidence, so the marker keeps criteria short.
 */
export const ROUTE_MARKER = "【路由】";

export function candidateDescription(name: string, notes: string | undefined): string {
  const raw = notes?.trim() ?? "";
  const marker = raw.indexOf(ROUTE_MARKER);
  const route = marker >= 0 ? raw.slice(marker + ROUTE_MARKER.length).trim() : "";
  const body = route || raw;
  return (body ? `${name}: ${body}` : name).slice(0, 500);
}

function toCandidate(profile: PaseoProfileListEntry, index: number): Candidate {
  const description = candidateDescription(profile.name, profile.notes);
  const model = profile.model?.slice(0, 200);
  return {
    id: profileCandidateId(profile.id, index),
    provider: profile.provider,
    ...(model ? { model } : {}),
    description,
  };
}

/** Convert the selected Paseo profiles into router candidates, in the order selected. */
export function profilesToCandidates(
  profiles: PaseoProfileListEntry[],
  selectedIds: string[],
): Candidate[] {
  const seen = new Set<string>();
  const candidates: Candidate[] = [];
  for (const [index, id] of selectedIds.entries()) {
    const profile = profiles.find((p) => p.id === id);
    if (!profile) continue;
    const candidate = toCandidate(profile, index);
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    candidates.push(candidate);
  }
  return candidates;
}

/** Convenience: read the selected profiles straight from the Paseo config file. */
export function readPaseoProfiles(
  env: NodeJS.ProcessEnv = process.env,
  selectedIds: string[] = [],
): Candidate[] {
  return profilesToCandidates(readPaseoProfileListFromFile(env), selectedIds);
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
 * CLOUDFLARE_* / TYPESAFE_* environment variables keep working as an override.
 */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  saved?: RouterSettings,
  paseoProfiles?: PaseoProfileListEntry[],
): RouterConfig {
  const fromEnv = readCandidates(env.AGENT_ROUTER_CONFIG);
  const selectedIds = saved?.paseoProfileIds ?? [];
  const candidates =
    selectedIds.length > 0
      ? profilesToCandidates(paseoProfiles ?? readPaseoProfileListFromFile(env), selectedIds)
      : [];
  const resolvedCandidates = candidates.length > 0 ? candidates : fromEnv.candidates;
  return {
    provider: saved?.judgeProvider ?? (env.AGENT_ROUTER_PROVIDER === "typesafe" ? "typesafe" : "cloudflare"),
    accountId: saved?.accountId || env.AGENT_ROUTER_CF_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID,
    authToken: saved?.authToken || env.AGENT_ROUTER_CF_TOKEN || env.CLOUDFLARE_AUTH_TOKEN,
    model: saved ? saved.model : env.AGENT_ROUTER_MODEL === "clef" ? "clef" : "clef-flash",
    typesafeApiKey: saved?.typesafeApiKey || env.AGENT_ROUTER_TYPESAFE_API_KEY || env.TYPESAFE_API_KEY,
    typesafeModel: saved?.typesafeModel || env.AGENT_ROUTER_TYPESAFE_MODEL || "jev-latest",
    autoRoute: saved ? saved.autoRoute : true,
    candidates: resolvedCandidates,
    defaultCandidateId: saved ? resolvedCandidates[0]?.id : fromEnv.defaultCandidateId,
    minConfidence: saved ? saved.minConfidence : num(env.AGENT_ROUTER_MIN_CONFIDENCE, 0.5),
    timeoutMs: saved ? saved.timeoutMs : num(env.AGENT_ROUTER_TIMEOUT_MS, 4000),
    maxTaskChars: saved ? saved.maxTaskChars : num(env.AGENT_ROUTER_MAX_TASK_CHARS, 6000),
    baseUrl: env.AGENT_ROUTER_BASE_URL ?? "https://api.cloudflare.com",
    typesafeBaseUrl: env.AGENT_ROUTER_TYPESAFE_BASE_URL ?? "https://api.typesafe.ai",
  };
}
