import { FirebaseError } from "firebase/app";
import { GoogleAuthProvider, signInWithPopup, type UserCredential } from "firebase/auth";
import { auth, isFirebaseReady } from "@/lib/firebase";

const FIREBASE_AUTH_URL =
  "https://console.firebase.google.com/project/task-1-f6127/authentication/providers";

const POPUP_CANCELLED = new FirebaseError(
  "auth/popup-closed-by-user",
  "Sign-in was cancelled.",
);

export function isGoogleSignInAvailable(): boolean {
  return isFirebaseReady && auth !== null;
}

export function isGoogleSignInCancelled(error: unknown): boolean {
  if (error === POPUP_CANCELLED) return true;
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
    code === "auth/popup-closed-by-user" ||
    code === "auth/cancelled-popup-request" ||
    code === "auth/user-cancelled"
  ) {
    return true;
  }
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    msg.includes("popup-closed") ||
    msg.includes("popup closed") ||
    msg.includes("sign-in was cancelled") ||
    msg.includes("sign-in popup was closed")
  );
}

export function formatGoogleSignInError(error: unknown): string {
  if (isGoogleSignInCancelled(error)) return "";
  const msg = error instanceof Error ? error.message : String(error);
  if (msg.includes("configuration-not-found")) {
    return `Enable Google sign-in in Firebase Console (Authentication → Google → Enable). ${FIREBASE_AUTH_URL}`;
  }
  return msg.replace(/^Firebase:\s*/i, "").replace(/^Error\s*\([^)]+\)\.?\s*/i, "");
}

/** Rejects if the user closes the popup before Firebase settles. */
function watchPopupClosedByUser(): { promise: Promise<never>; cleanup: () => void } {
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let attachDelay: ReturnType<typeof setTimeout> | undefined;
  let onFocusHandler: (() => void) | null = null;

  const cleanup = () => {
    clearTimeout(debounce);
    clearTimeout(attachDelay);
    if (onFocusHandler) {
      window.removeEventListener("focus", onFocusHandler);
      onFocusHandler = null;
    }
  };

  const promise = new Promise<never>((_, reject) => {
    onFocusHandler = () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        cleanup();
        reject(POPUP_CANCELLED);
      }, 900);
    };
    attachDelay = setTimeout(() => {
      if (onFocusHandler) window.addEventListener("focus", onFocusHandler);
    }, 450);
  });

  return { promise, cleanup };
}

/** Opens Google popup and returns a Firebase ID token for the backend. */
export async function signInWithGooglePopup(): Promise<string> {
  if (!auth) {
    throw new Error("Google sign-in is not configured. Add Firebase environment variables.");
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  const { promise: closedByUser, cleanup } = watchPopupClosedByUser();
  const popupPromise = signInWithPopup(auth, provider).finally(cleanup);

  let credential: UserCredential;
  try {
    credential = await Promise.race([popupPromise, closedByUser]);
  } catch (err) {
    if (isGoogleSignInCancelled(err)) throw POPUP_CANCELLED;
    throw err;
  }

  const idToken = await credential.user.getIdToken();
  if (!idToken) throw new Error("Could not get sign-in token from Google.");
  return idToken;
}
