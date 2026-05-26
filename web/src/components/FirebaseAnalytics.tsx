"use client";

import { useEffect } from "react";
import { getAnalyticsClient } from "@/lib/firebase";

/** Initializes Firebase Analytics once on the client. */
export function FirebaseAnalytics() {
  useEffect(() => {
    void getAnalyticsClient();
  }, []);
  return null;
}
