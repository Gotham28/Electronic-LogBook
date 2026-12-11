import * as React from "react";
import { AlertTriangle, CloudOff, UploadCloud } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useOutbox } from "@/lib/offline/outbox";
import { OutboxSheet } from "./OutboxSheet";

export interface OutboxPillProps {
  onEditDraft: (kind: "case" | "procedure", id: string) => void;
}

export function OutboxPill({ onEditDraft }: OutboxPillProps) {
  const { enabled, count, online, hasKey, error } = useOutbox();
  const [sheetOpen, setSheetOpen] = React.useState(false);

  if (!enabled) return null;
  if (!error && online && count === 0 && !sheetOpen) return null;

  return (
    <>
      <div className="flex items-center gap-1.5">
        {!online && (
          <Badge
            variant="outline"
            className="h-8 min-h-8 shrink-0 border-card-edge bg-card px-2 text-xs text-helper"
          >
            <CloudOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Offline</span>
          </Badge>
        )}

        {error ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSheetOpen(true)}
            aria-label="Can't save drafts on this device"
            className="h-8 min-h-8 shrink-0 border-status-border bg-status px-2 text-xs text-status-foreground hover:bg-status sm:px-3"
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="max-w-[130px] truncate sm:max-w-none">
              Can't save drafts on this device
            </span>
          </Button>
        ) : count > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSheetOpen(true)}
            aria-label={hasKey ? `${count} waiting to send` : "Sign in to send"}
            className="h-8 min-h-8 shrink-0 border-card-edge bg-card px-2 text-xs text-forest shadow-[0_12px_24px_color-mix(in_srgb,var(--gothos-forest)_5%,transparent)] sm:px-3"
          >
            <UploadCloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {hasKey ? (
              <span className="whitespace-nowrap">{count} waiting to send</span>
            ) : (
              <span className="whitespace-nowrap">{count} waiting · Sign in to send</span>
            )}
          </Button>
        ) : null}
      </div>

      <OutboxSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onEditDraft={onEditDraft}
      />
    </>
  );
}
