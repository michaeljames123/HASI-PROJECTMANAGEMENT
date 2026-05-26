"use client";

import { useRef, useState } from "react";

function GoogleMark() {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-sm font-bold text-[#4285F4]">
      G
    </span>
  );
}

type Props = {
  disabled?: boolean;
  loadingLabel?: string;
  label?: string;
  onSignIn: () => Promise<void>;
};

/** White "Continue with Google" button — matches mobile / design reference */
export function GoogleSignInButton({
  disabled = false,
  loadingLabel = "Signing in with Google...",
  label = "Continue with Google",
  onSignIn,
}: Props) {
  const [loading, setLoading] = useState(false);
  const busyRef = useRef(false);

  async function handleClick() {
    if (disabled || loading || busyRef.current) return;
    busyRef.current = true;
    setLoading(true);
    try {
      await onSignIn();
    } finally {
      setLoading(false);
      busyRef.current = false;
    }
  }

  return (
    <>
      <div className="relative my-6">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-white/10" />
        </div>
        <div className="relative flex justify-center">
          <span className="bg-[#191922] px-4 text-sm text-white/40">or</span>
        </div>
      </div>

      <button
        type="button"
        disabled={disabled || loading}
        onClick={() => void handleClick()}
        className="flex w-full min-h-[52px] items-center justify-center gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3.5 text-[15px] font-semibold text-gray-900 shadow-md ring-1 ring-black/5 transition-all hover:bg-gray-50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
        suppressHydrationWarning
      >
        {loading ? (
          <>
            <svg className="h-4 w-4 animate-spin text-gray-600" viewBox="0 0 24 24">
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
                fill="none"
              />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
              />
            </svg>
            {loadingLabel}
          </>
        ) : (
          <>
            <GoogleMark />
            {label}
          </>
        )}
      </button>
    </>
  );
}
