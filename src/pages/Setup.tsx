import * as React from "react";
import { ArrowLeft, ArrowRight, Check, Store, Upload, User, Users } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button, Card, Field, Input, Switch } from "@/components/ui";
import { RecoveryCodeDialog } from "@/components/RecoveryCodeDialog";
import { RestoreDialog } from "@/components/RestoreDialog";
import { useSession } from "@/app/providers";

const STEPS = [
  { id: 0, title: "Your shop", icon: Store },
  { id: 1, title: "Owner account", icon: User },
  { id: 2, title: "How you work", icon: Users },
];

export default function SetupPage() {
  const { refresh } = useSession();
  const [step, setStep] = React.useState(0);
  const [restoring, setRestoring] = React.useState(false);
  const [code, setCode] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const [form, setForm] = React.useState({
    shop_name: "",
    address: "",
    city: "",
    phone: "",
    email: "",
    owner_full_name: "",
    owner_username: "",
    owner_password: "",
    confirm_password: "",
    employees_enabled: false,
  });

  const set = (key: keyof typeof form, value: string | boolean) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: "" }));
  };

  const validateStep = (): boolean => {
    const next: Record<string, string> = {};
    if (step === 0) {
      if (!form.shop_name.trim()) next.shop_name = "Enter your shop's name.";
    }
    if (step === 1) {
      if (!form.owner_full_name.trim()) next.owner_full_name = "Enter your name.";
      if (form.owner_username.trim().length < 3)
        next.owner_username = "Username must be at least 3 characters.";
      if (form.owner_password.length < 6)
        next.owner_password = "Password must be at least 6 characters.";
      else if (/^\d+$/.test(form.owner_password) && form.owner_password.length < 8)
        next.owner_password = "An all-numbers password needs at least 8 digits.";
      if (form.owner_password !== form.confirm_password)
        next.confirm_password = "The two passwords do not match.";
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const next = () => {
    if (!validateStep()) return;
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };

  const submit = async () => {
    if (!validateStep()) return;
    setSaving(true);
    try {
      await api.completeSetup({
        shop_name: form.shop_name.trim(),
        address: form.address.trim() || null,
        city: form.city.trim() || null,
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        owner_full_name: form.owner_full_name.trim(),
        owner_username: form.owner_username.trim(),
        owner_password: form.owner_password,
        employees_enabled: form.employees_enabled,
      });
      toast.success("Your shop is ready.");
      // The shop exists now, so a missing code must not hold anything up. It
      // can be made later from the account page.
      const recovery = await api.createRecoveryCode(form.owner_password).catch(() => null);
      if (recovery) setCode(recovery);
      else await refresh();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Setup failed.";
      toast.error(message);
      setSaving(false);
    }
  };

  return (
    <div className="flex h-full items-center justify-center overflow-y-auto bg-[var(--bg)] p-6">
      <div className="w-full max-w-2xl py-6">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-text)]">
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 14h4l2-6 3 10 2.5-6H21" />
            </svg>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">Welcome to StockPulse</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            A few details and your shop is ready to trade.
          </p>
        </div>

        {/* Step indicator */}
        <div className="mb-5 flex items-center justify-center gap-2">
          {STEPS.map((s, i) => (
            <React.Fragment key={s.id}>
              <div
                className={cn(
                  "flex items-center gap-2 rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors",
                  i === step
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : i < step
                      ? "text-[var(--success)]"
                      : "text-[var(--text-subtle)]",
                )}
              >
                {i < step ? <Check className="h-3.5 w-3.5" /> : <s.icon className="h-3.5 w-3.5" />}
                {s.title}
              </div>
              {i < STEPS.length - 1 && (
                <div
                  className={cn(
                    "h-px w-6",
                    i < step ? "bg-[var(--success)]" : "bg-[var(--border)]",
                  )}
                />
              )}
            </React.Fragment>
          ))}
        </div>

        <Card className="p-6">
          {step === 0 && (
            <div className="space-y-4">
              <Field label="Shop name" required error={errors.shop_name}>
                <Input
                  autoFocus
                  value={form.shop_name}
                  onChange={(e) => set("shop_name", e.target.value)}
                  placeholder="e.g. Al-Madina Computers"
                />
              </Field>
              <div className="grid grid-cols-2 gap-4">
                <Field label="City">
                  <Input
                    value={form.city}
                    onChange={(e) => set("city", e.target.value)}
                    placeholder="Lahore"
                  />
                </Field>
                <Field label="Phone">
                  <Input
                    value={form.phone}
                    onChange={(e) => set("phone", e.target.value)}
                    placeholder="0300 1234567"
                  />
                </Field>
              </div>
              <Field label="Shop address" hint="This appears on printed invoices.">
                <Input
                  value={form.address}
                  onChange={(e) => set("address", e.target.value)}
                  placeholder="Shop 12, Hafeez Centre, Main Boulevard"
                />
              </Field>
              <Field label="Email">
                <Input
                  type="email"
                  value={form.email}
                  onChange={(e) => set("email", e.target.value)}
                  placeholder="shop@example.com"
                />
              </Field>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <p className="rounded-lg bg-[var(--info-soft)] px-3 py-2 text-[13px] text-[var(--info)]">
                This is the owner account with full access. Keep the password safe - it protects
                your sales and profit data.
              </p>
              <Field label="Your full name" required error={errors.owner_full_name}>
                <Input
                  autoFocus
                  value={form.owner_full_name}
                  onChange={(e) => set("owner_full_name", e.target.value)}
                  placeholder="Muhammad Furqan"
                />
              </Field>
              <Field label="Username" required error={errors.owner_username} hint="Used to sign in.">
                <Input
                  value={form.owner_username}
                  onChange={(e) => set("owner_username", e.target.value)}
                  placeholder="owner"
                  autoCapitalize="none"
                />
              </Field>
              <div className="grid grid-cols-2 gap-4">
                <Field label="Password" required error={errors.owner_password}>
                  <Input
                    type="password"
                    value={form.owner_password}
                    onChange={(e) => set("owner_password", e.target.value)}
                  />
                </Field>
                <Field label="Confirm password" required error={errors.confirm_password}>
                  <Input
                    type="password"
                    value={form.confirm_password}
                    onChange={(e) => set("confirm_password", e.target.value)}
                  />
                </Field>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-4 rounded-lg border border-[var(--border)] p-4">
                <div>
                  <p className="text-sm font-medium">Do you have employees?</p>
                  <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                    Turn this on to give staff their own logins, control what each can see, and
                    track who made every sale. If you run the shop alone, leave it off - you can
                    switch it on any time in Settings.
                  </p>
                </div>
                <Switch
                  checked={form.employees_enabled}
                  onCheckedChange={(v) => set("employees_enabled", v)}
                />
              </div>

              <div className="rounded-lg bg-[var(--surface-2)] p-4 text-[13px] text-[var(--text-muted)]">
                <p className="mb-2 font-medium text-[var(--text)]">You're all set. Next steps:</p>
                <ul className="list-inside list-disc space-y-1">
                  <li>Add your laptops in Inventory - you can enter many at once.</li>
                  <li>Set your invoice format and shop logo in Settings.</li>
                  <li>Take your first sale from the Point of Sale screen.</li>
                </ul>
              </div>
            </div>
          )}

          <div className="mt-6 flex items-center justify-between">
            <Button
              variant="ghost"
              onClick={() => setStep((s) => Math.max(0, s - 1))}
              disabled={step === 0 || saving}
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </Button>

            {step < STEPS.length - 1 ? (
              <Button variant="primary" onClick={next}>
                Continue <ArrowRight className="h-4 w-4" />
              </Button>
            ) : (
              <Button variant="primary" onClick={submit} loading={saving}>
                <Check className="h-4 w-4" /> Finish setup
              </Button>
            )}
          </div>
        </Card>

        {step === 0 && (
          <div className="mt-4 text-center">
            <Button variant="ghost" size="sm" onClick={() => setRestoring(true)}>
              <Upload className="h-3.5 w-3.5" /> Moving from another computer? Restore a backup
            </Button>
          </div>
        )}
      </div>
      {code && <RecoveryCodeDialog code={code} onDone={() => void refresh()} />}
      {restoring && <RestoreDialog firstRun onClose={() => setRestoring(false)} />}
    </div>
  );
}
