import * as React from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Pencil, Plus, Trash2, Wrench } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { MaintenanceInput, MaintenanceRow } from "@/lib/types";
import { formatMoney, toPaisa, toRupeeString } from "@/lib/money";
import { cn, formatDate, todayISO } from "@/lib/utils";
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
  Textarea,
} from "@/components/ui";
import { ConfirmDialog, Dialog } from "@/components/overlays";
import { useCurrency, useInvalidate } from "@/app/providers";

export default function MaintenancePage() {
  const symbol = useCurrency();
  const invalidate = useInvalidate();
  const [includeDone, setIncludeDone] = React.useState(false);
  const [editing, setEditing] = React.useState<MaintenanceRow | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [completing, setCompleting] = React.useState<MaintenanceRow | null>(null);
  const [deleting, setDeleting] = React.useState<MaintenanceRow | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["maintenance", includeDone],
    queryFn: () => api.listMaintenance(includeDone),
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.deleteMaintenance(id),
    onSuccess: () => {
      toast.success("Task removed.");
      invalidate("maintenance", "dashboard");
      setDeleting(null);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not delete."),
  });

  if (error) return <ErrorBlock error={error} onRetry={() => void refetch()} />;

  const tasks = data ?? [];
  const overdue = tasks.filter(
    (t) => t.status === "pending" && t.due_date && t.due_date < todayISO(),
  );

  return (
    <div className="p-5">
      <PageHeader
        title="Shop maintenance"
        description="Keep the premises and equipment in order - AC service, wiring, cleaning, repairs."
        actions={
          <>
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-muted)]">
              <Checkbox checked={includeDone} onChange={(e) => setIncludeDone(e.target.checked)} />
              Show completed
            </label>
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" /> Add task
            </Button>
          </>
        }
      />

      {overdue.length > 0 && (
        <div className="mb-3 rounded-lg border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-4 py-2.5 text-[13px] text-[var(--warning)]">
          {overdue.length} task{overdue.length === 1 ? " is" : "s are"} past the due date.
        </div>
      )}

      {isLoading ? (
        <LoadingBlock />
      ) : tasks.length === 0 ? (
        <Card>
          <EmptyState
            icon={Wrench}
            title="Nothing on the maintenance list"
            description="Add recurring jobs like AC servicing so they are never forgotten."
            action={
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus className="h-4 w-4" /> Add task
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {tasks.map((task) => {
            const isOverdue =
              task.status === "pending" && !!task.due_date && task.due_date < todayISO();
            return (
              <Card
                key={task.id}
                className={cn("p-4", task.status === "done" && "opacity-60")}
              >
                <div className="mb-2 flex items-start justify-between gap-2">
                  <h3
                    className={cn(
                      "text-[14px] font-semibold",
                      task.status === "done" && "line-through",
                    )}
                  >
                    {task.title}
                  </h3>
                  <div className="flex shrink-0 gap-1">
                    <Badge
                      tone={
                        task.priority === "high"
                          ? "danger"
                          : task.priority === "normal"
                            ? "neutral"
                            : "info"
                      }
                    >
                      {task.priority}
                    </Badge>
                    {task.is_recurring && <Badge tone="info">Repeats</Badge>}
                  </div>
                </div>

                {task.description && (
                  <p className="mb-2 text-[13px] text-[var(--text-muted)]">{task.description}</p>
                )}

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--text-subtle)]">
                  {task.due_date && (
                    <span className={isOverdue ? "font-medium text-[var(--danger)]" : ""}>
                      Due {formatDate(task.due_date)}
                    </span>
                  )}
                  {task.assigned_to && <span>· {task.assigned_to}</span>}
                  {task.cost_paisa > 0 && (
                    <span>· {formatMoney(task.cost_paisa, { symbol })}</span>
                  )}
                </div>

                <div className="mt-3 flex items-center gap-1">
                  {task.status === "pending" ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="flex-1"
                      onClick={() => setCompleting(task)}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Mark done
                    </Button>
                  ) : (
                    <span className="flex-1 text-[12px] text-[var(--success)]">
                      Completed {formatDate(task.completed_at)}
                    </span>
                  )}
                  <button
                    onClick={() => setEditing(task)}
                    className="rounded p-1.5 text-[var(--text-subtle)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                    aria-label="Edit"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => setDeleting(task)}
                    className="rounded p-1.5 text-[var(--text-subtle)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                    aria-label="Delete"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {(creating || editing) && (
        <TaskDialog
          task={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      )}

      {completing && <CompleteDialog task={completing} onClose={() => setCompleting(null)} />}

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this task?"
        destructive
        confirmLabel="Delete"
        loading={remove.isPending}
        message={deleting ? `"${deleting.title}" will be removed.` : ""}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </div>
  );
}

function TaskDialog({ task, onClose }: { task: MaintenanceRow | null; onClose: () => void }) {
  const symbol = useCurrency();
  const invalidate = useInvalidate();
  const { data: users } = useQuery({ queryKey: ["users"], queryFn: api.listUsers, retry: false });

  const [form, setForm] = React.useState<MaintenanceInput>({
    title: task?.title ?? "",
    description: task?.description ?? "",
    due_date: task?.due_date ?? todayISO(),
    priority: task?.priority ?? "normal",
    cost_paisa: task?.cost_paisa ?? 0,
    assigned_to: null,
    is_recurring: task?.is_recurring ?? false,
    recur_days: task?.recur_days ?? 30,
  });
  const [cost, setCost] = React.useState(task ? toRupeeString(task.cost_paisa) : "");

  const save = useMutation({
    mutationFn: async () => {
      const payload: MaintenanceInput = {
        ...form,
        title: form.title.trim(),
        description: form.description?.trim() || null,
        due_date: form.due_date || null,
        cost_paisa: toPaisa(cost),
      };
      if (task) await api.updateMaintenance(task.id, payload);
      else await api.createMaintenance(payload);
    },
    onSuccess: () => {
      toast.success(task ? "Task updated." : "Task added.");
      invalidate("maintenance", "dashboard");
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not save."),
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={task ? "Edit task" : "Add maintenance task"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {task ? "Save changes" : "Add task"}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Task" required className="col-span-2">
          <Input
            autoFocus
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            placeholder="e.g. Service the air conditioner"
          />
        </Field>
        <Field label="Details" className="col-span-2">
          <Textarea
            value={form.description ?? ""}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="min-h-16"
          />
        </Field>
        <Field label="Due date">
          <Input
            type="date"
            value={form.due_date ?? ""}
            onChange={(e) => setForm({ ...form, due_date: e.target.value })}
          />
        </Field>
        <Field label="Priority">
          <Select
            value={form.priority}
            onChange={(e) =>
              setForm({ ...form, priority: e.target.value as MaintenanceInput["priority"] })
            }
          >
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
          </Select>
        </Field>
        <Field label="Expected cost">
          <MoneyInput symbol={symbol} value={cost} onChange={(e) => setCost(e.target.value)} />
        </Field>
        {users && users.length > 1 && (
          <Field label="Assign to">
            <Select
              value={form.assigned_to ?? ""}
              onChange={(e) =>
                setForm({ ...form, assigned_to: e.target.value ? Number(e.target.value) : null })
              }
            >
              <option value="">Nobody in particular</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="col-span-2 flex items-center gap-4">
          <label className="flex cursor-pointer items-center gap-2 text-[13px]">
            <Checkbox
              checked={form.is_recurring}
              onChange={(e) => setForm({ ...form, is_recurring: e.target.checked })}
            />
            Repeat this task
          </label>
          {form.is_recurring && (
            <div className="flex items-center gap-2 text-[13px]">
              <span className="text-[var(--text-muted)]">every</span>
              <Input
                value={form.recur_days ?? 30}
                onChange={(e) => setForm({ ...form, recur_days: Number(e.target.value) || 30 })}
                inputMode="numeric"
                className="h-8 w-20"
              />
              <span className="text-[var(--text-muted)]">days</span>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

function CompleteDialog({ task, onClose }: { task: MaintenanceRow; onClose: () => void }) {
  const symbol = useCurrency();
  const invalidate = useInvalidate();
  const [cost, setCost] = React.useState(toRupeeString(task.cost_paisa));

  const complete = useMutation({
    mutationFn: () => api.completeMaintenance(task.id, cost ? toPaisa(cost) : null),
    onSuccess: () => {
      toast.success("Task marked done.");
      invalidate("maintenance", "expenses", "dashboard");
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not complete."),
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Mark task as done"
      description={task.title}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={complete.isPending} onClick={() => complete.mutate()}>
            Mark done
          </Button>
        </>
      }
    >
      <Field
        label="What did it cost?"
        hint="Anything above zero is recorded as a Repairs & Parts expense."
      >
        <MoneyInput symbol={symbol} autoFocus value={cost} onChange={(e) => setCost(e.target.value)} />
      </Field>
      {task.is_recurring && (
        <p className="mt-3 rounded-lg bg-[var(--info-soft)] px-3 py-2 text-[12px] text-[var(--info)]">
          The next occurrence will be scheduled automatically in {task.recur_days ?? 30} days.
        </p>
      )}
    </Dialog>
  );
}
