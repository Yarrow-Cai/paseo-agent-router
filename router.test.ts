import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "./server/config";
import { DEFAULT_CANDIDATES, routeTask, type RouterConfig } from "./server/router";
import { routerSettings } from "./shared/settings";

const cfg = (over: Partial<RouterConfig> = {}): RouterConfig => ({
  accountId: "acct",
  authToken: "tok",
  model: "clef-flash",
  candidates: DEFAULT_CANDIDATES,
  defaultCandidateId: "claude",
  minConfidence: 0.5,
  timeoutMs: 200,
  autoRoute: true,
  maxTaskChars: 50,
  baseUrl: "https://example.test",
  ...over,
});

const answer = (choice: string, confidence: number) => ({
  result: {
    model: "clef-flash",
    answers: {
      agent: {
        type: "choice",
        choice,
        confidence,
        probabilities: { claude: 0.1, codex: 0.8, opencode: 0.05, other: 0.05 },
      },
    },
    usage: { input_tokens: 10, output_tokens: 0 },
  },
  success: true,
});

const ok = (body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;

describe("routeTask", () => {
  it("returns the model's choice and sends a well-formed request", async () => {
    const fetchImpl = ok(answer("codex", 0.82));
    const r = await routeTask("x".repeat(500), cfg(), { fetchImpl });
    expect(r.source).toBe("model");
    expect(r.candidate?.provider).toBe("codex");
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://example.test/client/v4/accounts/acct/ai/run/@cf/cloudflare/clef-flash");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    const body = JSON.parse(init.body as string);
    expect(body.state).toHaveLength(50); // truncated
    expect(Object.keys(body.questions.agent.criteria)).toEqual(["claude", "codex", "opencode", "other"]);
  });

  it("also accepts the unwrapped binding response shape", async () => {
    const r = await routeTask("t", cfg(), { fetchImpl: ok(answer("opencode", 0.9).result) });
    expect(r.source).toBe("model");
  });

  it.each([
    ["low confidence", ok(answer("codex", 0.3))],
    ["model picked other", ok(answer("other", 0.9))],
    ["unknown option", ok(answer("gemini", 0.9))],
    ["wrong shape", ok({ hello: "world" })],
    ["http error", vi.fn(async () => new Response("no", { status: 500 })) as unknown as typeof fetch],
    ["network error", vi.fn(async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch],
  ])("falls back on %s, never throws", async (_name, fetchImpl) => {
    const r = await routeTask("t", cfg(), { fetchImpl });
    expect(r.source).toBe("fallback");
    expect(r.candidate?.id).toBe("claude"); // configured default
  });

  it("falls back at the timeout instead of hanging", async () => {
    const hang = vi.fn((_u: string, init: RequestInit) =>
      new Promise<Response>((_res, rej) =>
        init.signal?.addEventListener("abort", () => rej(new Error("aborted"))),
      ),
    ) as unknown as typeof fetch;
    const t0 = Date.now();
    const r = await routeTask("t", cfg({ timeoutMs: 150 }), { fetchImpl: hang });
    const elapsed = Date.now() - t0;
    expect(r.source).toBe("fallback");
    expect(r.source === "fallback" && r.reason).toContain("timeout");
    expect(elapsed).toBeGreaterThanOrEqual(140);
    expect(elapsed).toBeLessThan(600);
  });

  it("does not call the network without credentials or with an empty task", async () => {
    const fetchImpl = ok(answer("codex", 1));
    expect((await routeTask("t", cfg({ authToken: undefined }), { fetchImpl })).source).toBe("fallback");
    expect((await routeTask("   ", cfg(), { fetchImpl })).source).toBe("fallback");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("loadConfig", () => {
  it("defaults to a 4s timeout, well under Paseo's 30s hook limit", () => {
    const c = loadConfig({});
    expect(c.timeoutMs).toBe(4000);
    expect(c.model).toBe("clef-flash");
    expect(c.candidates.length).toBeGreaterThan(0);
  });
  it("reads env overrides", () => {
    const c = loadConfig({ CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_AUTH_TOKEN: "b", AGENT_ROUTER_TIMEOUT_MS: "1500", AGENT_ROUTER_MODEL: "clef" });
    expect([c.accountId, c.authToken, c.timeoutMs, c.model]).toEqual(["a", "b", 1500, "clef"]);
  });
  it("uses persisted plugin settings over env", () => {
    const saved = routerSettings.schema.parse({
      accountId: "acct-s",
      authToken: "tok-s",
      model: "clef",
      minConfidence: 0.8,
      timeoutMs: 6000,
      maxTaskChars: 1000,
      autoRoute: false,
      candidates: [{ id: "kimi", provider: "kimi", description: "fast" }],
    });
    const c = loadConfig({ CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_AUTH_TOKEN: "b" }, saved);
    expect([c.accountId, c.authToken, c.model, c.minConfidence, c.timeoutMs, c.maxTaskChars, c.autoRoute]).toEqual([
      "acct-s", "tok-s", "clef", 0.8, 6000, 1000, false,
    ]);
    expect(c.candidates.map((x) => x.provider)).toEqual(["kimi"]);
    expect(c.defaultCandidateId).toBe("kimi");
  });
  it("falls back to env credentials when saved fields are blank", () => {
    const saved = routerSettings.schema.parse({ candidates: [{ id: "x", provider: "claude", description: "d" }] });
    const c = loadConfig({ CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_AUTH_TOKEN: "b" }, saved);
    expect([c.accountId, c.authToken]).toEqual(["a", "b"]);
    expect(c.candidates.map((x) => x.provider)).toEqual(["claude"]);
  });
});
