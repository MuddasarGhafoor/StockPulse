import * as React from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { KeyRound, Pencil, Plus, ShieldCheck, Trash2, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { Role, UserInput, UserRow } from "@/lib/types";
import { PERMISSION_GROUPS, ROLE_DESCRIPTIONS, ROLE_LABELS } from "@/lib/permissions";
import { formatMoney, toPaisa, toRupeeString } from "@/lib/money";
import { cn, formatDateTime, initials, todayISO } from "@/lib/utils";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorBlock,
  Field,
  Input,
  LoadingBlock,
  MoneyInput,
  PageHeader,
  Select,
  Switch,
} from "@/components/ui";
import { ConfirmDialog, Dialog, PromptDialog } from "@/components/overlays";
import { useCurrency, useInvalidate, useSession, useSettings } from "@/app/providers";

export default function EmployeesPage() {
  const symbol = useCurrency();
  const invalidate = useInvalidate();
  const { data: settings } = useSettings();
  const { session } = useSession();

  const [creating, setCreating] = React.useState(false);
  const [editing, setEditing] = React.useState<UserRow | null>(null);
  const [resetting, setResetting] = React.useState<UserRow | null>(null);
  const [deleting, setDeleting] = React.useState<UserRow | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["users"],
    queryFn: api.listUsers,
  });

  const resetPassword = useMutation({
    mutationFn: ({ id, password }: { id: number; password: string }) =>
      api.resetUserPassword(id, password),
    onSuccess: () => {
      toast.success("Password reset. The employee must change it at next sign-in.");
      setResetting(null);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not reset password."),
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.deleteUser(id),
    onSuccess: (deleted) => {
      toast.success(
        deleted
          ? "Employee removed."
          : "Account disabled. It has records in the shop's history, so it was kept.",
      );
      invalidate("users");
      setDeleting(null);
    },
    onError: (e) => {
      toast.error(e instanceof ApiError ? e.message : "Could not remove.");
      setDeleting(null);
    },
  });

  if (error) return <ErrorBlock error={error} onRetry={() => void refetch()} />;

  const staff = data ?? [];
  const enabled = settings?.employees_enabled ?? false;

  return (
    <div className="p-5">
      <PageHeader
        title="Employees"
        description="Staff accounts, roles and what each person is allowed to do."
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            <UserPlus className="h-4 w-4" /> Add employee
          </Button>
        }
      />

      {!enabled && (
        <div className="mb-3 rounded-lg border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-4 py-2.5 text-[13px] text-[var(--warning)]">
          The employees module is switched off, so staff cannot sign in. Turn it on in Settings.
        </div>
      )}

      {isLoading ? (
        <LoadingBlock />
      ) : staff.length === 0 ? (
        <Card>
          <EmptyState
            icon={Users}
            title="No staff accounts"
            description="Add an employee to give them their own login and control what they can see."
            action={
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus className="h-4 w-4" /> Add employee
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {staff.map((user) => (
            <Card key={user.id} className={cn("p-4", !user.is_active && "opacity-60")}>
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--surface-3)] text-[13px] font-semibold text-[var(--text-muted)]">
                  {initials(user.full_name)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold">{user.full_name}</p>
                  <p className="truncate text-[12px] text-[var(--text-subtle)]">@{user.username}</p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <Badge tone={user.role === "owner" ? "accent" : "neutral"}>
                    {ROLE_LABELS[user.role]}
                  </Badge>
                  {!user.is_active && <Badge tone="danger">Disabled</Badge>}
                </div>
              </div>

              <dl className="mt-3 space-y-1 text-[12px] text-[var(--text-muted)]">
                {user.position && <div>{user.position}</div>}
                {user.phone && <div>{user.phone}</div>}
                {user.salary_paisa > 0 && (
                  <div>Salary {formatMoney(user.salary_paisa, { symbol })} / month</div>
                )}
                <div>
                  {user.sales_count} sale{user.sales_count === 1 ? "" : "s"} recorded
                </div>
                <div className="text-[var(--text-subtle)]">
                  {user.last_login_at
                    ? `Last signed in ${formatDateTime(user.last_login_at)}`
                    : "Never signed in"}
                </div>
              </dl>

              <div className="mt-3 flex items-center gap-1">
                <Button
                  size="sm"
                  variant="secondary"
                  className="flex-1"
                  onClick={() => setEditing(user)}
                >
                  <Pencil className="h-3.5 w-3.5" /> Edit
                </Button>
                {user.role !== "owner" && user.id !== session?.user_id && (
                  <Button
                    size="iconSm"
                    variant="ghost"
                    title="Reset password"
                    onClick={() => setResetting(user)}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                  </Button>
                )}
                {user.role !== "owner" && user.id !== session?.user_id && (
                  <Button
                    size="iconSm"
                    variant="ghost"
                    title="Remove"
                    onClick={() => setDeleting(user)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {(creating || editing) && (
        <EmployeeDialog
          user={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      )}

      <PromptDialog
        open={!!resetting}
        onOpenChange={(open) => !open && setResetting(null)}
        title={`Reset password for ${resetting?.full_name ?? ""}`}
        label="New password"
        type="password"
        confirmLabel="Reset password"
        loading={resetPassword.isPending}
        onSubmit={(password) =>
          resetting && resetPassword.mutate({ id: resetting.id, password })
        }
      />

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Remove this employee?"
        destructive
        confirmLabel="Remove"
        loading={remove.isPending}
        message={
          deleting
            ? `${deleting.full_name} will lose access. If they have sales or other records, the account is disabled instead of deleted, so the history keeps their name.`
            : ""
        }
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </div>
  );
}

function EmployeeDialog({ user, onClose }: { user: UserRow | null; onClose: () => void }) {
  const symbol = useCurrency();
  const invalidate = useInvalidate();
  const { session, can } = useSession();
  const isOwner = user?.role === "owner";
  const isSelf = !!user && user.id === session?.user_id;

  const [form, setForm] = React.useState<UserInput>({
    username: user?.username ?? "",
    full_name: user?.full_name ?? "",
    password: null,
    role: (user?.role ?? "salesman") as Role,
    phone: user?.phone ?? "",
    cnic: user?.cnic ?? "",
    address: user?.address ?? "",
    city: user?.city ?? "",
    position: user?.position ?? "",
    salary_paisa: user?.salary_paisa ?? 0,
    hire_date: user?.hire_date ?? todayISO(),
    is_active: user?.is_active ?? true,
    permission_overrides: null,
  });
  const [salary, setSalary] = React.useState(user ? toRupeeString(user.salary_paisa) : "");
  const [password, setPassword] = React.useState("");
  const [showPermissions, setShowPermissions] = React.useState(false);

  const { data: defaults } = useQuery({
    queryKey: ["role-defaults"],
    queryFn: api.roleDefaults,
    staleTime: Infinity,
  });

  // The boxes ticked for this person. Until something is touched they show the
  // saved permissions, or the role's own list for a new person or a new role.
  const [touched, setTouched] = React.useState<Set<string> | null>(null);
  const roleList = defaults?.[form.role] ?? [];
  const granted =
    touched ?? new Set(user && user.role === form.role ? user.permissions : roleList);

  const toggle = (key: string, on: boolean) => {
    const next = new Set(granted);
    if (on) next.add(key);
    else next.delete(key);
    setTouched(next);
  };

  // Only the differences from the role are saved, so a later change to what a
  // role may do still reaches this person.
  const overrides = (): Record<string, boolean> | null => {
    if (isOwner || !defaults) return null;
    const result: Record<string, boolean> = {};
    for (const key of new Set([...roleList, ...granted])) {
      if (granted.has(key) !== roleList.includes(key)) result[key] = granted.has(key);
    }
    return result;
  };

  const save = useMutation({
    mutationFn: async () => {
      const payload: UserInput = {
        ...form,
        username: form.username.trim(),
        full_name: form.full_name.trim(),
        password: password || null,
        salary_paisa: toPaisa(salary),
        phone: form.phone?.trim() || null,
        cnic: form.cnic?.trim() || null,
        address: form.address?.trim() || null,
        city: form.city?.trim() || null,
        position: form.position?.trim() || null,
        permission_overrides: overrides(),
      };
      if (user) await api.updateUser(user.id, payload);
      else await api.createUser(payload);
    },
    onSuccess: () => {
      toast.success(user ? "Employee updated." : "Employee added.");
      invalidate("users");
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not save."),
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={user ? `Edit ${user.full_name}` : "Add employee"}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {user ? "Save changes" : "Add employee"}
          </Button>
        </>
      }
    >
      {isOwner && (
        <p className="mb-4 rounded-lg bg-[var(--info-soft)] px-3 py-2 text-[12px] text-[var(--info)]">
          This is the owner account. Its role, permissions and access cannot be reduced, so the shop
          can never be locked out of its own data.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label="Full name" required>
          <Input
            autoFocus
            value={form.full_name}
            onChange={(e) => setForm({ ...form, full_name: e.target.value })}
          />
        </Field>
        <Field label="Username" required>
          <Input
            value={form.username}
            disabled={isOwner}
            autoCapitalize="none"
            onChange={(e) => setForm({ ...form, username: e.target.value })}
          />
        </Field>

        {!isOwner && (
          <>
            <Field
              label={user ? "New password" : "Password"}
              required={!user}
              hint={
                isSelf
                  ? "Change your own password from My account."
                  : user
                    ? "Leave blank to keep the current one."
                    : "They choose their own at the first sign-in."
              }
            >
              <Input
                type="password"
                value={password}
                disabled={isSelf}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
              />
            </Field>
            <Field label="Role" required>
              <Select
                value={form.role}
                disabled={isSelf}
                onChange={(e) => {
                  setForm({ ...form, role: e.target.value as Role });
                  setTouched(null);
                }}
              >
                <option value="salesman">Salesman</option>
                <option value="manager">Manager</option>
              </Select>
            </Field>
            <p className="col-span-2 -mt-1 text-[12px] text-[var(--text-muted)]">
              {ROLE_DESCRIPTIONS[form.role]}
            </p>
          </>
        )}

        <Field label="Phone">
          <Input
            value={form.phone ?? ""}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
        </Field>
        <Field label="CNIC">
          <Input
            value={form.cnic ?? ""}
            onChange={(e) => setForm({ ...form, cnic: e.target.value })}
            placeholder="35201-1234567-1"
          />
        </Field>
        <Field label="Job title">
          <Input
            value={form.position ?? ""}
            onChange={(e) => setForm({ ...form, position: e.target.value })}
            placeholder="e.g. Sales staff"
          />
        </Field>
        <Field label="Monthly salary">
          <MoneyInput symbol={symbol} value={salary} onChange={(e) => setSalary(e.target.value)} />
        </Field>
        <Field label="Joined on">
          <Input
            type="date"
            value={form.hire_date ?? ""}
            onChange={(e) => setForm({ ...form, hire_date: e.target.value })}
          />
        </Field>
        <Field label="City">
          <Input
            value={form.city ?? ""}
            onChange={(e) => setForm({ ...form, city: e.target.value })}
          />
        </Field>
        <Field label="Address" className="col-span-2">
          <Input
            value={form.address ?? ""}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
          />
        </Field>

        {!isOwner && (
          <div className="col-span-2 flex items-center justify-between rounded-lg border border-[var(--border)] p-3">
            <div>
              <p className="text-[13px] font-medium">Account active</p>
              <p className="text-[12px] text-[var(--text-muted)]">
                Turn off to block sign-in without deleting the account.
              </p>
            </div>
            <Switch
              checked={form.is_active}
              disabled={isSelf}
              onCheckedChange={(v) => setForm({ ...form, is_active: v })}
            />
          </div>
        )}
      </div>

      {!isOwner && (
        <div className="mt-4">
          <button
            onClick={() => setShowPermissions((v) => !v)}
            className="flex w-full items-center justify-between rounded-lg border border-[var(--border)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--surface-2)]"
          >
            <span className="flex items-center gap-2 text-[13px] font-medium">
              <ShieldCheck className="h-4 w-4" /> Fine-tune permissions
            </span>
            <span className="text-[12px] text-[var(--text-subtle)]">
              {showPermissions ? "Hide" : "Show"}
            </span>
          </button>

          {showPermissions && (
            <div className="mt-2 space-y-4 rounded-lg border border-[var(--border)] p-3">
              <p className="text-[12px] text-[var(--text-muted)]">
                {isSelf
                  ? "Only the owner can change what you are allowed to do."
                  : "These start from the role's defaults. Anything you change here applies to this person only."}
              </p>
              {PERMISSION_GROUPS.map((group) => (
                <div key={group.group}>
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]">
                    {group.group}
                  </p>
                  <div className="space-y-2">
                    {group.items.map((item) => (
                      <label
                        key={item.key}
                        className="flex cursor-pointer items-start gap-2.5 text-[13px]"
                      >
                        <Checkbox
                          className="mt-0.5"
                          checked={granted.has(item.key)}
                          disabled={isSelf || !can(item.key)}
                          onChange={(e) => toggle(item.key, e.target.checked)}
                        />
                        <span>
                          <span className="block font-medium">{item.label}</span>
                          <span className="block text-[12px] text-[var(--text-muted)]">
                            {item.description}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
