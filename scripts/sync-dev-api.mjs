/**
 * Single source of truth for local API URL (web + mobile).
 * Writes:
 *   - mobile/.env (EXPO_PUBLIC_API_BASE_URL)
 *   - mobile/src/config/api-hosts.json (all LAN IPs to probe)
 *   - web/public/dev-api.json (same URL for reference)
 *
 * Run: node scripts/sync-dev-api.mjs
 * Or: npm run setup:api (from mobile or web)
 */
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const mobileRoot = path.join(root, "mobile");
const webRoot = path.join(root, "web");
/** Same port as web (`npm run dev` → localhost:8080) */
const port = "8080";
const metroPort = "8081";

function getAllLanIPv4() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] ?? []) {
      if (net.family !== "IPv4" || net.internal) continue;
      candidates.push({ name, address: net.address });
    }
  }

  const isVirtual = (name) => /virtual|vethernet|vmware|hyper-v|vpn|tunnel|loopback/i.test(name);

  const sorted = [...candidates].sort((a, b) => {
    const score = (c) => {
      if (isVirtual(c.name)) return 0;
      if (/wi-?fi|wlan/i.test(c.name)) return 3;
      if (/ethernet|eth/i.test(c.name)) return 2;
      return 1;
    };
    return score(b) - score(a);
  });

  const hosts = [];
  const seen = new Set();
  for (const c of sorted) {
    if (seen.has(c.address)) continue;
    seen.add(c.address);
    hosts.push(c.address);
  }
  return hosts;
}

const lanHosts = getAllLanIPv4();
const hosts = [];
const seen = new Set();
const addHost = (h) => {
  if (!h || seen.has(h)) return;
  seen.add(h);
  hosts.push(h);
};
// Same API as website (Next.js on localhost:8080)
addHost("127.0.0.1");
addHost("localhost");
for (const h of lanHosts) addHost(h);
addHost("10.0.2.2"); // Android emulator → host machine

const apiBaseUrl = `http://localhost:${port}`;
const lanApiUrl = lanHosts[0] ? `http://${lanHosts[0]}:${port}` : apiBaseUrl;
const apiHostsConfig = {
  port: String(port),
  metroPort: String(metroPort),
  apiBaseUrl,
  lanApiUrl,
  hosts,
  updatedAt: new Date().toISOString(),
};

// --- mobile/.env ---
const mobileEnvPath = path.join(mobileRoot, ".env");
let mobileEnv = fs.existsSync(mobileEnvPath) ? fs.readFileSync(mobileEnvPath, "utf8") : "";
const envKeys = ["EXPO_PUBLIC_API_BASE_URL", "EXPO_PUBLIC_API_PORT"];
mobileEnv = mobileEnv
  .split(/\r?\n/)
  .filter((l) => !envKeys.some((k) => l.trim().startsWith(`${k}=`)))
  .join("\n")
  .replace(/\n*$/, "\n");
mobileEnv += `EXPO_PUBLIC_API_PORT=${port}\n`;
mobileEnv += `EXPO_PUBLIC_API_BASE_URL=${lanApiUrl}\n`;
fs.writeFileSync(mobileEnvPath, mobileEnv, "utf8");

// --- mobile/src/config/api-hosts.json ---
const configDir = path.join(mobileRoot, "src", "config");
fs.mkdirSync(configDir, { recursive: true });
fs.writeFileSync(
  path.join(configDir, "api-hosts.json"),
  JSON.stringify(apiHostsConfig, null, 2),
  "utf8",
);

// --- web/public/dev-api.json (same API the website serves) ---
const webPublic = path.join(webRoot, "public");
fs.mkdirSync(webPublic, { recursive: true });
fs.writeFileSync(path.join(webPublic, "dev-api.json"), JSON.stringify(apiHostsConfig, null, 2), "utf8");

console.log("Synced dev API (web + mobile use the same Next.js /api on port 8080):");
console.log(`  API (website):  http://localhost:${port}`);
console.log(`  API (phone):    ${lanApiUrl}`);
console.log(`  Expo Metro:     port ${metroPort} (not 8080 — that is the API)`);
console.log(`  hosts to probe: ${hosts.join(", ")}`);
console.log("\nNext:");
console.log("  1. cd web && npm run dev");
console.log("  2. cd mobile && npm start");
