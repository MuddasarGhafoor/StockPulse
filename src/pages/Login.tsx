import * as React from "react";
import { LogIn } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { Button, Card, Field, Input } from "@/components/ui";
import { RecoveryCodeDialog } from "@/components/RecoveryCodeDialog";
import type { Session } from "@/lib/types";
import { useSession } from "@/app/providers";

export default function LoginPage() {
  const { status, setSession } = useSession();
  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [recovering, setRecovering] = React.useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError("Enter your username and password.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const session = await api.login(username.trim(), password);
      setSession(session);
      toast.success(`Welcome back, ${session.full_name.split(" ")[0]}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in.");
      setPassword("");
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full items-center justify-center bg-[var(--bg)] p-6">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-text)]">
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 14h4l2-6 3 10 2.5-6H21" />
            </svg>
          </div>
          <h1 className="text-xl font-semibold tracking-tight">
            {status?.shop_name ?? "StockPulse"}
          </h1>
          <p className="mt-1 text-[13px] text-[var(--text-muted)]">
            {recovering ? "Choose a new owner password" : "Sign in to continue"}
          </p>
        </div>

        {recovering && <RecoverForm onBack={() => setRecovering(false)} />}
        <Card className={recovering ? "hidden" : "p-6"}>
          <form onSubmit={submit} className="space-y-4">
            <Field label="Username">
              <Input
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoCapitalize="none"
                autoComplete="username"
              />
            </Field>
            <Field label="Password">
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            </Field>

            {error && (
              <p className="rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-[13px] text-[var(--danger)]">
                {error}
              </p>
            )}

            <Button type="submit" variant="primary" className="w-full" size="lg" loading={busy}>
              <LogIn className="h-4 w-4" /> Sign in
            </Button>
            <button
              type="button"
              className="w-full text-center text-[12px] text-[var(--accent)] hover:underline"
              onClick={() => setRecovering(true)}
            >
              Forgot password?
            </button>
          </form>
        </Card>

        <p className="mt-4 text-center text-[11px] text-[var(--text-subtle)]">
          Your shop data is encrypted on this computer.
        </p>
      </div>
    </div>
  );
}

function RecoverForm({ onBack }: { onBack: () => void }) {
  const { setSession } = useSession();
  const [code, setCode] = React.useState("");
  const [next, setNext] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState<{ session: Session; new_code: string } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next !== confirm) {
      setError("The two new passwords do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setDone(await api.recoverOwner(code, next));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not change the password.");
      setBusy(false);
    }
  };

  return (
    <Card className="p-6">
      <form onSubmit={submit} className="space-y-4">
        <p className="rounded-lg bg-[var(--info-soft)] px-3 py-2 text-[12px] text-[var(--info)]">
          Staff do not need this: the shop owner can set a new password for them.
        </p>
        <Field label="Recovery code" hint="From the paper you kept when the shop was set up.">
          <Input
            autoFocus
            className="font-mono uppercase"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"
            autoComplete="off"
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
          disabled={!code.trim() || !next || !confirm}
        >
          Set password and sign in
        </Button>
        <Button type="button" variant="ghost" className="w-full" onClick={onBack}>
          Back to sign in
        </Button>
      </form>
      {done && (
        <RecoveryCodeDialog code={done.new_code} onDone={() => setSession(done.session)} />
      )}
    </Card>
  );
}
