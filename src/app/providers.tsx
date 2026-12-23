import * as React from "react";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { AppStatus, Session, ShopSettings } from "@/lib/types";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Desktop app against a local database: refetching on focus is pointless
      // churn, and stale data is only ever a mutation away from being fixed.
      refetchOnWindowFocus: false,
      retry: false,
      staleTime: 30_000,
    },
  },
});

/* -------------------------------------------------------------------------- */
/* Theme                                                                       */
/* -------------------------------------------------------------------------- */

export type ThemeMode = "light" | "dark" | "system";
export const ACCENTS = ["blue", "emerald", "violet", "amber", "rose", "teal"] as const;
export type Accent = (typeof ACCENTS)[number];

interface ThemeContextValue {
  mode: ThemeMode;
  accent: Accent;
  setMode: (mode: ThemeMode) => void;
  setAccent: (accent: Accent) => void;
  resolved: "light" | "dark";
}

const ThemeContext = React.createContext<ThemeContextValue | null>(null);

function applyTheme(mode: ThemeMode, accent: Accent): "light" | "dark" {
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const dark = mode === "dark" || (mode === "system" && prefersDark);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.setAttribute("data-accent", accent);
  return dark ? "dark" : "light";
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = React.useState<ThemeMode>(
    () => (localStorage.getItem("sp.theme") as ThemeMode) || "system",
  );
  const [accent, setAccentState] = React.useState<Accent>(
    () => (localStorage.getItem("sp.accent") as Accent) || "blue",
  );
  const [resolved, setResolved] = React.useState<"light" | "dark">(() => applyTheme(mode, accent));

  React.useEffect(() => {
    setResolved(applyTheme(mode, accent));
  }, [mode, accent]);

  // Follow the OS while the user has chosen "system".
  React.useEffect(() => {
    if (mode !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setResolved(applyTheme("system", accent));
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [mode, accent]);

  const setMode = React.useCallback((next: ThemeMode) => {
    localStorage.setItem("sp.theme", next);
    setModeState(next);
  }, []);

  const setAccent = React.useCallback((next: Accent) => {
    localStorage.setItem("sp.accent", next);
    setAccentState(next);
  }, []);

  const value = React.useMemo(
    () => ({ mode, accent, setMode, setAccent, resolved }),
    [mode, accent, setMode, setAccent, resolved],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = React.useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside ThemeProvider");
  return ctx;
}

/* -------------------------------------------------------------------------- */
/* Session                                                                     */
/* -------------------------------------------------------------------------- */

interface SessionContextValue {
  status: AppStatus | null;
  session: Session | null;
  loading: boolean;
  error: unknown;
  refresh: () => Promise<void>;
  setSession: (session: Session | null) => void;
  can: (permission: string) => boolean;
}

const SessionContext = React.createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = React.useState<AppStatus | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);

  const refresh = React.useCallback(async () => {
    try {
      const next = await api.appStatus();
      setStatus(next);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const setSession = React.useCallback((session: Session | null) => {
    setStatus((prev) => (prev ? { ...prev, session } : prev));
  }, []);

  const can = React.useCallback(
    (permission: string) => status?.session?.permissions.includes(permission) ?? false,
    [status],
  );

  const value = React.useMemo(
    () => ({
      status,
      session: status?.session ?? null,
      loading,
      error,
      refresh,
      setSession,
      can,
    }),
    [status, loading, error, refresh, setSession, can],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = React.useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside SessionProvider");
  return ctx;
}

/** Shop settings, cached - read constantly for currency and print options. */
export function useSettings() {
  const { session } = useSession();
  return useQuery<ShopSettings>({
    queryKey: ["settings"],
    queryFn: api.getSettings,
    enabled: !!session,
    staleTime: 5 * 60_000,
  });
}

/** The currency symbol, with a safe default before settings have loaded. */
export function useCurrency(): string {
  const { data } = useSettings();
  return data?.currency_symbol ?? "Rs";
}

export function useInvalidate() {
  const client = useQueryClient();
  return React.useCallback(
    (...keys: string[]) => {
      for (const key of keys) {
        void client.invalidateQueries({ queryKey: [key] });
      }
    },
    [client],
  );
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <SessionProvider>{children}</SessionProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
