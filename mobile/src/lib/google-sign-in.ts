import { AppState, type AppStateStatus, Platform } from "react-native";
import * as Application from "expo-application";
import { FirebaseError } from "firebase/app";
import { GoogleAuthProvider, signInWithCredential, signOut } from "firebase/auth";
import Constants from "expo-constants";
import * as WebBrowser from "expo-web-browser";
import {
  AuthRequest,
  exchangeCodeAsync,
  makeRedirectUri,
  ResponseType,
} from "expo-auth-session";
import { discovery as googleDiscovery } from "expo-auth-session/providers/google";
import { auth, isFirebaseReady } from "./firebase";
import { FIREBASE_GOOGLE_AUTH_URL, GOOGLE_WEB_CLIENT_ID } from "./firebase-config";

WebBrowser.maybeCompleteAuthSession();

const isWeb = Platform.OS === "web";

const GOOGLE_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/userinfo.email",
];

export class GoogleSignInCancelledError extends Error {
  constructor() {
    super("Google sign-in was cancelled");
    this.name = "GoogleSignInCancelledError";
  }
}

export const GOOGLE_SIGN_IN_CANCELLED = new GoogleSignInCancelledError();

function getWebClientId(): string {
  const id =
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ||
    (Constants.expoConfig?.extra as { googleWebClientId?: string } | undefined)?.googleWebClientId;
  return (id?.trim() || GOOGLE_WEB_CLIENT_ID).trim();
}

/** Clears stuck Firebase sessions after cancel or timeout. */
export async function resetGoogleSignIn(): Promise<void> {
  try {
    if (auth?.currentUser) {
      await signOut(auth);
    }
  } catch {
    // ignore
  }
}

export function isGoogleSignInConfigured(): boolean {
  return isFirebaseReady;
}

export function isGoogleSignInAvailable(): boolean {
  return isFirebaseReady && auth !== null;
}

export function isGoogleSignInCancelled(error: unknown): boolean {
  if (error === GOOGLE_SIGN_IN_CANCELLED || error instanceof GoogleSignInCancelledError) {
    return true;
  }
  if (error instanceof FirebaseError) {
    const code = error.code;
    return (
      code === "auth/popup-closed-by-user" ||
      code === "auth/cancelled-popup-request" ||
      code === "auth/user-cancelled"
    );
  }
  const code = (error as { code?: string })?.code;
  if (
    code === "SIGN_IN_CANCELLED" ||
    code === "auth/popup-closed-by-user" ||
    code === "IN_PROGRESS"
  ) {
    return true;
  }
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    msg.includes("sign-in was cancelled") ||
    msg.includes("popup-closed") ||
    msg.includes("popup closed") ||
    msg.includes("sign_in_cancelled") ||
    msg.includes("dismiss") ||
    msg.includes("cancel")
  );
}

export function formatGoogleSignInError(error: unknown): string {
  if (isGoogleSignInCancelled(error)) return "";
  const msg = error instanceof Error ? error.message : String(error);
  if (msg.includes("not-implemented method on web platform")) {
    return "Reload the app (npm start -- --clear) — web uses Firebase Google sign-in.";
  }
  if (msg.includes("configuration-not-found")) {
    return `Enable Google in Firebase Console → Authentication → Google → Enable. ${FIREBASE_GOOGLE_AUTH_URL}`;
  }
  if (msg.includes("redirect_uri_mismatch") || msg.includes("redirect uri")) {
    const redirectUri = makeRedirectUri({
      scheme: "taskmanagement",
      native: `${Application.applicationId}:/oauthredirect`,
    });
    return `Add this redirect URI in Google Cloud Console (OAuth client): ${redirectUri}`;
  }
  if (msg.includes("DEVELOPER_ERROR") || msg.includes("10:")) {
    return "Add your app SHA-1 in Firebase (Android app com.company.task1).";
  }
  return msg.replace(/^Firebase:\s*/i, "").replace(/^Error\s*\([^)]+\)\.?\s*/i, "");
}

