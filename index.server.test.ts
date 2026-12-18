import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import contribute, { DECISION_KEY, TASK_KEY } from "./index.server";
import { ListProfilesRpc } from "./shared/rpc";
import { routerSettings, type RouterSettings } from "./shared/settings";

type Handler = (payload: any, ctx?: any) => Promise<any>;
type RpcHandler = (input: any, context: any) => Promise<any>;

const PROFILE_IDS = ["agent_profile_claude", "agent_profile_codex", "agent_profile_opencode"];

const home = mkdtempSync(join(tmpdir(), "agent-router-home-"));
writeFileSync(
  join(home, "config.json"),
  JSON.stringify({
    daemon: {
      agentProfiles: [
        { id: "agent_profile_claude", name: "Claude", provider: "claude", notes: "reasoning" },
        { id: "agent_profile_codex", name: "Codex", provider: "codex", notes: "implementation" },
        { id: "agent_profile_opencode", name: "OpenCode", provider: "opencode", notes: "small jobs" },
      ],
    },
  }),
);

interface SetupOptions {
  overrides?: Partial<RouterSettings>;
  paseo?: { config: { get: () => Promise<unknown> } };
}

function setup({ overrides = {}, paseo }: SetupOptions = {}) {
  const hooks = new Map<string, Handler>();
  const rpcs = new Map<string, RpcHandler>();
  const values = routerSettings.schema.parse({ paseoProfileIds: PROFILE_IDS, ...overrides });
  contribute({
    addHook: (name: string, h: Handler) => (hooks.set(name, h), () => {}),
    handle: (contract: { name: string }, h: RpcHandler) => rpcs.set(contract.name, h),
    registerSettings: () => ({
      read: async () => ({ status: "ready", values, revision: "rev-1" }),
      subscribe: () => () => {},
    }),
    ...(paseo ? { paseo } : {}),
  } as never);
  return { hooks, rpcs };
}

const baseRequest = (metadata?: Record<string, unknown>) => ({
  config: { provider: "claude", model: "opus", modeId: "plan", providerOptions: { x: 1 }, cwd: "/w", title: "T" },
  metadata,
  workspaceId: "w1",
});

function mockCloudflare(choice: string, confidence: number) {
  vi.stubGlobal("fetch", vi.fn(async () =>
    new Response(JSON.stringify({ result: { answers: { agent: { type: "choice", choice, confidence, probabilities: { [choice]: confidence } } } } }), { status: 200 }),
  ));
}

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("agent.create.before", () => {
  it("leaves requests without router/task completely alone (no network)", async () => {
    vi.stubEnv("PASEO_HOME", home);
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    const out = await setup().hooks.get("agent.create.before")!({ request: baseRequest() });
    expect(out).toBeUndefined();
    expect(f).not.toHaveBeenCalled();
  });

  it("switches provider and resets provider-specific settings on a confident answer", async () => {
    vi.stubEnv("PASEO_HOME", home);
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "a"); vi.stubEnv("CLOUDFLARE_AUTH_TOKEN", "b");
    mockCloudflare("codex", 0.9);
    const out = await setup().hooks.get("agent.create.before")!({ request: baseRequest({ [TASK_KEY]: "write unit tests for the parser" }) });
    expect(out.config.provider).toBe("codex");
    expect(out.config).not.toHaveProperty("model");
    expect(out.config).not.toHaveProperty("modeId");
    expect(out.config).not.toHaveProperty("providerOptions");
    expect(out.config.cwd).toBe("/w");
    expect(out.metadata[DECISION_KEY].source).toBe("model");
  });

  it("keeps the caller's provider when the model is unsure or unreachable", async () => {
    vi.stubEnv("PASEO_HOME", home);
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "a"); vi.stubEnv("CLOUDFLARE_AUTH_TOKEN", "b");
    mockCloudflare("codex", 0.2);
    const out = await setup().hooks.get("agent.create.before")!({ request: baseRequest({ [TASK_KEY]: "do something" }) });
    expect(out.config.provider).toBe("claude");
    expect(out.config.model).toBe("opus");
    expect(out.metadata[DECISION_KEY].source).toBe("fallback");
  });

  it("does nothing when auto-route is disabled in settings", async () => {
    vi.stubEnv("PASEO_HOME", home);
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "a"); vi.stubEnv("CLOUDFLARE_AUTH_TOKEN", "b");
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    const out = await setup({ overrides: { autoRoute: false } }).hooks.get("agent.create.before")!({
      request: baseRequest({ [TASK_KEY]: "write unit tests" }),
    });
    expect(out).toBeUndefined();
    expect(f).not.toHaveBeenCalled();
  });

  it("does not throw or hang when fetch dies", async () => {
    vi.stubEnv("PASEO_HOME", home);
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "a"); vi.stubEnv("CLOUDFLARE_AUTH_TOKEN", "b");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("boom"); }));
    const out = await setup().hooks.get("agent.create.before")!({ request: baseRequest({ [TASK_KEY]: "x" }) });
    expect(out.config.provider).toBe("claude");
  });
});

describe("agent.open.before", () => {
  it("attaches recommend_agent to normal agents but not background ones", async () => {
    const h = setup().hooks.get("agent.open.before")!;
    const normal = await h({ request: { background: false, tools: [] } });
    expect(normal.tools.map((t: any) => t.name)).toEqual(["recommend_agent"]);
    expect(await h({ request: { background: true, tools: [] } })).toBeUndefined();
  });
});

describe("list-profiles RPC", () => {
  it("reads profiles from the config RPC and normalizes them", async () => {
    const { rpcs } = setup();
    const handler = rpcs.get(ListProfilesRpc.name)!;
    const output = await handler({}, {
      paseo: {
        config: {
          get: async () => ({
            requestId: "r1",
            config: {
              agentProfiles: [
                { id: "agent_profile_x1", name: "X", provider: "pi", model: "cpa/auto-pro", notes: "notes here" },
              ],
            },
          }),
        },
      },
    });
    expect(output).toEqual({
      profiles: [{ id: "agent_profile_x1", name: "X", provider: "pi", model: "cpa/auto-pro", notes: "notes here" }],
    });
  });
});
