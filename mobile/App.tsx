import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { LoginScreen } from "./src/screens/LoginScreen";
import { RegisterScreen } from "./src/screens/RegisterScreen";
import { apiGet, getToken, resolveApiBaseUrl, invalidateApiBaseUrl } from "./src/lib/api";
import { clearQueue } from "./src/lib/offline-queue";
import { SyncIndicator } from "./src/components/SyncIndicator";
import { ErrorBoundary } from "./src/components/ErrorBoundary";
import { AuthProvider } from "./src/context/AuthContext";
import { preloadGoogleSignIn } from "./src/lib/google-sign-in";

const Stack = createNativeStackNavigator();

type AppUser = {
  id: number;
  email: string;
  role: "admin" | "manager" | "user";
  department: string;
};

export default function App() {
  const [user, setUser] = useState<AppUser | null>(null);
  const [role, setRole] = useState<"admin" | "manager" | "user">("user");
  const [loading, setLoading] = useState(true);
  const [sessionTick, setSessionTick] = useState(0);

  const refreshSession = async () => {
    setSessionTick((x) => x + 1);
  };

  useEffect(() => {
    preloadGoogleSignIn();
    invalidateApiBaseUrl();
    void resolveApiBaseUrl(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const token = await getToken();
      if (cancelled) return;
      if (!token) {
        await clearQueue();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const refresh = async () => {
      try {
        const token = await getToken();
        if (!token) {
          if (cancelled) return;
          setUser(null);
          setRole("user");
          return;
        }
        const res = await apiGet<{ user: AppUser | null }>("/api/auth/me");
        if (cancelled) return;
        setUser(res.user);
        setRole(res.user?.role ?? "user");
      } catch {
        if (cancelled) return;
        setUser(null);
        setRole("user");
      } finally {
        if (cancelled) return;
        setLoading(false);
      }
    };

    const bootTimeout = setTimeout(() => {
      if (!cancelled) setLoading(false);
    }, 8000);

    void refresh();
    const id = setInterval(refresh, 5000);
    return () => {
      cancelled = true;
      clearInterval(id);
      clearTimeout(bootTimeout);
    };
  }, [sessionTick]);

  useEffect(() => {
    let cancelled = false;
    let last: string | null = null;
    const id = setInterval(async () => {
      const t = await getToken();
      if (cancelled) return;
      if (t !== last) {
        last = t;
        setSessionTick((x) => x + 1);
      }
    }, 1000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  if (loading) {
    return (
      <View style={styles.boot}>
        <ActivityIndicator size="large" color="#1a73e8" />
        <StatusBar style="light" />
      </View>
    );
  }

  return (
    <ErrorBoundary>
    <AuthProvider refreshSession={refreshSession}>
      <NavigationContainer>
        <StatusBar style="light" />
        {user ? (
          <>
            <SyncIndicator enabled />
            <Stack.Navigator screenOptions={{ headerShown: false }}>
            {role === "admin" || role === "manager" ? (
              <Stack.Screen
                name="Admin"
                getComponent={() => require("./src/screens/AdminScreen").AdminScreen}
              />
            ) : (
              <Stack.Screen
                name="Profile"
                getComponent={() => require("./src/screens/ProfileScreen").ProfileScreen}
              />
            )}
            </Stack.Navigator>
          </>
        ) : (
          <Stack.Navigator screenOptions={{ headerShown: false }}>
            <Stack.Screen name="Login" component={LoginScreen} />
            <Stack.Screen name="Register" component={RegisterScreen} />
          </Stack.Navigator>
        )}
      </NavigationContainer>
    </AuthProvider>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  boot: {
    flex: 1,
    backgroundColor: "#0f0f14",
    alignItems: "center",
    justifyContent: "center",
  },
});
