import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  BadgeIndianRupee,
  FileText,
  Laptop,
  LayoutDashboard,
  Package,
  Receipt,
  RotateCcw,
  Search,
  Settings as SettingsIcon,
  ShoppingCart,
} from "lucide-react";
import { api } from "@/lib/api";
import type { SearchHit } from "@/lib/types";
import { cn } from "@/lib/utils";
import { perm } from "@/lib/permissions";
import { Spinner } from "@/components/ui";
import { useSession } from "./providers";

interface Action {
  id: string;
  label: string;
  hint?: string;
  icon: React.ComponentType<{ className?: string }>;
  run: () => void;
  permission?: string;
}

/**
 * Ctrl+K search. Combines fixed navigation actions with live results from the
 * database, so one shortcut finds a laptop by serial or jumps to a screen.
 */
export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const { can } = useSession();
  const [term, setTerm] = React.useState("");
  const [hits, setHits] = React.useState<SearchHit[]>([]);
  const [searching, setSearching] = React.useState(false);
  const [active, setActive] = React.useState(0);

  React.useEffect(() => {
    if (open) {
      setTerm("");
      setHits([]);
      setActive(0);
    }
  }, [open]);

  // Debounced lookup — the database is local, so 150ms feels instant.
  React.useEffect(() => {
    if (term.trim().length < 2) {
      setHits([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = setTimeout(() => {
      api
        .globalSearch(term)
        .then((results) => setHits(results))
        .catch(() => setHits([]))
        .finally(() => setSearching(false));
    }, 150);
    return () => clearTimeout(timer);
  }, [term]);

  const go = React.useCallback(
    (path: string) => {
      onOpenChange(false);
      navigate(path);
    },
    [navigate, onOpenChange],
  );

  const actions = React.useMemo<Action[]>(
    () =>
      [
        { id: "dash", label: "Dashboard", icon: LayoutDashboard, run: () => go("/") },
        {
          id: "pos",
          label: "New sale",
          hint: "F1",
          icon: ShoppingCart,
          run: () => go("/pos"),
          permission: perm.POS_SELL,
        },
        {
          id: "inv",
          label: "Inventory",
          hint: "F2",
          icon: Package,
          run: () => go("/inventory"),
          permission: perm.INVENTORY_VIEW,
        },
        {
          id: "add",
          label: "Add laptops to stock",
          icon: Laptop,
          run: () => go("/inventory/new"),
          permission: perm.INVENTORY_EDIT,
        },
        { id: "sales", label: "Sales history", icon: Receipt, run: () => go("/sales") },
        {
          id: "ret",
          label: "Returns",
          icon: RotateCcw,
          run: () => go("/returns"),
          permission: perm.RETURNS_PROCESS,
        },
        {
          id: "dmg",
          label: "Damages",
          icon: AlertTriangle,
          run: () => go("/damages"),
          permission: perm.DAMAGES_MANAGE,
        },
        {
          id: "exp",
          label: "Expenses",
          icon: BadgeIndianRupee,
          run: () => go("/expenses"),
          permission: perm.EXPENSES_MANAGE,
        },
        {
          id: "bills",
          label: "Bills",
          icon: FileText,
          run: () => go("/bills"),
          permission: perm.BILLS_MANAGE,
        },
        {
          id: "set",
          label: "Settings",
          icon: SettingsIcon,
          run: () => go("/settings"),
          permission: perm.SETTINGS_MANAGE,
        },
      ].filter((a) => !a.permission || can(a.permission)),
    [can, go],
  );

  const filteredActions = React.useMemo(() => {
    const q = term.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter((a) => a.label.toLowerCase().includes(q));
  }, [actions, term]);

  // One flat list so arrow keys move through actions and results together.
  const entries = React.useMemo(
    () => [
      ...filteredActions.map((a) => ({ kind: "action" as const, action: a })),
      ...hits.map((h) => ({ kind: "hit" as const, hit: h })),
    ],
    [filteredActions, hits],
  );

  React.useEffect(() => {
    setActive((current) => Math.min(current, Math.max(0, entries.length - 1)));
  }, [entries.length]);

  const runEntry = (index: number) => {
    const entry = entries[index];
    if (!entry) return;
    if (entry.kind === "action") {
      entry.action.run();
    } else if (entry.hit.kind === "laptop") {
      go(`/inventory/${entry.hit.id}`);
    } else {
      go(`/sales/${entry.hit.id}`);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % Math.max(1, entries.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i - 1 + entries.length) % Math.max(1, entries.length));
    } else if (e.key === "Enter") {
      e.preventDefault();
      runEntry(active);
    }
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px]" />
        <DialogPrimitive.Content
          className="animate-in-up fixed left-1/2 top-[15%] z-50 w-full max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-pop)]"
          onKeyDown={onKeyDown}
        >
          <DialogPrimitive.Title className="sr-only">Search</DialogPrimitive.Title>
          <div className="flex items-center gap-2.5 border-b border-[var(--border)] px-4">
            <Search className="h-4 w-4 shrink-0 text-[var(--text-subtle)]" />
            <input
              autoFocus
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="Search laptops by serial or model, invoices, or jump to a screen…"
              className="h-12 flex-1 bg-transparent text-sm text-[var(--text)] outline-none placeholder:text-[var(--text-subtle)]"
            />
            {searching && <Spinner />}
          </div>

          <div className="max-h-80 overflow-y-auto py-1.5">
            {entries.length === 0 && (
              <p className="px-4 py-8 text-center text-[13px] text-[var(--text-subtle)]">
                {term.trim().length < 2
                  ? "Type at least 2 characters to search."
                  : "Nothing found."}
              </p>
            )}

            {filteredActions.length > 0 && (
              <p className="px-4 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-subtle)]">
                Go to
              </p>
            )}
            {filteredActions.map((action, index) => (
              <button
                key={action.id}
                onMouseEnter={() => setActive(index)}
                onClick={() => runEntry(index)}
                className={cn(
                  "flex w-full items-center gap-2.5 px-4 py-2 text-left text-[13px]",
                  active === index
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "text-[var(--text-muted)]",
                )}
              >
                <action.icon className="h-4 w-4 shrink-0" />
                <span className="flex-1">{action.label}</span>
                {action.hint && (
                  <kbd className="rounded border border-[var(--border)] px-1.5 py-0.5 font-mono text-[10px]">
                    {action.hint}
                  </kbd>
                )}
              </button>
            ))}

            {hits.length > 0 && (
              <p className="px-4 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-subtle)]">
                Results
              </p>
            )}
            {hits.map((hit, i) => {
              const index = filteredActions.length + i;
              return (
                <button
                  key={`${hit.kind}-${hit.id}`}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => runEntry(index)}
                  className={cn(
                    "flex w-full items-center gap-2.5 px-4 py-2 text-left",
                    active === index ? "bg-[var(--accent-soft)]" : "",
                  )}
                >
                  {hit.kind === "laptop" ? (
                    <Laptop className="h-4 w-4 shrink-0 text-[var(--text-subtle)]" />
                  ) : (
                    <Receipt className="h-4 w-4 shrink-0 text-[var(--text-subtle)]" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-[var(--text)]">
                      {hit.title}
                    </span>
                    {hit.subtitle && (
                      <span className="block truncate text-[11px] text-[var(--text-subtle)]">
                        {hit.subtitle}
                      </span>
                    )}
                  </span>
                  {hit.badge && (
                    <span className="shrink-0 rounded-full bg-[var(--surface-3)] px-2 py-0.5 text-[10px] text-[var(--text-muted)]">
                      {hit.badge.replace(/_/g, " ")}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 border-t border-[var(--border)] px-4 py-2 text-[11px] text-[var(--text-subtle)]">
            <span>↑↓ to move</span>
            <span>↵ to open</span>
            <span>Esc to close</span>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
