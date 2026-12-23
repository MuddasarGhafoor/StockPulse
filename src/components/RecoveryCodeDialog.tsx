import * as React from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui";
import { Dialog } from "@/components/overlays";

/** Shows a new recovery code. This is the only time it can be read. */
export function RecoveryCodeDialog({ code, onDone }: { code: string; onDone: () => void }) {
  const [copied, setCopied] = React.useState(false);

  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
  };

  return (
    <Dialog
      open
      // Only the button closes it, so a stray click cannot lose the code.
      onOpenChange={() => {}}
      hideClose
      title="Your recovery code"
      description="It lets you back in if you ever forget the owner password."
      footer={
        <Button variant="primary" onClick={onDone}>
          I have written it down
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-4 py-3">
          <code data-recovery-code className="select-all font-mono text-[15px] font-semibold tracking-wide">
            {code}
          </code>
          <Button size="sm" variant="secondary" onClick={copy}>
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
        <p className="text-[13px] text-[var(--text-muted)]">
          Write it on paper and keep it at home, not at the counter: anyone who has it can take over
          the owner account. It is shown only once, and works once.
        </p>
      </div>
    </Dialog>
  );
}
