/**
 * Writes EXPO_PUBLIC_API_BASE_URL to mobile/.env using this machine's LAN IPv4.
 * Run from mobile/: npm run setup:api
 */
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const mobileRoot = path.dirname(fileURLToPath(new URL(".", import.meta.url)));
const envPath = path.join(mobileRoot, ".env");
const port = process.env.EXPO_PUBLIC_API_PORT || "8080";

function getLanIPv4() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] ?? []) {
      if (net.family !== "IPv4" || net.internal) continue;
      candidates.push({ name, address: net.address });
    }
  }
  // Prefer Wi-Fi / Ethernet over virtual adapters
  const preferred = candidates.find((c) => /wi-?fi|wlan|ethernet|eth/i.test(c.name));
  return (preferred ?? candidates[0])?.address;
}

const ip = getLanIPv4();
if (!ip) {
  console.error("Could not detect a LAN IPv4 address. Add to mobile/.env manually:");
  console.error(`EXPO_PUBLIC_API_BASE_URL=http://YOUR_PC_IP:${port}`);
  process.exit(1);
}

const apiUrl = `http://${ip}:${port}`;
const key = "EXPO_PUBLIC_API_BASE_URL";
const line = `${key}=${apiUrl}`;

let content = "";
if (fs.existsSync(envPath)) {
  content = fs.readFileSync(envPath, "utf8");
}

const lines = content.split(/\r?\n/).filter((l) => !l.trim().startsWith(`${key}=`));
lines.push(line);
const next = lines.join("\n").replace(/\n*$/, "\n");
fs.writeFileSync(envPath, next, "utf8");

console.log(`Updated ${envPath}`);
console.log(`${key}=${apiUrl}`);
console.log("\nNext steps:");
console.log("1. In /web: npm run dev");
console.log("2. In /mobile: npm start (restart Expo after .env changes)");
