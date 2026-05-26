import { useEffect, useState, useCallback } from "react";
import { View, Text, StyleSheet } from "react-native";
import NetInfo, { NetInfoState } from "@react-native-community/netinfo";
import { getQueueLength, processQueue, isOnline, clearQueue } from "../lib/offline-queue";
import { getToken, apiBaseUrl } from "../lib/api";

export function useNetworkStatus(enabled: boolean) {
  const [isConnected, setIsConnected] = useState(true);
  const [queueLength, setQueueLength] = useState(0);

  const refreshQueueLength = useCallback(async () => {
    if (!enabled) {
      setQueueLength(0);
      return;
    }
    setQueueLength(await getQueueLength());
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      setQueueLength(0);
      return;
    }

    void refreshQueueLength();
    isOnline().then(setIsConnected);

    const unsubscribe = NetInfo.addEventListener((state: NetInfoState) => {
      setIsConnected(state.isConnected === true && state.isInternetReachable !== false);
    });

    const interval = setInterval(() => {
      void refreshQueueLength();
    }, 5000);

    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  }, [enabled, refreshQueueLength]);

  return { isConnected, queueLength, hasPendingActions: enabled && queueLength > 0, refreshQueueLength };
}

type SyncIndicatorProps = {
  /** Only show / process sync when the user is signed in */
  enabled?: boolean;
};

export function SyncIndicator({ enabled = false }: SyncIndicatorProps) {
  const { isConnected, queueLength, hasPendingActions, refreshQueueLength } = useNetworkStatus(enabled);
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState("");
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    if (!enabled || !isConnected || !hasPendingActions || processing) return;

    let cancelled = false;
    setProcessing(true);

    void (async () => {
      try {
        const token = await getToken();
        if (!token) {
          await clearQueue();
          return;
        }

        const result = await processQueue(async (path: string, init: RequestInit) => {
          const baseUrl = apiBaseUrl();
          const headers: Record<string, string> = {
            ...(typeof init.headers === "object" && init.headers
              ? (init.headers as Record<string, string>)
              : {}),
          };
          headers.authorization = `Bearer ${token}`;

          const res = await fetch(`${baseUrl}${path}`, { ...init, headers });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        });

        if (cancelled) return;

        if (result.success > 0) {
          setToastMessage(`Synced ${result.success} action${result.success === 1 ? "" : "s"}`);
          setShowToast(true);
          setTimeout(() => setShowToast(false), 3000);
        }
      } finally {
        if (!cancelled) {
          setProcessing(false);
          await refreshQueueLength();
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [enabled, isConnected, hasPendingActions, processing, refreshQueueLength]);

  if (!enabled || (isConnected && !hasPendingActions)) {
    return null;
  }

  return (
    <>
      <View style={[styles.statusBar, !isConnected ? styles.offlineBar : styles.syncingBar]}>
        <Text style={styles.statusText}>
          {!isConnected
            ? "You're offline"
            : `Syncing ${queueLength} pending action${queueLength === 1 ? "" : "s"}...`}
        </Text>
      </View>

      {showToast ? (
        <View style={styles.toast}>
          <Text style={styles.toastText}>{toastMessage}</Text>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  statusBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingVertical: 8,
    zIndex: 1000,
  },
  offlineBar: {
    backgroundColor: "rgba(239,68,68,0.9)",
  },
  syncingBar: {
    backgroundColor: "rgba(245,158,11,0.9)",
  },
  statusText: {
    color: "white",
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
  },
  toast: {
    position: "absolute",
    bottom: 20,
    right: 20,
    backgroundColor: "rgba(16,185,129,0.9)",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    zIndex: 1000,
  },
  toastText: {
    color: "white",
    fontSize: 12,
    fontWeight: "700",
  },
});
