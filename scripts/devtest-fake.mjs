// Fake accounts for DevTest only (scripts/devtest.mjs). The app itself never imports this file.
// Every account is bound to a relay pool on this machine, so its requests stop here
// instead of reaching the real provider.
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const RELAY_PORT = 20140;
const POOL_ID = "devtest-relay";
const HOUR = 3600e3;
const start = Date.now();
const at = hours => new Date(start + hours * HOUR).toISOString();

// Percent used: [5h window, weekly window, hours until the weekly reset, reset credits]
const codex = {
  "codex-1": { name: "first.account@example.com", used: [0, 58, 118], credits: 2 },
  "codex-2": { name: "second.account@example.com", used: [82, 59, 118], credits: 0 },
  "codex-3": { name: "a.much.longer.account.name.for.wrapping@example.com", used: [0, 100, 30], credits: 1 },
  "codex-4": { name: "turned.off@example.com", used: [0, 63, 90], credits: 0, isActive: false },
  "codex-5": { name: "nearly.new@example.com", used: [35, 12, 160], credits: 0 },
  "codex-6": { name: "upstream.error@example.com", fail: true },
};
const others = {
  "antigravity-1": { provider: "antigravity", name: "studio.render@example.com" },
  "claude-1": { provider: "claude", name: "example-team" },
  "github-1": { provider: "github", name: "octo-example", psd: { githubLogin: "octo-example", copilotToken: "devtest-copilot", copilotTokenExpiresAt: "2099-01-01T00:00:00.000Z" } },
};

export function fakeData() {
  const accounts = [
    ...Object.entries(others),
    ...Object.entries(codex).map(([id, account]) => [id, { provider: "codex", ...account }]),
  ];
  const rank = {};
  const now = new Date().toISOString();
  return {
    providerConnections: accounts.map(([id, { provider, name, isActive = true, psd }]) => ({
      id: `devtest-${id}`, provider, authType: "oauth", name, isActive,
      email: name.includes("@") ? name : undefined,
      priority: (rank[provider] = (rank[provider] || 0) + 1),
      accessToken: `devtest-${id}`, expiresAt: "2099-01-01T00:00:00.000Z", testStatus: "active",
      providerSpecificData: { ...psd, proxyPoolId: POOL_ID },
      createdAt: now, updatedAt: now,
    })),
    proxyPools: [{
      id: POOL_ID, name: "DevTest fake accounts", type: "vercel", isActive: true, strictProxy: true,
      testStatus: "active", proxyUrl: `http://127.0.0.1:${RELAY_PORT}`, noProxy: "", createdAt: now, updatedAt: now,
    }],
  };
}

// A week of timed requests, denser towards now, so the Usage pages have something to show.
// Seeded numbers: every start draws the same shape.
export function fakeRequests(count = 700) {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = list => list[Math.floor(random() * list.length)];
  const routes = [
    ["codex", "gpt-5.6-sol", ["codex-1", "codex-2", "codex-5"], 2400, 50],
    ["codex", "gpt-5.6-terra", ["codex-1", "codex-5"], 1500, 65],
    ["claude", "claude-opus-5-5", ["claude-1"], 1900, 115],
    ["github", "gpt-5.5", ["github-1"], 3600, 70],
  ];
  return Array.from({ length: count }, () => {
    const [provider, name, ids, firstToken, speed] = pick(routes);
    const id = pick(ids);
    // One account answers slowly, to show the "slower than baseline" flag.
    const ttftMs = Math.round(firstToken * (0.5 + random() * 1.2) * (id === "codex-2" ? 4 : 1));
    const output = Math.round(60 + random() * 1800);
    const input = Math.round(4000 + random() ** 2 * 220000);
    const cached = Math.round(input * random() * 0.95);
    const headersMs = Math.round(ttftMs * 0.7);
    return {
      timestamp: new Date(Date.now() - random() ** 3 * 7 * 24 * HOUR).toISOString(),
      provider, model: name, connectionId: `devtest-${id}`, endpoint: "/v1/chat/completions",
      cost: (input * 1.5 + output * 10) / 1e6,
      tokens: { prompt_tokens: input, completion_tokens: output, cached_tokens: cached },
      meta: { ttftMs, firstTextMs: ttftMs, headersMs, upstreamMs: headersMs, routeMs: 12, prepareMs: 25, totalMs: ttftMs + Math.round(output / speed * 1000) },
    };
  });
}

// The hashed account id the app uses in its Codex history tables.
const codexRef = id => createHash("sha256").update(JSON.stringify(["codex", `devtest-${id}`])).digest("hex").slice(0, 16);

