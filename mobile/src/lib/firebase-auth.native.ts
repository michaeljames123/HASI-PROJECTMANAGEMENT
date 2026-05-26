import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Auth } from "firebase/auth";
import type { FirebaseApp } from "firebase/app";

type RnAuthModule = {
  getAuth: (app: FirebaseApp) => Auth;
  initializeAuth: (
    app: FirebaseApp,
    deps: { persistence: unknown },
  ) => Auth;
  getReactNativePersistence: (storage: typeof AsyncStorage) => unknown;
};

// React Native Firebase Auth entry (resolved by metro.config.js for `firebase/auth`).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getAuth, getReactNativePersistence, initializeAuth } =
  require("@firebase/auth/dist/rn/index.js") as RnAuthModule;

export function createAuth(app: FirebaseApp): Auth {
  try {
    return initializeAuth(app, {
      persistence: getReactNativePersistence(AsyncStorage),
    });
  } catch (e: unknown) {
    const code = (e as { code?: string })?.code;
    if (code === "auth/already-initialized") {
      return getAuth(app);
    }
    throw e;
  }
}
