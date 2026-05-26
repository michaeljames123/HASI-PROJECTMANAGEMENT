/**
 * Writes EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID to mobile/.env from google-services.json
 * or Firebase CLI (project task-1-f6127).
 */
import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.join(__dirname, "..");
const projectId = "task-1-f6127";
const defaultWebClientId =
  "178902250615-gqttlq2o7gsccitjdr4q4bmp1hn598bl.apps.googleusercontent.com";
const consoleUrl = `https://console.firebase.google.com/project/${projectId}/authentication/providers`;

function extractWebClientId(gs) {
  for (const client of gs.client ?? []) {
    for (const oauth of client.oauth_client ?? []) {
      if (oauth.client_type === 3 && oauth.client_id) {
        return oauth.client_id;
      }
    }
  }
  return null;
}

function readLocalGoogleServices() {
  const gsPath = path.join(mobileRoot, "google-services.json");
  if (!fs.existsSync(gsPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(gsPath, "utf8"));
  } catch {
    return null;
  }
}

function tryDownloadFromFirebase(androidAppId) {
  const raw = execSync(
    `npx firebase-tools@latest apps:sdkconfig ANDROID ${androidAppId} --project ${projectId}`,
    { cwd: mobileRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const jsonStart = raw.indexOf("{");
  const jsonText = jsonStart >= 0 ? raw.slice(jsonStart) : raw;
  return JSON.parse(jsonText);
}

let gs = readLocalGoogleServices();
let webClientId = gs ? extractWebClientId(gs) : null;

if (!webClientId) {
  console.log(`Trying Firebase CLI for project "${projectId}"...`);
  try {
    const listRaw = execSync(
      `npx firebase-tools@latest apps:list --project ${projectId} --json`,
      { cwd: mobileRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    const listJson = JSON.parse(listRaw);
    const android = (listJson.result ?? []).find(
      (a) => a.platform === "ANDROID" && a.namespace === "com.taskmanagement.mobile",
    );
    if (android?.appId) {
      gs = tryDownloadFromFirebase(android.appId);
      const gsPath = path.join(mobileRoot, "google-services.json");
      fs.writeFileSync(gsPath, JSON.stringify(gs, null, 2) + "\n");
      console.log(`Updated ${gsPath}`);
      webClientId = extractWebClientId(gs);
    }
  } catch (err) {
    const msg = String(err.stderr ?? err.message ?? err);
    if (msg.includes("403") || msg.includes("permission")) {
      console.log(`
Firebase CLI cannot access project "${projectId}" (permission denied).

Do this in the browser:
1. ${consoleUrl}
2. Enable **Google** → Save.
3. Project settings → Your apps → Android app \`com.taskmanagement.mobile\`
   (add one if missing) → download **google-services.json** → save as mobile/google-services.json
4. Authentication → Google → copy **Web client ID** → paste into mobile/.env:
   EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=....apps.googleusercontent.com
5. Run: npm run setup:google
`);
      process.exit(1);
    }
    console.error(msg);
    process.exit(1);
  }
}

const envPath = path.join(mobileRoot, ".env");
const resolvedClientId = webClientId || defaultWebClientId;
if (!resolvedClientId) {
  console.log(`
Google Sign-In is not fully configured for "${projectId}".

1. ${consoleUrl}
2. Enable **Google** and save.
3. Download google-services.json (Android, package com.taskmanagement.mobile) into mobile/
4. Run again: npm run setup:google

Or set mobile/.env manually:
EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=<Web client ID from Firebase Console>
`);
  process.exit(1);
}

const envLines = fs.existsSync(envPath)
  ? fs.readFileSync(envPath, "utf8").split(/\r?\n/)
  : [];
const key = "EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID";
let found = false;
const next = envLines.map((line) => {
  if (line.startsWith(`${key}=`)) {
    found = true;
    return `${key}=${resolvedClientId}`;
  }
  return line;
});
if (!found) {
  if (next.length && next[next.length - 1] !== "") next.push("");
  next.push(`${key}=${resolvedClientId}`);
}
fs.writeFileSync(envPath, next.join("\n") + "\n");
console.log(`Wrote ${key} to ${envPath}`);
console.log("Restart Expo (npm start) so the new env is picked up.");