// Codex quota readings, account switches, cache drops and pinned sessions for the Speed tab.
export function fakeCodexHistory() {
  const accounts = Object.entries(codex).filter(([, account]) => account.used);
  const windows = ([session, weekly, hours]) => [["session", session, 5], ["weekly", weekly, hours]];
  const samples = [], snapshots = [];
  for (const [id, { used }] of accounts) {
    const history = [];
    // Hourly readings that climb steadily to the current value.
    for (let ago = 24; ago >= 0; ago--) {
      const moment = start - ago * HOUR - 60e3;
      const quotas = windows(used).map(([bucket, percent, hours]) => {
        const span = bucket === "session" ? 4 : 24;
        const share = Math.max(0, 1 - ago / span);
        samples.push({ account: codexRef(id), bucket, at: moment, remaining: 100 - percent * share, deadline: start + hours * HOUR, used: ago < span ? percent / span : 0, resets: 0 });
        return { key: bucket, resetAt: at(hours), remainingPercentage: 100 - percent * share };
      });
      history.push({ fetchedAt: new Date(moment).toISOString(), quotas });
    }
    snapshots.push({ id: `devtest-${id}`, latest: history.at(-1), history });
  }
  const [one, two, three, five] = ["codex-1", "codex-2", "codex-3", "codex-5"].map(codexRef);
  const events = [
    [0.4, "switch", { session: "3f9a1c07be52", from: two, to: five, reason: "HTTP 429", limitKind: "rate" }],
    [1.2, "drop", { session: "3f9a1c07be52", before: 0.93, after: 0.12, changes: ["account"], gapMs: 8400, prefixDelta: 0, account: five }],
    [3, "switch", { session: "a81d44e0c913", from: three, to: one, reason: "HTTP 429", limitKind: "quota" }],
    [5.5, "drop", { session: "a81d44e0c913", before: 0.88, after: 0.31, changes: ["system", "tools"], compact: true, gapMs: 64200, prefixDelta: -1840, account: one }],
    [9, "switch", { session: "c27702fd6e4b", from: one, to: five, reason: "model-cooldown" }],
    [20, "drop", { session: "c27702fd6e4b", before: 0.81, after: 0.05, changes: [], gapMs: 912000, prefixDelta: 0, account: five }],
  ].map(([ago, kind, data], i) => ({ id: `devtest-${i}`, at: start - ago * HOUR, kind, data }));
  const pins = [
    ["OpenCode", "codex", "codex-5", 1, 1, 0.71, 0.92, 0.1, ["account"]],
    ["Codex CLI", "codex", "codex-1", 0, 0, 0.94, 0.97, 0.3, []],
    ["Claude Code", "claude", "claude-1", 0, 2, 0.63, 0.42, 1.5, ["system", "tools"]],
    [null, "codex", "codex-2", 3, 0, null, null, 4, []],
  ].map(([clientApp, provider, id, switches, cacheDrops, ratio, lastCache, ago, changes]) => ({
    key: createHash("sha256").update(`devtest-pin-${id}`).digest("hex"),
    value: {
      clientApp, provider, connectionId: `devtest-${id}`, switches, cacheDrops, changes, lastCache, samples: [], turn: 9,
      started: start - 5 * HOUR, updated: start - ago * HOUR, expiresAt: start + 6 * HOUR,
      input: ratio == null ? 0 : 1e6, cached: ratio == null ? 0 : ratio * 1e6,
    },
  }));
  return { samples, events, pins, snapshots };
}

const model = (displayName, remainingFraction, hours) => ({ displayName, quotaInfo: { remainingFraction, resetTime: at(hours) } });
const bucket = (window, remainingFraction, hours) => ({ window, remainingFraction, resetTime: at(hours) });

function answer(id, path) {
  const account = codex[id];
  if (account) {
    if (account.fail) return null;
    if (path.endsWith("/rate-limit-reset-credits/consume")) {
      if (!account.credits) return { code: "no_credit", windows_reset: 0 };
      account.credits -= 1;
      account.used = [0, 0, 168];
      return { code: "reset", windows_reset: 2 };
    }
    if (path.endsWith("/rate-limit-reset-credits")) {
      return {
        available_count: account.credits,
        credits: Array.from({ length: account.credits }, (_, i) => ({ status: "available", granted_at: at(-48), expires_at: at(72 + i * 96) })),
      };
    }
    if (path.endsWith("/wham/usage")) {
      const [session, weekly, hours] = account.used;
      return {
        plan_type: "plus",
        rate_limit: {
          limit_reached: session >= 100 || weekly >= 100,
          primary_window: { used_percent: session, reset_at: at(5) },
          secondary_window: { used_percent: weekly, reset_at: at(hours) },
        },
        rate_limit_reset_credits: { available_count: account.credits },
      };
    }
  }
  if (id === "claude-1" && path.startsWith("/api/oauth/usage")) {
    return {
      five_hour: { utilization: 41, resets_at: at(3) },
      seven_day: { utilization: 26, resets_at: at(95) },
    };
  }
  if (id === "github-1" && path === "/copilot_internal/user") {
    return {
      copilot_plan: "individual", quota_reset_date: at(300),
      quota_snapshots: {
        chat: { entitlement: 1500, remaining: 1190 },
        completions: { entitlement: 4000, remaining: 3120 },
        premium_interactions: { entitlement: 1500, remaining: 260 },
      },
    };
  }
  if (id === "antigravity-1") {
    if (path.endsWith(":loadCodeAssist")) return { cloudaicompanionProject: "devtest", currentTier: { name: "Google AI Pro" }, paidTier: { id: "g1-pro-tier" } };
    if (path.endsWith(":fetchAvailableModels")) {
      return { models: {
        "gemini-nano-banana-3": model("Nano Banana 3", 1, 5),
        "gemini-3.1-flash-image": model("Gemini 3.1 Flash Image", 0.88, 5),
      } };
    }
    if (path.endsWith(":retrieveUserQuotaSummary")) {
      return { groups: [
        { displayName: "Gemini Models", buckets: [bucket("5h", 1, 5), bucket("weekly", 0.72, 60)] },
        { displayName: "Claude and GPT models", buckets: [bucket("5h", 0.25, 2), bucket("weekly", 0.4, 60)] },
      ] };
    }
  }
  return null;
}

export function startFakeRelay() {
  const server = createServer((req, res) => {
    req.resume();
    const id = (req.headers.authorization || "").replace(/^(Bearer|token) devtest-/i, "");
    const body = answer(id, String(req.headers["x-relay-path"] || ""));
    res.writeHead(body ? 200 : 503, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body || { error: { message: "DevTest: this account is fake, so nothing was sent to the provider." } }));
  });
  server.on("error", error => {
    console.error(`[DevTest] Fake account relay could not start: ${error.message}`);
    process.exit(1);
  });
  server.listen(RELAY_PORT, "127.0.0.1");
}
