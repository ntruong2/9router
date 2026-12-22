import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const home = join(homedir(), ".9router-devtest");
const data = join(home, "data");
mkdirSync(data, { recursive: true, mode: 0o700 });
// Seed only a fresh DevTest database through the existing first-run importer.
const seed = join(data, "db.json");
if (!existsSync(join(data, "db", "data.sqlite")) && !existsSync(seed)) {
  writeFileSync(seed, JSON.stringify({ settings: { requireLogin: false, cloudEnabled: false } }), { flag: "wx" });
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
child.on("exit", code => { process.exitCode = code ?? 1; });
