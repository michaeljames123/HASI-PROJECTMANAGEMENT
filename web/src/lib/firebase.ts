import { initializeApp, getApps, type FirebaseApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";
import { getStorage, type FirebaseStorage } from "firebase/storage";
import { getFunctions, type Functions } from "firebase/functions";
import type { Analytics } from "firebase/analytics";
import { FIREBASE_CONFIG } from "./firebase-config";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || FIREBASE_CONFIG.apiKey,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || FIREBASE_CONFIG.authDomain,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || FIREBASE_CONFIG.projectId,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || FIREBASE_CONFIG.storageBucket,
  messagingSenderId:
    process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || FIREBASE_CONFIG.messagingSenderId,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || FIREBASE_CONFIG.appId,
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID || FIREBASE_CONFIG.measurementId,
};

export const isFirebaseReady: boolean = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId);

let _app: FirebaseApp | null = null;

if (isFirebaseReady) {
  _app = getApps().length ? getApps()[0]! : initializeApp(firebaseConfig);
}

export const app: FirebaseApp | null = _app;
export const auth: Auth | null = _app ? getAuth(_app) : null;
export const db: Firestore | null = _app ? getFirestore(_app) : null;
export const storage: FirebaseStorage | null = _app ? getStorage(_app) : null;
export const functions: Functions | null = _app ? getFunctions(_app) : null;

/** Analytics only works in the browser (not during SSR). */
export async function getAnalyticsClient(): Promise<Analytics | null> {
  if (typeof window === "undefined" || !_app) return null;
  const measurementId = firebaseConfig.measurementId;
  if (!measurementId) return null;
  const { getAnalytics, isSupported } = await import("firebase/analytics");
  const supported = await isSupported();
  if (!supported) return null;
  return getAnalytics(_app);
}
