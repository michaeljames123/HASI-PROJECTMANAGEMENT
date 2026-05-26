import { AppState, type AppStateStatus, Platform } from "react-native";
import { FirebaseError } from "firebase/app";
import { GoogleAuthProvider, signInWithCredential, signInWithPopup, signOut } from "firebase/auth";
import Constants from "expo-constants";
import { auth, isFirebaseReady } from "./firebase";
import { FIREBASE_GOOGLE_AUTH_URL, GOOGLE_WEB_CLIENT_ID } from "./firebase-config";

const isWeb = Platform.OS === "web";

type GoogleSignInModule = typeof import("@react-native-google-signin/google-signin");

let googleModule: GoogleSignInModule | null = null;
let configureDone: Promise<void> | null = null;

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

async function loadGoogleModule(): Promise<GoogleSignInModule> {
  if (!googleModule) {
    googleModule = await import("@react-native-google-signin/google-signin");
  }
  if (!configureDone) {
    configureDone = (async () => {
      googleModule!.GoogleSignin.configure({
        webClientId: getWebClientId(),
        offlineAccess: false,
      });
      if (Platform.OS === "android") {
        await googleModule!.GoogleSignin.hasPlayServices({
          showPlayServicesUpdateDialog: true,
        });
      }
    })();
  }
  await configureDone;
  return googleModule;
}

/** Clears stuck native / Firebase sessions after cancel or timeout. */
export async function resetGoogleSignIn(): Promise<void> {
  try {
    if (!isWeb) {
      const { GoogleSignin } = await loadGoogleModule();
      await GoogleSignin.signOut();
    }
  } catch {
    // ignore
  }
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
    msg.includes("sign_in_cancelled")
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
  if (msg.includes("DEVELOPER_ERROR") || msg.includes("10:")) {
    return "Add your app SHA-1 in Firebase (Android app com.company.task1).";
  }
  return msg.replace(/^Firebase:\s*/i, "").replace(/^Error\s*\([^)]+\)\.?\s*/i, "");
}

const RESUME_CANCEL_MS = 320;
const HARD_TIMEOUT_MS = 90_000;

/**
 * Rejects quickly when the user dismisses Google UI and the native promise hangs.
 */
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
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  const credential = await raceSignInOperation(() => signInWithPopup(auth!, provider));
  const idToken = await credential.user.getIdToken();
  if (!idToken) {
    throw new Error("Could not get Firebase ID token");
  }
  return idToken;
}

async function signInWithGoogleNativeSdk(): Promise<string> {
  if (!auth) {
    throw new Error("Firebase is not configured");
  }

  const { GoogleSignin, isCancelledResponse, statusCodes, isErrorWithCode } =
    await loadGoogleModule();

  let response;
  try {
    response = await raceSignInOperation(() => GoogleSignin.signIn());
  } catch (err) {
    if (
      isErrorWithCode(err) &&
      (err.code === statusCodes.SIGN_IN_CANCELLED || err.code === statusCodes.IN_PROGRESS)
    ) {
      throw GOOGLE_SIGN_IN_CANCELLED;
    }
    throw err;
  }

  if (isCancelledResponse(response)) {
    throw GOOGLE_SIGN_IN_CANCELLED;
  }

  const idToken = response.data.idToken;
  if (!idToken) {
    throw new Error("Google sign-in did not return an ID token");
  }

  const credential = GoogleAuthProvider.credential(idToken);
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
    return await signInWithGoogleNativeSdk();
  } catch (err) {
    if (isGoogleSignInCancelled(err)) {
      await resetGoogleSignIn();
    }
    throw err;
  }
}

/** Call once at app startup so the first tap is not slow. */
export function preloadGoogleSignIn(): void {
  if (isWeb || !isFirebaseReady) return;
  void loadGoogleModule().catch(() => {});
}
