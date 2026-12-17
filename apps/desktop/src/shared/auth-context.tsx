import { createContext, useContext, useMemo, useState, type ReactElement, type ReactNode } from "react";

export interface LoggedInStaff {
  userId: string;
  displayName: string;
  roleKey: string;
}

export interface AuthState {
  staff: LoggedInStaff;
  /** Null when login happened offline (P1-27b's local PIN check) — there's
   * no server round-trip in that path, so no JWT to hand back either.
   * Anything gated by a real permission (not just "this device is
   * paired") simply isn't callable until the terminal's back online and
   * logs in again — the same "an online-only feature degrades, a sale
   * never does" split rule 14 already draws everywhere else. */
  accessToken: string | null;
}

interface AuthContextValue {
  auth: AuthState | null;
  login: (state: AuthState) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** `initialAuth` exists only so tests can seed a logged-in state without a
 * real StaffLoginGate flow — every real call site omits it and gets the
 * same "nobody logged in yet" default as before. */
export function AuthProvider({ children, initialAuth = null }: { children: ReactNode; initialAuth?: AuthState | null }): ReactElement {
  const [auth, setAuth] = useState<AuthState | null>(initialAuth);
  const value = useMemo<AuthContextValue>(() => ({ auth, login: setAuth, logout: () => setAuth(null) }), [auth]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Throws outside an AuthProvider — every window that needs staff login wraps its whole tree in one, same as QueryClientProvider. */
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth: no AuthProvider in the tree above this component");
  return context;
}
