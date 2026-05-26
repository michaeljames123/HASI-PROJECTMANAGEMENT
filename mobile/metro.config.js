const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Firebase Auth must use the React Native entry (browser build crashes in Expo Go).
const firebaseAuthRn = path.resolve(
  __dirname,
  "node_modules/@firebase/auth/dist/rn/index.js",
);

const originalResolveRequest = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === "firebase/auth" && platform !== "web") {
    return { type: "sourceFile", filePath: firebaseAuthRn };
  }
  if (originalResolveRequest) {
    return originalResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
