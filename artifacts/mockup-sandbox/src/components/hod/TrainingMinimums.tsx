import * as React from "react";
import { ChevronDown } from "lucide-react";
import { apiPatch } from "@/lib/apiClient";
import { useDepartment } from "@/lib/department-context";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type MinimumItem = { id: number; name: string; required: number; period?: string };
type MinimumGroup = { id: string; title: string; kind: "procedure" | "catalog"; items: MinimumItem[] };

export function TrainingMinimums({ groups, onAddType, illustration, status }: {
  groups: MinimumGroup[];
  onAddType: () => void;
  illustration: React.ReactNode;
  status?: string;
}) {
  const data = useDepartment();
  const [drafts, setDrafts] = React.useState<Record<string, string>>({});
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({});
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState("");
  const keyFor = (group: MinimumGroup, item: MinimumItem) => `${group.id}:${item.id}`;
  const valueFor = (group: MinimumGroup, item: MinimumItem) => drafts[keyFor(group, item)] ?? String(item.required);
  const changes = groups.flatMap((group) => group.items.flatMap((item) => {
    const value = valueFor(group, item);
    return value !== String(item.required) && /^(0|[1-9]\d*)$/.test(value) && Number(value) <= 100000
      ? [{ group, item, value: Number(value), draft: value }]
      : [];
  }));
  const hasInvalid = groups.some((group) => group.items.some((item) => {
    const value = valueFor(group, item);
    return !/^(0|[1-9]\d*)$/.test(value) || Number(value) > 100000;
  }));

  async function saveChanges() {
    if (!changes.length || hasInvalid || saving) return;
    setSaving(true);
    setError("");
    const saved: typeof changes = [];
    const failed: Array<{ name: string; message: string }> = [];
    for (const change of changes) {
      try {
        const endpoint = change.group.kind === "procedure"
          ? `/api/admin/department/procedures/${change.item.id}`
          : `/api/admin/department/catalog/${change.item.id}`;
        const payload = change.group.kind === "procedure"
          ? { required: change.value }
          : { required: change.value, period: change.item.period };
        await apiPatch(endpoint, payload);
        saved.push(change);
      } catch (cause) {
        failed.push({ name: change.item.name, message: cause instanceof Error ? cause.message : "Could not save this minimum" });
      }
    }
    let refreshFailed = false;
    if (saved.length) {
      setDrafts((current) => {
        const next = { ...current };
        saved.forEach(({ group, item }) => { delete next[keyFor(group, item)]; });
        return next;
      });
      refreshFailed = !(await data.refresh());
    }
    if (failed.length) {
      setError(`${saved.length} saved. ${refreshFailed ? "The department settings could not reload; reload this page. " : ""}Not saved: ${failed.map((item) => `${item.name}: ${item.message}`).join("; ")}`);
    } else if (saved.length) {
      if (refreshFailed) setError("The training minimums were saved, but the department settings could not reload. Reload this page.");
      else toast.success("Training minimums saved");
    }
    setSaving(false);
    setConfirmOpen(false);
  }

  return (
    <section aria-labelledby="training-minimums-title" className="space-y-4 md:hidden">
      <div className="fp-feature fp-hod-feature">
        <div>
          <h3 id="training-minimums-title" className="fp-hod-feature-title">Department minimums</h3>
          {status && <p className="mt-1">{status}</p>}
          {!data.readOnlyConfig && groups.some((group) => group.kind === "procedure") && (
            <button type="button" onClick={onAddType} className="fp-btn fp-btn--ghost mt-3 px-4">+ Add type</button>
          )}
        </div>
        {illustration}
      </div>
      {data.readOnlyConfig && <p className="rounded-xl bg-sage/60 p-3 text-sm text-forest">These settings mirror another department and cannot be changed here.</p>}
      {groups.length === 0 && <p className="fp-card p-4 text-sm">No training minimums are configured.</p>}
      {groups.map((group, index) => {
        const open = expanded[group.id] ?? index === 0;
        return (
          <section key={group.id} aria-label={group.title} className="fp-card overflow-hidden">
            <h4>
              <button type="button" aria-expanded={open}
                onClick={() => setExpanded((current) => ({ ...current, [group.id]: !open }))}
                className="fp-hod-group-toggle">
                {group.title}<ChevronDown className="fp-hod-chevron" aria-hidden="true" />
              </button>
            </h4>
            {open && <ul className="fp-hod-stepper-list divide-y divide-line-soft">
              {group.items.map((item) => {
                const value = valueFor(group, item);
                const invalid = !/^(0|[1-9]\d*)$/.test(value) || Number(value) > 100000;
                const changed = value !== String(item.required);
                return (
                  <li key={item.id} className={`flex items-center gap-2 py-3 ${changed ? "bg-sage/30" : ""}`}>
                    <span className="min-w-0 flex-1 text-sm text-ink">{item.name}</span>
                    {data.readOnlyConfig ? <span className="font-semibold tabular-nums text-ink">{item.required}</span> : <>
                      <Button type="button" variant="outline" size="icon" className="fp-hod-stepper h-11 w-11 shrink-0 rounded-full" aria-label={`Decrease minimum for ${item.name}`} disabled={saving || invalid || Number(value) <= 0} onClick={() => setDrafts((current) => ({ ...current, [keyFor(group, item)]: String(Math.max(0, Number(value) - 1)) }))}>−</Button>
                      <Input type="text" inputMode="numeric" aria-label={`Minimum for ${item.name}`} aria-invalid={invalid || undefined} value={value} disabled={saving} onChange={(event) => setDrafts((current) => ({ ...current, [keyFor(group, item)]: event.target.value }))} className={`h-11 w-[3.5rem] shrink-0 px-1 text-center tabular-nums ${invalid ? "border-destructive" : ""}`} />
                      <Button type="button" variant="outline" size="icon" className="fp-hod-stepper h-11 w-11 shrink-0 rounded-full" aria-label={`Increase minimum for ${item.name}`} disabled={saving || invalid || Number(value) >= 100000} onClick={() => setDrafts((current) => ({ ...current, [keyFor(group, item)]: String(Math.min(100000, Number(value) + 1)) }))}>+</Button>
                    </>}
                  </li>
                );
              })}
            </ul>}
          </section>
        );
      })}
      {!data.readOnlyConfig && <div className="sticky bottom-[calc(var(--mobile-nav-height,4.5rem)+env(safe-area-inset-bottom))] z-20 -mx-4 border-t border-line-soft bg-background/95 py-3 pl-4 pr-[4.75rem] backdrop-blur">
        {error && <p role="alert" className="mb-3 max-h-40 overflow-y-auto rounded-xl border border-status-border bg-status p-3 text-sm text-status-foreground">{error}</p>}
        <Button type="button" className="fp-btn fp-hod-primary w-full" disabled={!changes.length || hasInvalid || saving} onClick={() => setConfirmOpen(true)}>{saving ? "Saving…" : "Save minimums"}</Button>
      </div>}
      <AlertDialog open={confirmOpen} onOpenChange={(open) => { if (!saving) setConfirmOpen(open); }}>
        <AlertDialogContent className="fp-hod-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Save training minimums?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="max-h-[50vh] space-y-2 overflow-y-auto">
                <p>Review each changed minimum:</p>
                <ul className="list-disc space-y-1 pl-5 text-left">{changes.map(({ group, item, value }) => <li key={`${group.id}:${item.id}`}>{item.name}: {item.required} → {value}</li>)}</ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setConfirmOpen(false)}>Cancel</Button>
            <Button type="button" disabled={saving} onClick={() => void saveChanges()}>{saving ? "Saving…" : "Save changes"}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

export type { MinimumGroup, MinimumItem };
