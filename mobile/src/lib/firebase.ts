import { initializeApp, getApps, type FirebaseApp } from "firebase/app";
import type { Auth } from "firebase/auth";
import Constants from "expo-constants";
import { FIREBASE_CONFIG } from "./firebase-config";
import { createAuth } from "./firebase-auth";

type FirebaseExtra = {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  measurementId?: string;
};

const fromExpo = (Constants.expoConfig?.extra?.firebase ?? {}) as FirebaseExtra;

const firebaseConfig = {
  apiKey: fromExpo.apiKey || FIREBASE_CONFIG.apiKey,
  authDomain: fromExpo.authDomain || FIREBASE_CONFIG.authDomain,
  projectId: fromExpo.projectId || FIREBASE_CONFIG.projectId,
  storageBucket: fromExpo.storageBucket || FIREBASE_CONFIG.storageBucket,
  messagingSenderId: fromExpo.messagingSenderId || FIREBASE_CONFIG.messagingSenderId,
  appId: fromExpo.appId || FIREBASE_CONFIG.appId,
  measurementId: fromExpo.measurementId || FIREBASE_CONFIG.measurementId,
};

export const isFirebaseReady = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId);

let _app: FirebaseApp | null = null;
let _auth: Auth | null = null;

if (isFirebaseReady) {
  _app = getApps().length ? getApps()[0]! : initializeApp(firebaseConfig);
  try {
    _auth = createAuth(_app);
  } catch {
    _auth = null;
  }
}

export const app: FirebaseApp | null = _app;
export const auth: Auth | null = _auth;
