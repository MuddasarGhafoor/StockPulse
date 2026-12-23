import * as React from "react";
import { LogIn } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { Button, Card, Field, Input } from "@/components/ui";
import { useSession } from "@/app/providers";

export default function LoginPage() {
  const { status, setSession } = useSession();
  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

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
          <p className="mt-1 text-[13px] text-[var(--text-muted)]">Sign in to continue</p>
        </div>

        <Card className="p-6">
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
          </form>
        </Card>

        <p className="mt-4 text-center text-[11px] text-[var(--text-subtle)]">
          Your shop data is encrypted on this computer.
        </p>
      </div>
    </div>
  );
}
