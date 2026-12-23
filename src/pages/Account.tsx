import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { KeyRound, Palette, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { ROLE_DESCRIPTIONS, ROLE_LABELS } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { Button, Card, CardHeader, Field, Input, PageHeader } from "@/components/ui";
import { ACCENTS, useSession, useTheme, type Accent, type ThemeMode } from "@/app/providers";

export default function AccountPage() {
  const { session, setSession } = useSession();
  const { mode, setMode, accent, setAccent } = useTheme();

  const [current, setCurrent] = React.useState("");
  const [next, setNext] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const change = useMutation({
    mutationFn: () => api.changePassword(current, next),
    onSuccess: (updated) => {
      setSession(updated);
      toast.success("Password changed.");
      setCurrent("");
      setNext("");
      setConfirm("");
      setError(null);
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Could not change password."),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (next.length < 6) {
      setError("New password must be at least 6 characters.");
      return;
    }
    if (next !== confirm) {
      setError("The two new passwords do not match.");
      return;
    }
    setError(null);
    change.mutate();
  };

  return (
    <div className="mx-auto max-w-3xl p-5">
      <PageHeader title="My account" description="Your sign-in details and how the app looks." />

      <div className="space-y-3">
        <Card>
          <CardHeader title="Who you are" />
          <div className="grid grid-cols-2 gap-4 p-4 text-[13px]">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-[var(--text-subtle)]">Name</p>
              <p className="mt-0.5">{session?.full_name}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wide text-[var(--text-subtle)]">
                Username
              </p>
              <p className="mt-0.5">{session?.username}</p>
            </div>
            <div className="col-span-2">
              <p className="flex items-center gap-1 text-[11px] uppercase tracking-wide text-[var(--text-subtle)]">
                <ShieldCheck className="h-3 w-3" /> Role
              </p>
              <p className="mt-0.5 font-medium">{ROLE_LABELS[session?.role ?? ""] ?? session?.role}</p>
              <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                {ROLE_DESCRIPTIONS[session?.role ?? ""]}
              </p>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Appearance" subtitle="Saved on this computer only." />
          <div className="space-y-4 p-4">
            <div>
              <p className="mb-2 flex items-center gap-1.5 text-[13px] font-medium">
                <Palette className="h-3.5 w-3.5" /> Theme
              </p>
              <div className="flex gap-2">
                {(["light", "dark", "system"] as ThemeMode[]).map((m) => (
                  <button
                    key={m}
                    onClick={() => setMode(m)}
                    className={cn(
                      "rounded-lg border px-4 py-2 text-[13px] font-medium capitalize transition-colors",
                      mode === m
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "border-[var(--border-strong)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]",
                    )}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-2 text-[13px] font-medium">Accent colour</p>
              <div className="flex gap-2">
                {ACCENTS.map((a) => (
                  <button
                    key={a}
                    onClick={() => setAccent(a as Accent)}
                    aria-label={a}
                    className={cn(
                      "h-8 w-8 rounded-full border-2 transition-transform",
                      accent === a
                        ? "scale-110 border-[var(--text)]"
                        : "border-transparent hover:scale-105",
                    )}
                    style={{ background: accentSwatch(a) }}
                  />
                ))}
              </div>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Change password" />
          <form onSubmit={submit} className="space-y-3 p-4">
            <Field label="Current password" required>
              <Input
                type="password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                autoComplete="current-password"
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="New password" required>
                <Input
                  type="password"
                  value={next}
                  onChange={(e) => setNext(e.target.value)}
                  autoComplete="new-password"
                />
              </Field>
              <Field label="Confirm new password" required>
                <Input
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                />
              </Field>
            </div>
            {error && (
              <p className="rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-[13px] text-[var(--danger)]">
                {error}
              </p>
            )}
            <Button type="submit" variant="primary" loading={change.isPending}>
              <KeyRound className="h-4 w-4" /> Change password
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}

function accentSwatch(accent: string): string {
  const map: Record<string, string> = {
    blue: "oklch(54% 0.19 258)",
    emerald: "oklch(56% 0.14 162)",
    violet: "oklch(55% 0.2 295)",
    amber: "oklch(64% 0.16 65)",
    rose: "oklch(58% 0.19 15)",
    teal: "oklch(56% 0.12 195)",
  };
  return map[accent] ?? map.blue;
}
