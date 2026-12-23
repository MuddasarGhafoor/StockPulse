import * as React from "react";
import { onlineManager } from "@tanstack/react-query";
import { LockKeyhole, LogOut } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { Button, Field, Input } from "@/components/ui";
import { useInvalidate, useSession, useSettings } from "./providers";

/** Lock the app now. The page behind stays as it is. */
export function useLock() {
  const { session, setSession } = useSession();
  return React.useCallback(async () => {
    if (!session || session.locked) return;
    try {
      await api.lock();
      setSession({ ...session, locked: true });
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not lock the app.");
    }
  }, [session, setSession]);
}

/** Locks after the shop's chosen number of minutes without anyone touching it. */
export function useAutoLock() {
  const { data: settings } = useSettings();
  const lock = useLock();
  const minutes = settings?.auto_lock_minutes ?? 0;

  React.useEffect(() => {
    if (minutes <= 0) return;
    let last = Date.now();
    const touched = () => {
      last = Date.now();
    };
    const events = ["pointermove", "pointerdown", "keydown", "wheel"];
    events.forEach((name) => window.addEventListener(name, touched, { capture: true, passive: true }));
    // Checked by the clock, so time the computer spent asleep counts too.
    const timer = window.setInterval(() => {
      if (Date.now() - last >= minutes * 60_000) void lock();
    }, 5_000);
    return () => {
      events.forEach((name) => window.removeEventListener(name, touched, { capture: true }));
      window.clearInterval(timer);
    };
  }, [minutes, lock]);
}

/**
 * Covers everything while the app is locked. The page underneath keeps running
 * with its cart and half-filled forms, so unlocking continues where it stopped.
 * A native modal dialog also puts anything the page had open out of reach.
 */
export function LockScreen() {
  const { session, setSession } = useSession();
  const invalidate = useInvalidate();
  const ref = React.useRef<HTMLDialogElement>(null);
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    ref.current?.showModal();
    // The app refuses to load data while it is locked, so nothing should ask.
    onlineManager.setOnline(false);

    // Keys and clicks here must not reach shortcuts or close a dialog behind.
    const keep = (e: Event) => {
      e.stopPropagation();
      if (e instanceof KeyboardEvent && (/^(Escape|F\d+)$/.test(e.key) || e.ctrlKey || e.metaKey)) {
        const editing = /^[acvxz]$/i.test(e.key);
        if (!editing) e.preventDefault();
      }
    };
    window.addEventListener("keydown", keep, true);
    window.addEventListener("pointerdown", keep, true);
    return () => {
      window.removeEventListener("keydown", keep, true);
      window.removeEventListener("pointerdown", keep, true);
      onlineManager.setOnline(true);
    };
  }, []);

  const unlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setSession(await api.unlock(password));
      invalidate("notifications", "dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not unlock.");
      setPassword("");
      setBusy(false);
    }
  };

  const signOut = async () => {
    await api.logout();
    setSession(null);
  };

  return (
    <dialog
      ref={ref}
      aria-label="Locked"
      onCancel={(e) => e.preventDefault()}
      className="no-print pointer-events-auto m-0 h-full max-h-none w-full max-w-none bg-[var(--bg)] p-0 text-[var(--text)]"
    >
      <div className="flex h-full items-center justify-center p-6">
        <form onSubmit={unlock} className="w-full max-w-xs space-y-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <LockKeyhole className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">{session?.full_name}</h1>
            <p className="text-[13px] text-[var(--text-muted)]">
              Enter your password to continue where you left off.
            </p>
          </div>
          <Field label="Password" className="text-left" error={error ?? undefined}>
            <Input
              autoFocus
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
          </Field>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="w-full"
            loading={busy}
            disabled={!password}
          >
            Unlock
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={signOut}>
            <LogOut className="h-3.5 w-3.5" /> Sign out instead
          </Button>
        </form>
      </div>
    </dialog>
  );
}
