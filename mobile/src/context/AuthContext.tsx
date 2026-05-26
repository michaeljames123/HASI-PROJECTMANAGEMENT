import { createContext, useContext, type ReactNode } from "react";

type AuthContextValue = {
  refreshSession: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
  refreshSession,
}: {
  children: ReactNode;
  refreshSession: () => void;
}) {
  return (
    <AuthContext.Provider value={{ refreshSession }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}
