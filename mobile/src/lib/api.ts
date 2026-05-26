import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { isNetworkError, queueRequest, isOnline, loadQueue } from "./offline-queue";

const TOKEN_KEY = "tm_token";

export async function setToken(token: string | null) {
  if (!token) {
    await AsyncStorage.removeItem(TOKEN_KEY);
    return;
  }
  await AsyncStorage.setItem(TOKEN_KEY, token);
}

export async function getToken(): Promise<string | null> {
  return AsyncStorage.getItem(TOKEN_KEY);
}

const DEFAULT_API_PORT = "8080";

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function parseHostFromDevUri(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  // debuggerHost / hostUri: "192.168.1.5:8081" or bare "192.168.1.5"
  const host = trimmed.includes(":") ? trimmed.split(":")[0] : trimmed;
  if (!host || host === "localhost" || host === "127.0.0.1") return null;
  return host;
}

function getExpoDevHost(): string | null {
  const extra = Constants.expoConfig?.extra as { apiHost?: string } | undefined;
  const candidates: Array<string | undefined> = [
    extra?.apiHost,
    Constants.expoConfig?.hostUri,
    Constants.expoGoConfig?.debuggerHost,
    (Constants.manifest2 as { extra?: { expoGo?: { debuggerHost?: string }; expoClient?: { hostUri?: string } } } | null)
      ?.extra?.expoGo?.debuggerHost,
    (Constants.manifest2 as { extra?: { expoClient?: { hostUri?: string } } } | null)?.extra?.expoClient
      ?.hostUri,
    (Constants as { manifest?: { debuggerHost?: string } }).manifest?.debuggerHost,
    Constants.linkingUri,
  ];

  for (const uri of candidates) {
    if (typeof uri !== "string") continue;
    const host = parseHostFromDevUri(uri.replace(/^https?:\/\//, "").split("/")[0] ?? uri);
    if (host) return host;
  }
  return null;
}

export function apiBaseUrl(): string {
  const explicit = process.env.EXPO_PUBLIC_API_BASE_URL;
  if (explicit && String(explicit).trim()) {
    return normalizeBaseUrl(String(explicit));
  }

  const port =
    process.env.EXPO_PUBLIC_API_PORT ||
    (Constants.expoConfig as { extra?: { apiPort?: string } })?.extra?.apiPort ||
    DEFAULT_API_PORT;

  // Android emulator cannot reach the host via localhost.
  if (Platform.OS === "android" && Constants.isDevice === false) {
    return `http://10.0.2.2:${port}`;
  }

  const devHost = getExpoDevHost();
  if (devHost) {
    return `http://${devHost}:${port}`;
  }

  return `http://localhost:${port}`;
}

export async function requestMultipart<T>(path: string, formData: FormData): Promise<T> {
  const token = await getToken();
  // Don't set Content-Type manually - let fetch set it with proper boundary
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;

  try {
    const res = await fetch(`${apiBaseUrl()}${path}`, {
      method: "POST",
      headers,
      body: formData as any,
    });

    const text = await res.text();

    let data: unknown = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }

    if (!res.ok) {
      if (data && typeof data === "object" && data !== null && "error" in data) {
        const msg = (data as { error?: unknown }).error;
        throw new Error(`[${res.status}] ${typeof msg === "string" ? msg : res.statusText}`);
      }
      if (text) throw new Error(`[${res.status}] ${text}`);
      throw new Error(`[${res.status}] ${res.statusText}`);
    }

    return data as T;
  } catch (error) {
    // Check if network error and offline
    if (isNetworkError(error)) {
      const online = await isOnline();
      if (!online) {
        throw new Error("OFFLINE_NO_MULTIPART");
      }
    }
    throw error;
  }
}

async function request<T>(path: string, init: RequestInit, options?: { skipQueue?: boolean }): Promise<T> {
  const token = await getToken();
  const headers: Record<string, string> = {
    ...(typeof init.headers === "object" && init.headers ? (init.headers as Record<string, string>) : {}),
  };
  headers["content-type"] = headers["content-type"] || "application/json";
  if (token) headers.authorization = `Bearer ${token}`;

  try {
    const res = await fetch(`${apiBaseUrl()}${path}`, { ...init, headers });
    const text = await res.text();
    let data: unknown = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        // The server might return HTML for 404/500 pages.
        data = { raw: text };
      }
    }
    if (!res.ok) {
      if (data && typeof data === "object" && "error" in data) {
        const msg = (data as { error?: unknown }).error;
        const text = typeof msg === "string" && msg.trim() ? msg : res.statusText;
        throw new Error(`[${res.status}] ${text}`);
      }
      throw new Error(
        `[${res.status}] ${typeof res.statusText === "string" ? res.statusText : "Request failed"}`,
      );
    }
    return data as T;
  } catch (error) {
    if (isNetworkError(error) && !options?.skipQueue) {
      const online = await isOnline();
      if (!online && init.method && init.method !== "GET") {
        await queueRequest(
          init.method as "POST" | "PATCH" | "DELETE",
          path,
          init.body ? JSON.parse(init.body as string) : undefined,
        );
        throw new Error("OFFLINE_QUEUED");
      }
      const base = apiBaseUrl();
      const hint =
        base.includes("localhost") || base.includes("127.0.0.1")
          ? " Set EXPO_PUBLIC_API_BASE_URL in mobile/.env to http://YOUR_PC_IP:8080 (run npm run setup:api), then restart Expo."
          : " Start the web server (npm run dev in /web) and ensure your phone is on the same Wi‑Fi.";
      throw new Error(`Cannot reach API at ${base}.${hint}`);
    }
    throw error;
  }
}

export function apiGet<T>(path: string) {
  return request<T>(path, { method: "GET" });
}

export function apiPost<T>(path: string, body?: unknown, options?: { skipQueue?: boolean }) {
  return request<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }, options);
}

export function apiPatch<T>(path: string, body?: unknown, options?: { skipQueue?: boolean }) {
  return request<T>(path, { method: "PATCH", body: body === undefined ? undefined : JSON.stringify(body) }, options);
}

export function apiDelete<T>(path: string, options?: { skipQueue?: boolean }) {
  return request<T>(path, { method: "DELETE" }, options);
}
