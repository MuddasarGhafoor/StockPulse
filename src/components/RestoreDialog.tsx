import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { Button, Field, Input } from "@/components/ui";
import { Dialog } from "@/components/overlays";
import { queryClient, useSession } from "@/app/providers";

/**
 * Restore a backup. `firstRun` is for a computer that has no working shop yet:
 * nobody can sign in there, and there is nothing to overwrite.
 */
export function RestoreDialog({
  onClose,
  firstRun = false,
}: {
  onClose: () => void;
  firstRun?: boolean;
}) {
  const { refresh } = useSession();
  const [path, setPath] = React.useState("");
  const [password, setPassword] = React.useState("");

  const restore = useMutation({
    mutationFn: () =>
      firstRun ? api.restoreFirstRun(path, password) : api.restoreBackup(path, password),
    onSuccess: async () => {
      toast.success("Backup restored. Please sign in again.");
      onClose();
      queryClient.clear();
      await refresh();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Restore failed."),
  });

  const pick = async () => {
    const chosen = await openDialog({
      title: "Choose a StockPulse backup",
      multiple: false,
      filters: [{ name: "StockPulse backup", extensions: ["spbak", "db"] }],
    });
    if (typeof chosen === "string") setPath(chosen);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Restore from backup"
      description={
        firstRun
          ? "Bring your shop over from a backup file."
          : "This replaces everything currently in the app."
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={firstRun ? "primary" : "danger"}
            disabled={!path || !password}
            loading={restore.isPending}
            onClick={() => restore.mutate()}
          >
            {firstRun ? "Restore" : "Restore and replace"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {!firstRun && (
          <p className="rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
            Everything currently in StockPulse will be overwritten by the backup. Take a backup of the
            current data first if you might need it.
          </p>
        )}
        <Field label="Backup file">
          <div className="flex gap-2">
            <Input value={path} readOnly placeholder="No file chosen" />
            <Button variant="secondary" onClick={pick}>
              Browse
            </Button>
          </div>
        </Field>
        <Field label="Backup password">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
