/**
 * Typed decision question / answer shapes, compatible with jev (TypeSafe System One):
 * `state` + typed `questions` (choice / score / noul) in, typed answers with probabilities out.
 * Shared by the server providers and the router so new vendors only have to speak this shape.
 */

export interface ChoiceQuestion {
  type: "choice";
  instructions: string;
  /** option key -> description. At least two options. */
  criteria: Record<string, string>;
}

export interface ScoreQuestion {
  type: "score";
  instructions: string;
  /** ordered levels, low -> high. At least two levels. */
  criteria: string[];
}

export interface NoulQuestion {
  type: "noul";
  instructions: string;
  criteria?: { true?: string; false?: string };
}

export type Question = ChoiceQuestion | ScoreQuestion | NoulQuestion;

export interface DecisionAnswer {
  type?: string;
  choice?: string;
  score?: number;
  noul?: number;
  probabilities?: Record<string, number>;
  confidence?: number;
}

export interface JudgeRequest {
  state: string;
  questions: Record<string, Question>;
}

export interface JudgeResponse {
  answers: Record<string, DecisionAnswer>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Accepts both `{ answers }` and Cloudflare's `{ result: { answers } }` shapes. */
export function parseJudgeResponse(body: unknown): JudgeResponse | undefined {
  const root = isRecord(body) && isRecord(body.result) ? body.result : body;
  if (!isRecord(root) || !isRecord(root.answers)) return undefined;
  const answers: Record<string, DecisionAnswer> = {};
  for (const [id, raw] of Object.entries(root.answers)) {
    if (!isRecord(raw)) continue;
    const answer: DecisionAnswer = {};
    if (typeof raw.type === "string") answer.type = raw.type;
    if (typeof raw.choice === "string") answer.choice = raw.choice;
    if (typeof raw.score === "number") answer.score = raw.score;
    if (typeof raw.noul === "number") answer.noul = raw.noul;
    if (typeof raw.confidence === "number") answer.confidence = raw.confidence;
    if (isRecord(raw.probabilities)) {
      const probabilities: Record<string, number> = {};
      for (const [key, value] of Object.entries(raw.probabilities)) {
        if (typeof value === "number" && Number.isFinite(value)) probabilities[key] = value;
      }
      answer.probabilities = probabilities;
    }
    answers[id] = answer;
  }
  return { answers };
}

/** jev `choice_confidence`: (max - 1/K) / (1 - 1/K). */
export function choiceConfidence(probabilities: Record<string, number>, keys: string[]): number {
  const k = keys.length;
  if (k === 0) return 0;
  const values = keys.map((key) => probabilities[key] ?? 0);
  const max = Math.max(...values);
  if (k === 1) return 1;
  return (max - 1 / k) / (1 - 1 / k);
}
