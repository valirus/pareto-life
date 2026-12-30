import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { ApiError, apiRequest, clearToken, getToken, setToken } from "../api/client";
import type { TokenResponse, User } from "../api/types";

type AuthStatus = "loading" | "anon" | "authed" | "offline";

interface AuthContextValue {
  status: AuthStatus;
  user: User | null;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(() => (getToken() ? "loading" : "anon"));
  const [user, setUser] = useState<User | null>(null);

  const loadMe = useCallback(async () => {
    const me = await apiRequest<User>("/api/auth/me");
    setUser(me);
    setStatus("authed");
  }, []);

  useEffect(() => {
    if (!getToken()) {
      setStatus("anon");
      return;
    }
    let cancelled = false;
    loadMe()
      .catch((err) => {
        if (cancelled) return;
        if (!(err instanceof ApiError && err.status === 401)) {
          setStatus("offline");
          return;
        }
        clearToken();
        setUser(null);
        setStatus("anon");
      });
    return () => {
      cancelled = true;
    };
  }, [loadMe]);

  useEffect(() => {
    const onUnauthorized = () => {
      clearToken();
      setUser(null);
      setStatus("anon");
    };
    window.addEventListener("pareto:unauthorized", onUnauthorized);
    return () => window.removeEventListener("pareto:unauthorized", onUnauthorized);
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const token = await apiRequest<TokenResponse>("/api/auth/login", {
        method: "POST",
        body: { email, password },
        auth: false,
      });
      setToken(token.access_token);
      await loadMe();
    },
    [loadMe],
  );

  const register = useCallback(
    async (email: string, password: string) => {
      await apiRequest<User>("/api/auth/register", {
        method: "POST",
        body: { email, password },
        auth: false,
      });
      await login(email, password);
    },
    [login],
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest("/api/auth/logout", { method: "POST" });
    } catch {
      /* local logout still proceeds */
    }
    clearToken();
    setUser(null);
    setStatus("anon");
  }, []);

  const value = useMemo(
    () => ({ status, user, login, register, logout }),
    [status, user, login, register, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
