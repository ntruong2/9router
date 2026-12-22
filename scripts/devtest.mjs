import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fakeCodexHistory, fakeData, fakeRequests, startFakeRelay } from "./devtest-fake.mjs";

const home = join(homedir(), ".9router-devtest");
const data = join(home, "data");
mkdirSync(data, { recursive: true, mode: 0o700 });
// Seed only a fresh DevTest database through the existing first-run importer.
const seed = join(data, "db.json");
const database = join(data, "db", "data.sqlite");
if (existsSync(database)) await addFakeAccounts();
else if (!existsSync(seed)) {
  writeFileSync(seed, JSON.stringify({ settings: { requireLogin: false, cloudEnabled: false }, ...fakeData() }), { flag: "wx" });
}
startFakeRelay();

// An existing DevTest database gets the fake accounts only while it has no account at all.
// A brand-new one gets its request history on the second start, once the app has created the tables.
async function addFakeAccounts() {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(database);
  try {
    const count = sql => db.prepare(sql).get().n;
    const { providerConnections, proxyPools } = count("SELECT COUNT(*) AS n FROM providerConnections") ? { providerConnections: [], proxyPools: [] } : fakeData();
    db.exec("BEGIN");
    for (const { id, isActive, testStatus, createdAt, updatedAt, ...rest } of proxyPools) {
      db.prepare("INSERT OR REPLACE INTO proxyPools(id, isActive, testStatus, data, createdAt, updatedAt) VALUES(?, ?, ?, ?, ?, ?)")
        .run(id, isActive ? 1 : 0, testStatus, JSON.stringify(rest), createdAt, updatedAt);
    }
    for (const { id, provider, authType, name, email, priority, isActive, createdAt, updatedAt, ...rest } of providerConnections) {
      db.prepare("INSERT INTO providerConnections(id, provider, authType, name, email, priority, isActive, data, createdAt, updatedAt) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, provider, authType, name, email ?? null, priority, isActive ? 1 : 0, JSON.stringify(rest), createdAt, updatedAt);
    }
    // Redrawn on every start so the last hours are never empty. Only the fake accounts' rows are replaced.
    db.exec("DELETE FROM usageHistory WHERE connectionId LIKE 'devtest-%'");
    if (count("SELECT COUNT(*) AS n FROM providerConnections WHERE id LIKE 'devtest-%'")) {
      const add = db.prepare("INSERT INTO usageHistory(timestamp, provider, model, connectionId, endpoint, promptTokens, completionTokens, cost, status, tokens, meta) VALUES(?, ?, ?, ?, ?, ?, ?, ?, 'ok', ?, ?)");
      for (const { timestamp, provider, model, connectionId, endpoint, cost, tokens, meta } of fakeRequests()) {
        add.run(timestamp, provider, model, connectionId, endpoint, tokens.prompt_tokens, tokens.completion_tokens, cost, JSON.stringify(tokens), JSON.stringify(meta));
      }
      addCodexHistory(db);
    }
    db.exec("COMMIT");
  } finally {
    db.close();
  }
}

function addCodexHistory(db) {
  const { samples, events, pins, snapshots } = fakeCodexHistory();
  const forget = db.prepare("DELETE FROM codexSamples WHERE account = ?");
  for (const account of new Set(samples.map(row => row.account))) forget.run(account);
  const addSample = db.prepare("INSERT INTO codexSamples(account, bucket, at, remaining, deadline, used, resets) VALUES(?, ?, ?, ?, ?, ?, ?)");
  for (const row of samples) addSample.run(row.account, row.bucket, row.at, row.remaining, row.deadline, row.used, row.resets);
  const addEvent = db.prepare("INSERT OR REPLACE INTO codexEvents(id, at, kind, data) VALUES(?, ?, ?, ?)");
  for (const { id, at, kind, data } of events) addEvent.run(id, Math.round(at), kind, JSON.stringify(data));
  // Hourly totals are derived, so rebuild them from the rows above.
  db.exec(`DELETE FROM codexHours;
    INSERT INTO codexHours(hour, bucket, samples, used, resets)
      SELECT at / 3600000 * 3600000, bucket, COUNT(*), SUM(used), SUM(resets) FROM codexSamples GROUP BY 1, 2;
    INSERT INTO codexHours(hour, bucket, switches, drops)
      SELECT at / 3600000 * 3600000, 'events', SUM(kind = 'switch'), SUM(kind = 'drop') FROM codexEvents GROUP BY 1;`);
  const addPin = db.prepare("INSERT OR REPLACE INTO kv(scope, key, value) VALUES('sessionPins', ?, ?)");
  for (const { key, value } of pins) addPin.run(key, JSON.stringify(value));
  // Past readings let the forecast work straight away.
  const read = db.prepare("SELECT data FROM providerConnections WHERE id = ?");
  const write = db.prepare("UPDATE providerConnections SET data = ? WHERE id = ?");
  for (const { id, latest, history } of snapshots) {
    const row = read.get(id);
    if (row) write.run(JSON.stringify({ ...JSON.parse(row.data), smartQuotaSnapshot: latest, smartQuotaHistory: history }), id);
  }
}

const url = "http://localhost:20139";
const secret = () => randomBytes(32).toString("hex");
const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const child = spawn(process.execPath, [next, "dev", "--hostname", "127.0.0.1", "--port", "20139"], {
  stdio: "inherit",
  env: {
    ...process.env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    DATA_DIR: data, NEXT_DIST_DIR: ".next-devtest", NEXT_PUBLIC_BASE_URL: url, BASE_URL: url,
    JWT_SECRET: secret(), INITIAL_PASSWORD: secret(), API_KEY_SECRET: secret(), MACHINE_ID_SALT: secret(),
  },
});
// The relay keeps this process alive, so leave with the dev server.
child.on("exit", code => process.exit(code ?? 1));
