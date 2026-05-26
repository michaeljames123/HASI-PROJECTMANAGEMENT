import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { isNetworkError, queueRequest, isOnline } from "./offline-queue";
import {
  SHARED_API_BASE_URL,
  SHARED_API_HOSTS,
  SHARED_API_PORT,
  SHARED_LAN_API_URL,
} from "./api-config";

const TOKEN_KEY = "tm_token";
const API_BASE_CACHE_KEY = "tm_api_base_url_v3";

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

export function isApiUnauthorized(error: unknown): boolean {
  return error instanceof Error && /\[401\]/i.test(error.message);
}

const REQUEST_TIMEOUT_MS = 15_000;
const API_PROBE_TIMEOUT_MS = 5_000;

let resolvedBaseUrl: string | null = null;
let resolveInFlight: Promise<string> | null = null;

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function apiPort(): string {
  return (
    process.env.EXPO_PUBLIC_API_PORT ||
    (Constants.expoConfig?.extra as { apiPort?: string })?.apiPort ||
    SHARED_API_PORT ||
    "8080"
  );
}

function isLocalHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1";
}

function isPhysicalDevice(): boolean {
  return Platform.OS !== "web" && Constants.isDevice !== false;
}

function parseHostFromUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed.startsWith("http") ? trimmed : `http://${trimmed}`).hostname || null;
  } catch {
    const part = trimmed.replace(/^https?:\/\//, "").split("/")[0] ?? trimmed;
    return part.includes(":") ? part.split(":")[0]! : part;
  }
}

function buildBaseUrl(host: string): string {
  return `http://${host}:${apiPort()}`;
}

/** URLs to try — LAN first on a real phone (localhost does not work there). */
function getApiBaseUrlCandidates(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const addUrl = (url: string | null | undefined) => {
    if (!url?.trim()) return;
    const normalized = normalizeBaseUrl(url);
    if (seen.has(normalized)) return;
    seen.add(normalized);
    out.push(normalized);
  };

  const addHost = (host: string | null | undefined) => {
    if (!host?.trim()) return;
    addUrl(buildBaseUrl(host));
  };

  if (Platform.OS === "android" && Constants.isDevice === false) {
    return [buildBaseUrl("10.0.2.2")];
  }

  const envUrl = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
  const extraUrl = (Constants.expoConfig?.extra as { apiBaseUrl?: string } | undefined)?.apiBaseUrl?.trim();

  if (isPhysicalDevice()) {
    addUrl(envUrl);
    addUrl(SHARED_LAN_API_URL);
    addUrl(extraUrl);
    for (const h of SHARED_API_HOSTS) {
      if (!isLocalHost(h)) addHost(h);
    }
    addHost(parseHostFromUrl(Constants.expoGoConfig?.debuggerHost ?? ""));
  } else {
    addUrl(SHARED_API_BASE_URL);
    addHost("127.0.0.1");
    addHost("localhost");
    addUrl(envUrl);
    addUrl(SHARED_LAN_API_URL);
    for (const h of SHARED_API_HOSTS) addHost(h);
  }

  return out;
}

export function apiBaseUrl(): string {
  if (resolvedBaseUrl) return resolvedBaseUrl;

  const candidates = getApiBaseUrlCandidates();
  if (candidates[0]) return candidates[0];

  return `http://localhost:${apiPort()}`;
}

async function probeApiBase(baseUrl: string): Promise<boolean> {
  const url = `${normalizeBaseUrl(baseUrl)}/api/auth/me`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), API_PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: "GET", signal: controller.signal });
    return res.ok || res.status === 401 || res.status === 403;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export async function resolveApiBaseUrl(force = false): Promise<string> {
  if (!force && resolvedBaseUrl) return resolvedBaseUrl;
  if (!force && resolveInFlight) return resolveInFlight;

  resolveInFlight = (async () => {
    if (!force) {
      const cached = await AsyncStorage.getItem(API_BASE_CACHE_KEY);
      if (cached && (await probeApiBase(cached))) {
        resolvedBaseUrl = normalizeBaseUrl(cached);
        return resolvedBaseUrl;
      }
      await AsyncStorage.removeItem(API_BASE_CACHE_KEY);
    }

    for (const base of getApiBaseUrlCandidates()) {
      if (await probeApiBase(base)) {
        resolvedBaseUrl = base;
        await AsyncStorage.setItem(API_BASE_CACHE_KEY, resolvedBaseUrl);
        return resolvedBaseUrl;
      }
    }

    const fallback = getApiBaseUrlCandidates()[0] ?? `http://localhost:${apiPort()}`;
    resolvedBaseUrl = fallback;
    return resolvedBaseUrl;
  })();

  try {
    return await resolveInFlight;
  } finally {
    resolveInFlight = null;
  }
}

export function invalidateApiBaseUrl(): void {
  resolvedBaseUrl = null;
  void AsyncStorage.removeItem(API_BASE_CACHE_KEY);
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

export async function requestMultipart<T>(path: string, formData: FormData): Promise<T> {
  const token = await getToken();
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;

  const base = await resolveApiBaseUrl();

  const res = await fetchWithTimeout(`${base}${path}`, {
    method: "POST",
    headers,
    body: formData,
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
}

async function request<T>(path: string, init: RequestInit, options?: { skipQueue?: boolean }): Promise<T> {
  const token = await getToken();
  const headers: Record<string, string> = {
    ...(typeof init.headers === "object" && init.headers ? (init.headers as Record<string, string>) : {}),
  };
  headers["content-type"] = headers["content-type"] || "application/json";
  if (token) headers.authorization = `Bearer ${token}`;

  let base = await resolveApiBaseUrl();

  const doFetch = async (apiRoot: string) => {
    const res = await fetchWithTimeout(`${apiRoot}${path}`, { ...init, headers });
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
      if (data && typeof data === "object" && "error" in data) {
        const msg = (data as { error?: unknown }).error;
        const errText = typeof msg === "string" && msg.trim() ? msg : res.statusText;
        throw new Error(`[${res.status}] ${errText}`);
      }
      throw new Error(
        `[${res.status}] ${typeof res.statusText === "string" ? res.statusText : "Request failed"}`,
      );
    }
    return data as T;
  };

  try {
    return await doFetch(base);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`Request timed out. Is the web server running? (cd web && npm run dev)`);
    }

    if (isNetworkError(error) && !options?.skipQueue) {
      invalidateApiBaseUrl();
      const retried = await resolveApiBaseUrl(true);
      if (retried !== base) {
        base = retried;
        try {
          return await doFetch(base);
        } catch (retryErr) {
          error = retryErr;
        }
      }

      const online = await isOnline();
      const isAuthPath = path.startsWith("/api/auth/");
      if (!online && init.method && init.method !== "GET" && !isAuthPath) {
        await queueRequest(
          init.method as "POST" | "PATCH" | "DELETE",
          path,
          init.body ? JSON.parse(init.body as string) : undefined,
        );
        throw new Error("OFFLINE_QUEUED");
      }

      const hint = SHARED_LAN_API_URL || envUrlHint();
      throw new Error(
        `Cannot reach the API at ${base}. ` +
          `Start the website server: cd web && npm run dev (${hint}). ` +
          `Phone and PC must use the same Wi‑Fi. Then run npm run setup:api in mobile and restart Expo.`,
      );
    }
    throw error;
  }
}

function envUrlHint(): string {
  return process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || `http://YOUR_PC_IP:${apiPort()}`;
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
