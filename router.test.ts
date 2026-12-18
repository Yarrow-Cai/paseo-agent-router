import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, profilesFromConfig } from "./server/config";
import { DEFAULT_CANDIDATES, routeTask, type RouterConfig } from "./server/router";
import { routerSettings } from "./shared/settings";

const cfg = (over: Partial<RouterConfig> = {}): RouterConfig => ({
  provider: "cloudflare",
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
  typesafeBaseUrl: "https://typesafe.example.test",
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

  it("talks the jev / TypeSafe System One contract when typesafe is selected", async () => {
    const fetchImpl = ok({
      answers: {
        agent: {
          type: "choice",
          choice: "opencode",
          probabilities: { claude: 0.05, codex: 0.1, opencode: 0.8, other: 0.05 },
        },
      },
    });
    const r = await routeTask("t", cfg({
      provider: "typesafe",
      typesafeApiKey: "ts-key",
      typesafeModel: "jev-latest",
      minConfidence: 0.5,
    }), { fetchImpl });
    expect(r.source).toBe("model");
    expect(r.candidate?.provider).toBe("opencode");
    // confidence was computed from the distribution (0.8 → (0.8 - 0.25) / 0.75)
    expect(r.source === "model" && r.confidence).toBeCloseTo(0.7333, 3);
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://typesafe.example.test/v1/systemone");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer ts-key");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("jev-latest");
    expect(body.questions.agent.type).toBe("choice");
  });

  it("does not call the network when the selected provider has no credentials", async () => {
    const fetchImpl = ok(answer("codex", 1));
    expect((await routeTask("t", cfg({ provider: "typesafe", typesafeApiKey: "" }), { fetchImpl })).source).toBe("fallback");
    expect(fetchImpl).not.toHaveBeenCalled();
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
    const c = loadConfig({ PASEO_HOME: "/nonexistent-paseo-home" });
    expect(c.timeoutMs).toBe(4000);
    expect(c.model).toBe("clef-flash");
    expect(c.provider).toBe("cloudflare");
    expect(c.candidates.length).toBeGreaterThan(0);
  });
  it("reads env overrides", () => {
    const c = loadConfig({
      CLOUDFLARE_ACCOUNT_ID: "a",
      CLOUDFLARE_AUTH_TOKEN: "b",
      AGENT_ROUTER_TIMEOUT_MS: "1500",
      AGENT_ROUTER_MODEL: "clef",
      AGENT_ROUTER_PROVIDER: "typesafe",
      TYPESAFE_API_KEY: "ts",
      AGENT_ROUTER_TYPESAFE_MODEL: "jev-latest",
    });
    expect([c.accountId, c.authToken, c.timeoutMs, c.model, c.provider, c.typesafeApiKey, c.typesafeModel]).toEqual([
      "a", "b", 1500, "clef", "typesafe", "ts", "jev-latest",
    ]);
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
    });
    const c = loadConfig({ CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_AUTH_TOKEN: "b", PASEO_HOME: "/nonexistent-paseo-home" }, saved);
    expect([c.accountId, c.authToken, c.model, c.minConfidence, c.timeoutMs, c.maxTaskChars, c.autoRoute]).toEqual([
      "acct-s", "tok-s", "clef", 0.8, 6000, 1000, false,
    ]);
    expect(c.candidates.map((x) => x.id)).toEqual(DEFAULT_CANDIDATES.map((x) => x.id));
    expect(c.defaultCandidateId).toBe(DEFAULT_CANDIDATES[0].id);
  });
  it("uses persisted jev provider settings and their env fallback", () => {
    const saved = routerSettings.schema.parse({
      judgeProvider: "typesafe",
      typesafeModel: "jev-2.0",
    });
    const c = loadConfig({ TYPESAFE_API_KEY: "ts-env", PASEO_HOME: "/nonexistent-paseo-home" }, saved);
    expect([c.provider, c.typesafeApiKey, c.typesafeModel]).toEqual(["typesafe", "ts-env", "jev-2.0"]);
  });
  it("falls back to env credentials when saved fields are blank", () => {
    const saved = routerSettings.schema.parse({});
    const c = loadConfig({ CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_AUTH_TOKEN: "b", PASEO_HOME: "/nonexistent-paseo-home" }, saved);
    expect([c.accountId, c.authToken]).toEqual(["a", "b"]);
    expect(c.candidates.map((x) => x.provider)).toEqual(["claude", "codex", "opencode"]);
  });
});

