import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { DamageRow } from "@/lib/types";
import { formatMoney, toPaisa } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorBlock,
  Field,
  MoneyInput,
  PageHeader,
  Stat,
  StatusBadge,
  Textarea,
} from "@/components/ui";
import { Column, DataTable, Pagination } from "@/components/table";
import { Dialog } from "@/components/overlays";
import { useCurrency, useInvalidate } from "@/app/providers";

const ACTION_LABELS: Record<string, string> = {
  repair: "Repair",
  write_off: "Write off",
  sell_as_is: "Sell as is",
  claim_supplier: "Claim from supplier",
};

export default function DamagesPage() {
  const navigate = useNavigate();
  const symbol = useCurrency();
  const invalidate = useInvalidate();
  const [includeResolved, setIncludeResolved] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [resolving, setResolving] = React.useState<DamageRow | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["damages", includeResolved, page],
    queryFn: () => api.listDamages(includeResolved, page, 50),
  });

  const undo = useMutation({
    mutationFn: (id: number) => api.undoWriteOff(id),
    onSuccess: () => {
      toast.success("Write-off undone. The damage report is open again.");
      invalidate("damages", "unit", "units", "dashboard");
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not undo."),
  });

  const openCount = (data?.items ?? []).filter((d) => !d.resolved).length;
  const totalLoss = (data?.items ?? []).reduce((sum, d) => sum + d.estimated_loss_paisa, 0);
  const totalRepair = (data?.items ?? []).reduce((sum, d) => sum + d.repair_cost_paisa, 0);

  const columns: Column<DamageRow>[] = [
    {
      key: "unit",
      header: "Laptop",
      cell: (d) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{d.title}</p>
          <p className="truncate font-mono text-[11px] text-[var(--text-subtle)]">
            {d.sku}
            {d.serial_no ? ` · ${d.serial_no}` : ""}
          </p>
        </div>
      ),
    },
    { key: "date", header: "Reported", width: "112px", cell: (d) => formatDate(d.reported_date) },
    { key: "type", header: "Type", width: "112px", cell: (d) => d.damage_type },
    {
      key: "severity",
      header: "Severity",
      width: "96px",
      cell: (d) => (
        <Badge
          tone={d.severity === "total" ? "danger" : d.severity === "major" ? "warning" : "neutral"}
        >
          {d.severity}
        </Badge>
      ),
    },
    {
      key: "action",
      header: "Plan",
      width: "150px",
      cell: (d) => ACTION_LABELS[d.action] ?? d.action,
    },
    {
      key: "loss",
      header: "Est. loss",
      width: "112px",
      align: "right",
      cell: (d) => formatMoney(d.estimated_loss_paisa, { symbol }),
    },
    {
      key: "status",
      header: "Stock status",
      width: "116px",
      cell: (d) => <StatusBadge status={d.unit_status} />,
    },
    {
      key: "resolve",
      header: "",
      width: "110px",
      cell: (d) =>
        d.resolved && d.unit_status === "written_off" && d.action === "write_off" ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={(e) => {
              e.stopPropagation();
              undo.mutate(d.id);
            }}
          >
            <Undo2 className="h-3.5 w-3.5" /> Undo
          </Button>
        ) : d.resolved ? (
          <Badge tone="success">Resolved</Badge>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            onClick={(e) => {
              e.stopPropagation();
              setResolving(d);
            }}
          >
            Resolve
          </Button>
        ),
    },
  ];

  if (error) return <ErrorBlock error={error} onRetry={() => void refetch()} />;

  return (
    <div className="p-5">
      <PageHeader
        title="Damaged stock"
        description="Laptops held back from sale until a decision is made."
        actions={
          <label className="flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-muted)]">
            <Checkbox
              checked={includeResolved}
              onChange={(e) => {
                setIncludeResolved(e.target.checked);
                setPage(1);
              }}
            />
            Show resolved
          </label>
        }
      />

      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Open reports" value={openCount} tone={openCount > 0 ? "warning" : "neutral"} icon={AlertTriangle} />
        <Stat label="Estimated loss" value={formatMoney(totalLoss, { symbol })} tone="danger" />
        <Stat label="Repair spend" value={formatMoney(totalRepair, { symbol })} />
      </div>

      <Card>
        <DataTable
          columns={columns}
          rows={data?.items ?? []}
          loading={isLoading}
          rowKey={(d) => d.id}
          onRowClick={(d) => navigate(`/inventory/${d.unit_id}`)}
          empty={
            <EmptyState
              icon={CheckCircle2}
              title="No damaged stock"
              description="Report damage from a laptop's page when something goes wrong."
            />
          }
        />
        {data && (
          <Pagination
            page={data.page}
            pageSize={data.page_size}
            total={data.total}
            onPageChange={setPage}
          />
        )}
      </Card>

      {resolving && (
        <ResolveDialog damage={resolving} onClose={() => setResolving(null)} />
      )}
    </div>
  );
}

function ResolveDialog({ damage, onClose }: { damage: DamageRow; onClose: () => void }) {
  const symbol = useCurrency();
  const invalidate = useInvalidate();
  const [notes, setNotes] = React.useState("");
  const [backToStock, setBackToStock] = React.useState(damage.action !== "write_off");
  const [repairCost, setRepairCost] = React.useState(
    damage.repair_cost_paisa ? String(damage.repair_cost_paisa / 100) : "",
  );
  const [loss, setLoss] = React.useState("");

  const resolve = useMutation({
    mutationFn: () =>
      api.resolveDamage(
        damage.id,
        notes.trim() || null,
        backToStock,
        toPaisa(repairCost),
        !backToStock && loss.trim() ? toPaisa(loss) : null,
      ),
    onSuccess: () => {
      toast.success(
        backToStock ? "Laptop is back on sale." : "Laptop written off and removed from stock.",
      );
      invalidate("damages", "unit", "units", "dashboard");
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not resolve."),
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Resolve damage report"
      description={`${damage.sku} - ${damage.title}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={resolve.isPending} onClick={() => resolve.mutate()}>
            Resolve
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field
          label="Repair cost spent"
          hint={
            backToStock
              ? "Added to this laptop's cost, so profit stays accurate."
              : "Counted as part of the loss."
          }
        >
          <MoneyInput
            symbol={symbol}
            value={repairCost}
            onChange={(e) => setRepairCost(e.target.value)}
          />
        </Field>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--border)] p-3">
          <Checkbox
            checked={backToStock}
            onChange={(e) => setBackToStock(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            <span className="block text-[13px] font-medium">Put it back on sale</span>
            <span className="block text-[12px] text-[var(--text-muted)]">
              Untick to write the laptop off - it will be removed from sellable stock and counted
              as a loss.
            </span>
          </span>
        </label>

        {!backToStock && (
          <Field
            label="Loss to record"
            hint="Leave empty to count everything this laptop cost, repairs included."
          >
            <MoneyInput
              symbol={symbol}
              value={loss}
              placeholder="Full cost"
              onChange={(e) => setLoss(e.target.value)}
            />
          </Field>
        )}

        <Field label="What was done?">
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Screen replaced at Hall Road, tested and working."
          />
        </Field>
      </div>
    </Dialog>
  );
}
