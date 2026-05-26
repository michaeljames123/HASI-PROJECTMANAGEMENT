import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import {
  formatGoogleSignInError,
  isGoogleSignInCancelled,
  resetGoogleSignIn,
  signInWithGoogleNative,
} from "../lib/google-sign-in";
import { apiPost, setToken } from "../lib/api";

/** Force-reset UI if native Google sign-in never settles. */
const LOADING_SAFETY_MS = 12_000;

function GoogleIcon() {
  return (
    <View style={styles.googleIconWrap}>
      <Text style={styles.googleIconG}>G</Text>
    </View>
  );
}

type Props = {
  disabled?: boolean;
  label?: string;
  loadingLabel?: string;
  onError: (message: string | null) => void;
  onSuccess: () => void;
};

export function GoogleSignInButton({
  disabled = false,
  label = "Continue with Google",
  loadingLabel = "Signing in with Google...",
  onError,
  onSuccess,
}: Props) {
  const [loading, setLoading] = useState(false);
  const busyRef = useRef(false);
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const endLoading = () => {
    if (safetyTimerRef.current) {
      clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
    setLoading(false);
    busyRef.current = false;
  };

  useEffect(() => {
    return () => {
      if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current);
    };
  }, []);

  async function handlePress() {
    if (disabled || loading || busyRef.current) return;

    busyRef.current = true;
    setLoading(true);
    onError(null);

    safetyTimerRef.current = setTimeout(() => {
      void resetGoogleSignIn();
      endLoading();
    }, LOADING_SAFETY_MS);

    try {
      const idToken = await signInWithGoogleNative();
      const res = await apiPost<{ token: string }>("/api/auth/google", { idToken });
      await setToken(res.token);
      onSuccess();
    } catch (e: unknown) {
      await setToken(null);
      if (isGoogleSignInCancelled(e)) {
        onError(null);
        return;
      }
      const msg = formatGoogleSignInError(e);
      onError(msg || "Google sign-in failed");
    } finally {
      endLoading();
    }
  }

  return (
    <>
      <View style={styles.divider}>
        <View style={styles.dividerLine} />
        <Text style={styles.dividerText}>or</Text>
        <View style={styles.dividerLine} />
      </View>

      <Pressable
        style={({ pressed }) => [
          styles.googleButton,
          pressed && styles.googleButtonPressed,
          (loading || disabled) && styles.googleButtonDisabled,
        ]}
        disabled={loading || disabled}
        onPress={() => void handlePress()}
      >
        {loading ? (
          <View style={styles.buttonContent}>
            <ActivityIndicator color="#1f2937" size="small" />
            <Text style={styles.googleButtonText}>{loadingLabel}</Text>
          </View>
        ) : (
          <View style={styles.buttonContent}>
            <GoogleIcon />
            <Text style={styles.googleButtonText}>{label}</Text>
          </View>
        )}
      </Pressable>
    </>
  );
}

const styles = StyleSheet.create({
  divider: {
    flexDirection: "row",
    alignItems: "center",
    marginVertical: 16,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  dividerText: {
    color: "rgba(255,255,255,0.45)",
    fontSize: 12,
    marginHorizontal: 12,
  },
  googleButton: {
    marginBottom: 12,
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.25)",
    backgroundColor: "#ffffff",
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  googleButtonPressed: {
    opacity: 0.92,
    transform: [{ scale: 0.98 }],
  },
  googleButtonDisabled: {
    opacity: 0.55,
  },
  buttonContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  googleIconWrap: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "white",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(0,0,0,0.08)",
  },
  googleIconG: {
    fontSize: 15,
    fontWeight: "700",
    color: "#4285F4",
  },
  googleButtonText: {
    color: "#1f2937",
    fontWeight: "600",
    fontSize: 15,
  },
});
