import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const candidateSchema = z.object({
  id: z.string().trim().min(1).max(32),
  provider: z.string().trim().min(1).max(64),
  model: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().min(1).max(500),
});

export type Candidate = z.infer<typeof candidateSchema>;

/** Example candidates used when no Paseo profiles are selected and no env config is set. */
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

export const JUDGE_PROVIDERS = ["cloudflare", "typesafe"] as const;
export type JudgeProvider = (typeof JUDGE_PROVIDERS)[number];

export const routerSettings = defineSettings({
  id: "settings",
  scope: "host",
  version: 1,
  schema: z.object({
    /** Judge model vendor: Cloudflare Workers AI (Clef) or TypeSafe jev (System One). */
    judgeProvider: z.enum(JUDGE_PROVIDERS).default("cloudflare"),
    /** Cloudflare Workers AI credentials + decision model. */
    accountId: z.string().trim().max(128).default(""),
    authToken: z.string().trim().max(512).default(""),
    model: z.enum(["clef-flash", "clef"]).default("clef-flash"),
    /** TypeSafe (jev) API key + model. */
    typesafeApiKey: z.string().trim().max(512).default(""),
    typesafeModel: z.string().trim().min(1).max(128).default("jev-latest"),
    autoRoute: z.boolean().default(true),
    minConfidence: z.number().min(0).max(1).default(0.5),
    timeoutMs: z.number().int().min(500).max(30000).default(4000),
    maxTaskChars: z.number().int().min(200).max(20000).default(6000),
    /** Full Paseo agent profile ids used as candidates, in order (max 8). */
    paseoProfileIds: z.array(z.string().trim().min(1).max(128)).max(8).default([]),
  }),
});

export type RouterSettings = z.infer<typeof routerSettings.schema>;