describe("loadConfig with Paseo agentProfiles", () => {
  const home = mkdtempSync(join(tmpdir(), "paseo-home-"));
  writeFileSync(
    join(home, "config.json"),
    JSON.stringify({
      daemon: {
        agentProfiles: [
          { id: "agent_profile_aaa_111", name: "A Model", provider: "pi", model: "cpa/auto-pro", notes: "good coder" },
          { id: "agent_profile_bbb_222", name: "B Model", provider: "pi", model: "deepseek/deepseek-flash" },
          { id: "agent_profile_ccc_333", name: "C Model", provider: "kimi", model: "kimi-code/kimi-for-coding", notes: "x" },
        ],
      },
    }),
  );
  const env = { PASEO_HOME: home };

  it("builds candidates from the ticked profiles, in order, distinguishing provider + model", () => {
    const saved = routerSettings.schema.parse({ paseoProfileIds: ["agent_profile_bbb_222", "agent_profile_aaa_111"] });
    const c = loadConfig(env, saved);
    expect(c.candidates).toEqual([
      { id: "bbb_222", provider: "pi", model: "deepseek/deepseek-flash", description: "B Model" },
      { id: "aaa_111", provider: "pi", model: "cpa/auto-pro", description: "A Model: good coder" },
    ]);
  });

  it("falls back to default candidates when no profile ids are selected", () => {
    const c = loadConfig(env, routerSettings.schema.parse({}));
    expect(c.candidates.map((x) => x.id)).toEqual(DEFAULT_CANDIDATES.map((x) => x.id));
  });

  it("skips missing profile ids and falls back when none match", () => {
    const saved = routerSettings.schema.parse({ paseoProfileIds: ["agent_profile_missing"] });
    expect(loadConfig(env, saved).candidates.map((x) => x.id)).toEqual(DEFAULT_CANDIDATES.map((x) => x.id));
  });

  it("uses only the text after 【路由】 as the judge-facing description, keeping the rest for humans", () => {
    const saved = routerSettings.schema.parse({ paseoProfileIds: ["agent_profile_route_1"] });
    const c = loadConfig(env, saved, [{
      id: "agent_profile_route_1",
      name: "Neon",
      provider: "antigravity",
      model: "gemini-4-neon",
      notes: "【能力】61.5 #7｜【价格】订阅｜【稳定度】官方｜【路由】最高难度攻坚：架构设计、疑难问题。",
    }]);
    expect(c.candidates[0].description).toBe("Neon: 最高难度攻坚：架构设计、疑难问题。");
  });

  it("falls back to the whole notes when no 【路由】 marker is present", () => {
    const saved = routerSettings.schema.parse({ paseoProfileIds: ["agent_profile_route_2"] });
    const c = loadConfig(env, saved, [{
      id: "agent_profile_route_2",
      name: "M4",
      provider: "codebuddy-code",
      notes: "日常开发主力",
    }]);
    expect(c.candidates[0].description).toBe("M4: 日常开发主力");
  });

  it("accepts profiles passed in from the Paseo config RPC", () => {
    const profiles = profilesFromConfig({
      daemon: {
        agentProfiles: [{ id: "agent_profile_rpc_1", name: "RPC Model", provider: "pi", model: "cpa/auto-pro", notes: "from rpc" }],
      },
    });
    const saved = routerSettings.schema.parse({ paseoProfileIds: ["agent_profile_rpc_1"] });
    const c = loadConfig({ PASEO_HOME: "/nonexistent-paseo-home" }, saved, profiles.map((p) => ({
      id: String(p.id), name: String(p.name), provider: String(p.provider), model: String(p.model), notes: String(p.notes),
    })));
    expect(c.candidates[0]).toMatchObject({ id: "rpc_1", provider: "pi", model: "cpa/auto-pro" });
  });
});
