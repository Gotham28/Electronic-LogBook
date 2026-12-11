import * as React from "react";
import { AlertTriangle, CloudOff, Loader2, Pencil, Send, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalDescription,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
} from "@/components/ui/responsive-modal";
import { formatLogbookDate } from "@/lib/logbook-config";
import { useOutbox, type OutboxEntryView } from "@/lib/offline/outbox";

export interface OutboxSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEditDraft: (kind: "case" | "procedure", id: string) => void;
}

function formatCreatedTimestamp(createdAt: number): string {
  const date = new Date(createdAt);
  const today = new Date();
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  const timeText = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return sameDay ? timeText : `${formatLogbookDate(date)} · ${timeText}`;
}

function entryKindLabel(kind: OutboxEntryView["kind"]): string {
  return kind === "case" ? "Case" : "Procedure";
}

export function OutboxSheet({ open, onOpenChange, onEditDraft }: OutboxSheetProps) {
  const { online, hasKey, error, records, sendNow, remove, refresh } = useOutbox();

  React.useEffect(() => {
    if (open) {
      void refresh();
    }
  }, [open, refresh]);

  const showIosInstallNote = React.useMemo(() => {
    if (typeof window === "undefined" || typeof navigator === "undefined") return false;
    const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent);
    const isStandalone =
      Boolean((window.navigator as { standalone?: boolean }).standalone) ||
      Boolean(window.matchMedia?.("(display-mode: standalone)")?.matches);
    return isIos && !isStandalone;
  }, []);

  const handleDelete = async (id: string) => {
    if (!window.confirm("Delete this unsent entry from this phone? This cannot be undone.")) {
      return;
    }
    await remove(id);
  };

  return (
    <ResponsiveModal presentation="sheet" open={open} onOpenChange={onOpenChange}>
      <ResponsiveModalContent className="max-h-[85dvh] overflow-y-auto bg-white sm:max-w-lg">
        <ResponsiveModalHeader>
          <ResponsiveModalTitle className="text-ink">Waiting to send</ResponsiveModalTitle>
          <ResponsiveModalDescription className="text-helper">
            These entries are saved on this phone and sent automatically when you are back online.
          </ResponsiveModalDescription>
        </ResponsiveModalHeader>

        <div className="space-y-3 pt-1">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-status-border bg-status p-3 text-xs text-status-foreground"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {!hasKey && (
            <p className="rounded-xl border border-line-soft bg-mist p-3 text-xs font-medium text-forest">
              Sign in again to send these entries.
            </p>
          )}

          {online === false && (
            <p className="flex items-center gap-2 rounded-xl border border-card-edge bg-card p-3 text-xs text-helper">
              <CloudOff className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>You're offline. Entries will send when you reconnect.</span>
            </p>
          )}

          {showIosInstallNote && (
            <p className="rounded-xl border border-line-soft bg-card p-3 text-xs text-helper">
              Add to Home Screen so unsent entries are kept
            </p>
          )}

          {records.length === 0 && !error ? (
            <p className="py-6 text-center text-sm text-helper">Nothing is waiting to send.</p>
          ) : (
            <div className="space-y-2.5">
              {records.map((record) => {
                const isSending = record.status === "sending";
                const isFailed = record.status === "failed";
                const isUnreadable = record.status === "unreadable";

                return (
                  <div
                    key={record.id}
                    className="space-y-2.5 rounded-xl border border-line-soft bg-card p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant="outline"
                            className="border-line-soft bg-mist text-forest"
                          >
                            {entryKindLabel(record.kind)}
                          </Badge>
                          {record.summary?.date && (
                            <span className="text-xs font-medium text-ink">
                              {formatLogbookDate(record.summary.date)}
                            </span>
                          )}
                          <span className="text-xs text-helper">
                            {formatCreatedTimestamp(record.createdAt)}
                          </span>
                        </div>
                        {record.summary?.label && (
                          <p className="break-words text-sm font-semibold text-ink">
                            {record.summary.label}
                          </p>
                        )}
                      </div>
                    </div>

                    {isUnreadable && (
                      <p className="rounded-lg border border-status-border bg-status px-2.5 py-2 text-xs text-status-foreground">
                        This entry can no longer be read on this device
                      </p>
                    )}

                    {isFailed && (
                      <p className="rounded-lg border border-status-border bg-status px-2.5 py-2 text-xs text-status-foreground">
                        {record.lastMessage || "The server did not accept this entry"}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      {isUnreadable ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void handleDelete(record.id)}
                          className="min-h-8 border-status-border text-status-foreground hover:bg-status"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Delete
                        </Button>
                      ) : isFailed ? (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              onOpenChange(false);
                              onEditDraft(record.kind, record.id);
                            }}
                            className="min-h-8 border-line-soft text-forest hover:bg-mist"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            Edit
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void handleDelete(record.id)}
                            className="min-h-8 border-status-border text-status-foreground hover:bg-status"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Delete
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isSending || !online || !hasKey}
                            onClick={() => void sendNow(record.id)}
                            className="min-h-8 border-line-soft text-forest hover:bg-mist"
                          >
                            {isSending ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Send className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            {isSending ? "Sending…" : "Send now"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isSending}
                            onClick={() => void handleDelete(record.id)}
                            className="min-h-8 border-status-border text-status-foreground hover:bg-status"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Delete
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </ResponsiveModalContent>
    </ResponsiveModal>
  );
}
