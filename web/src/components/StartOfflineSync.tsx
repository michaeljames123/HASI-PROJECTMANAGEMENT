"use client";

import { useEffect } from "react";

export function StartOfflineSync() {
  useEffect(() => {
    let cleanup: (() => void) | undefined;
    import("@/lib/offline-queue").then((queue) => {
      cleanup = queue.startAutoSync(5000);
    });
    return () => cleanup?.();
  }, []);

  return null;
}
