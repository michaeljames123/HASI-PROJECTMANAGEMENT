import type { ExpoConfig } from "expo/config";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

/** Firebase project: https://console.firebase.google.com/project/task-1-f6127 */
const firebase = {
  apiKey: "AIzaSyA3Jrrl342z9jprsI8U8jw0g8A6sndCJuk",
  authDomain: "task-1-f6127.firebaseapp.com",
  projectId: "task-1-f6127",
  storageBucket: "task-1-f6127.firebasestorage.app",
  messagingSenderId: "178902250615",
  appId: "1:178902250615:web:0600b848275b66d0110272",
  measurementId: "G-GB9M9PPNTN",
};

function loadDotEnv(): Record<string, string> {
  const envPath = path.join(__dirname, ".env");
  const out: Record<string, string> = {};
  if (!fs.existsSync(envPath)) return out;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function webClientIdFromGoogleServices(): string | undefined {
  const gsPath = path.join(__dirname, "google-services.json");
  if (!fs.existsSync(gsPath)) return undefined;
  try {
    const gs = JSON.parse(fs.readFileSync(gsPath, "utf8")) as {
      client?: Array<{
        oauth_client?: Array<{ client_type?: number; client_id?: string }>;
      }>;
    };
    for (const client of gs.client ?? []) {
      for (const oauth of client.oauth_client ?? []) {
        if (oauth.client_type === 3 && oauth.client_id) {
          return oauth.client_id;
        }
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** Web client ID for task-1-f6127 (also in mobile/.env) */
const DEFAULT_GOOGLE_WEB_CLIENT_ID =
  "178902250615-gqttlq2o7gsccitjdr4q4bmp1hn598bl.apps.googleusercontent.com";

function getLanIPv4(): string | undefined {
  const nets = os.networkInterfaces();
  const candidates: { name: string; address: string }[] = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] ?? []) {
      if (net.family !== "IPv4" || net.internal) continue;
      candidates.push({ name, address: net.address });
    }
  }
  const preferred = candidates.find((c) => /wi-?fi|wlan|ethernet|eth/i.test(c.name));
  return (preferred ?? candidates[0])?.address;
}

const dotenv = loadDotEnv();
const apiHost =
  process.env.EXPO_PUBLIC_API_HOST ||
  dotenv.EXPO_PUBLIC_API_HOST ||
  getLanIPv4();
const googleWebClientId =
  process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ||
  dotenv.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ||
  webClientIdFromGoogleServices() ||
  DEFAULT_GOOGLE_WEB_CLIENT_ID;

const config: ExpoConfig = {
  name: "mobile",
  slug: "mobile",
  version: "1.0.0",
  orientation: "portrait",
  icon: "./assets/icon.png",
  userInterfaceStyle: "light",
  splash: {
    image: "./assets/splash-icon.png",
    resizeMode: "contain",
    backgroundColor: "#ffffff",
  },
  ios: {
    supportsTablet: true,
    bundleIdentifier: "com.taskmanagement.mobile",
  },
  android: {
    package: "com.company.task1",
    googleServicesFile: "./google-services.json",
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#ffffff",
    },
  },
  web: {
    favicon: "./assets/favicon.png",
  },
  plugins: [
    "@react-native-firebase/app",
    "@react-native-google-signin/google-signin",
    "@react-native-community/datetimepicker",
  ],
  extra: {
    apiPort: "8080",
    apiHost,
    firebase,
    googleWebClientId,
    eas: {
      projectId: "task-1-f6127",
    },
  },
};

export default config;
