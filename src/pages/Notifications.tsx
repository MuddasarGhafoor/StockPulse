import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCheck,
  Clock,
  FileText,
  Package,
  RefreshCw,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import type { Notification } from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
} from "@/components/ui";
import { useInvalidate } from "@/app/providers";

const KIND_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  low_stock: Package,
  bill_due: FileText,
  dead_stock: Clock,
  maintenance: Wrench,
  damages: AlertTriangle,
};

export default function NotificationsPage() {
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const [unreadOnly, setUnreadOnly] = React.useState(false);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["notifications", unreadOnly],
    queryFn: () => api.listNotifications(unreadOnly),
  });

  const refresh = useMutation({
    mutationFn: api.refreshNotifications,
    onSuccess: (added) => {
      toast.success(added > 0 ? `${added} new alert${added === 1 ? "" : "s"}.` : "Everything is up to date.");
      invalidate("notifications");
    },
  });

  const markAll = useMutation({
    mutationFn: api.markAllNotificationsRead,
    onSuccess: () => {
      invalidate("notifications");
    },
  });

  const markOne = useMutation({
    mutationFn: (id: number) => api.markNotificationRead(id),
    onSuccess: () => invalidate("notifications"),
  });

  const open = (n: Notification) => {
    if (!n.is_read) markOne.mutate(n.id);
    if (n.entity_type === "bill") navigate("/bills");
    else if (n.kind === "low_stock" || n.kind === "dead_stock") navigate("/inventory?sort=age");
    else if (n.kind === "maintenance") navigate("/maintenance");
    else if (n.kind === "damages") navigate("/damages");
  };

  if (error) return <ErrorBlock error={error} onRetry={() => void refetch()} />;

  const items = data ?? [];
  const unread = items.filter((n) => !n.is_read).length;

  return (
    <div className="p-5">
      <PageHeader
        title="Notifications"
        description="Low stock, bills due, slow-moving laptops and anything else needing attention."
        actions={
          <>
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-muted)]">
              <Checkbox checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />
              Unread only
            </label>
            <Button variant="ghost" loading={refresh.isPending} onClick={() => refresh.mutate()}>
              <RefreshCw className="h-4 w-4" /> Check now
            </Button>
            {unread > 0 && (
              <Button variant="secondary" onClick={() => markAll.mutate()}>
                <CheckCheck className="h-4 w-4" /> Mark all read
              </Button>
            )}
          </>
        }
      />

      {isLoading ? (
        <LoadingBlock />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={BellOff}
            title={unreadOnly ? "Nothing unread" : "No notifications"}
            description="Alerts appear here when stock runs low, a bill is due, or something needs a decision."
            action={
              <Button variant="secondary" loading={refresh.isPending} onClick={() => refresh.mutate()}>
                <RefreshCw className="h-4 w-4" /> Check now
              </Button>
            }
          />
        </Card>
      ) : (
        <Card>
          <div className="divide-y divide-[var(--border)]">
            {items.map((n) => {
              const Icon = KIND_ICONS[n.kind] ?? Bell;
              const tone =
                n.severity === "critical"
                  ? "text-[var(--danger)] bg-[var(--danger-soft)]"
                  : n.severity === "warning"
                    ? "text-[var(--warning)] bg-[var(--warning-soft)]"
                    : "text-[var(--info)] bg-[var(--info-soft)]";

              return (
                <button
                  key={n.id}
                  onClick={() => open(n)}
                  className={cn(
                    "flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-2)]",
                    !n.is_read && "bg-[var(--accent-soft)]/30",
                  )}
                >
                  <span
                    className={cn(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                      tone,
                    )}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-[var(--text)]">{n.title}</span>
                      {!n.is_read && <Badge tone="accent">New</Badge>}
                    </span>
                    {n.body && (
                      <span className="mt-0.5 block text-[12px] text-[var(--text-muted)]">
                        {n.body}
                      </span>
                    )}
                    <span className="mt-1 block text-[11px] text-[var(--text-subtle)]">
                      {formatDateTime(n.created_at)}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
