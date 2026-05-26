type FirebaseLookupUser = {
  email?: string;
  localId?: string;
  emailVerified?: boolean;
  displayName?: string;
  photoUrl?: string;
};

export type VerifiedGoogleUser = {
  email: string;
  firebaseUid: string;
  displayName: string | null;
  photoUrl: string | null;
};

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedGoogleUser> {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  if (!apiKey) {
    throw new Error("Firebase API key is not configured");
  }

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
    },
  );

  const data = (await res.json().catch(() => null)) as
    | { users?: FirebaseLookupUser[]; error?: { message?: string } }
    | null;

  if (!res.ok) {
    const msg = data?.error?.message || "Invalid Google sign-in token";
    throw new Error(msg);
  }

  const user = data?.users?.[0];
  const email = String(user?.email ?? "").trim().toLowerCase();
  if (!email || !user?.localId) {
    throw new Error("Google account did not return a valid email");
  }

  return {
    email,
    firebaseUid: user.localId,
    displayName: user.displayName?.trim() || null,
    photoUrl: user.photoUrl?.trim() || null,
  };
}