const RESUME_CANCEL_MS = 320;
const HARD_TIMEOUT_MS = 90_000;

function raceSignInOperation<T>(operation: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    let leftApp = false;
    let watch = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      subscription.remove();
      clearTimeout(debounce);
      clearTimeout(hardTimeout);
      clearTimeout(watchStart);
      fn();
    };

    const hardTimeout = setTimeout(() => {
      finish(() => reject(GOOGLE_SIGN_IN_CANCELLED));
    }, HARD_TIMEOUT_MS);

    const onAppStateChange = (state: AppStateStatus) => {
      if (!watch) return;
      if (state === "inactive" || state === "background") {
        leftApp = true;
        return;
      }
      if (state !== "active" || !leftApp) return;
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        if (!settled) finish(() => reject(GOOGLE_SIGN_IN_CANCELLED));
      }, RESUME_CANCEL_MS);
    };

    const subscription = AppState.addEventListener("change", onAppStateChange);
    const watchStart = setTimeout(() => {
      watch = true;
    }, 200);

    operation()
      .then((value) => finish(() => resolve(value)))
      .catch((err) => finish(() => reject(err)));
  });
}

async function signInWithGoogleWeb(): Promise<string> {
  if (!auth) {
    throw new Error("Firebase is not configured");
  }
  const { signInWithPopup } = await import("firebase/auth");
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  const credential = await raceSignInOperation(() => signInWithPopup(auth!, provider));
  const idToken = await credential.user.getIdToken();
  if (!idToken) {
    throw new Error("Could not get Firebase ID token");
  }
  return idToken;
}

/** Google OAuth via expo-auth-session (works in Expo Go 54 and dev builds). */
async function signInWithGoogleExpoAuth(): Promise<string> {
  if (!auth) {
    throw new Error("Firebase is not configured");
  }

  const clientId = getWebClientId();
  const redirectUri = makeRedirectUri({
    scheme: "taskmanagement",
    native: `${Application.applicationId}:/oauthredirect`,
  });

  const request = new AuthRequest({
    clientId,
    redirectUri,
    responseType: ResponseType.Code,
    scopes: GOOGLE_SCOPES,
    extraParams: { access_type: "offline", prompt: "select_account" },
  });

  const result = await raceSignInOperation(async () => {
    await request.makeAuthUrlAsync(googleDiscovery);
    return request.promptAsync(googleDiscovery);
  });

  if (result.type === "cancel" || result.type === "dismiss") {
    throw GOOGLE_SIGN_IN_CANCELLED;
  }
  if (result.type !== "success" || !result.params.code) {
    throw new Error("Google sign-in failed");
  }

  const tokenResponse = await exchangeCodeAsync(
    {
      clientId,
      code: result.params.code,
      redirectUri,
      extraParams: {
        code_verifier: request.codeVerifier ?? "",
      },
    },
    googleDiscovery,
  );

  const googleIdToken = tokenResponse.idToken;
  if (!googleIdToken) {
    throw new Error("Google sign-in did not return an ID token");
  }

  const credential = GoogleAuthProvider.credential(googleIdToken);
  const userCred = await signInWithCredential(auth, credential);
  const firebaseIdToken = await userCred.user.getIdToken();
  if (!firebaseIdToken) {
    throw new Error("Could not get Firebase ID token");
  }
  return firebaseIdToken;
}

/** Google sign-in → Firebase ID token for /api/auth/google */
export async function signInWithGoogleNative(): Promise<string> {
  try {
    if (isWeb) {
      return await signInWithGoogleWeb();
    }
    return await signInWithGoogleExpoAuth();
  } catch (err) {
    if (isGoogleSignInCancelled(err)) {
      await resetGoogleSignIn();
    }
    throw err;
  }
}

/** Warm up auth session handling at startup. */
export function preloadGoogleSignIn(): void {
  WebBrowser.maybeCompleteAuthSession();
}
