import * as React from "react";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { Button, Card, Field, Input } from "@/components/ui";
import { useSession } from "@/app/providers";

/**
 * Shown when someone signs in with a password that was set for them. Nothing
 * else opens until they choose one that only they know.
 */
export default function NewPasswordPage() {
  const { session, setSession } = useSession();
  const [current, setCurrent] = React.useState("");
  const [next, setNext] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next !== confirm) {
      setError("The two new passwords do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setSession(await api.changePassword(current, next));
      toast.success("Your new password is set.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not change the password.");
      setBusy(false);
    }
  };

  const signOut = async () => {
    await api.logout();
    setSession(null);
  };

  return (
    <div className="flex h-full items-center justify-center bg-[var(--bg)] p-6">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <h1 className="text-xl font-semibold tracking-tight">Choose your own password</h1>
          <p className="mt-1 text-[13px] text-[var(--text-muted)]">
            {session?.full_name}, the password you signed in with was set by someone else.
          </p>
        </div>

        <Card className="p-6">
          <form onSubmit={submit} className="space-y-4">
            <Field label="Password you were given">
              <Input
                autoFocus
                type="password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                autoComplete="current-password"
              />
            </Field>
            <Field label="New password" hint="At least 6 characters.">
              <Input
                type="password"
                value={next}
                onChange={(e) => setNext(e.target.value)}
                autoComplete="new-password"
              />
            </Field>
            <Field label="Confirm new password">
              <Input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
              />
            </Field>

            {error && (
              <p className="rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-[13px] text-[var(--danger)]">
                {error}
              </p>
            )}

            <Button
              type="submit"
              variant="primary"
              className="w-full"
              size="lg"
              loading={busy}
              disabled={!current || !next || !confirm}
            >
              <KeyRound className="h-4 w-4" /> Set password
            </Button>
            <Button type="button" variant="ghost" className="w-full" onClick={signOut}>
              Sign out
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
