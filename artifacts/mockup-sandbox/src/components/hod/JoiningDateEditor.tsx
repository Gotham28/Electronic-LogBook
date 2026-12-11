import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatLogbookDate } from "@/lib/logbook-config";
import { isoToIstDateTimeInput } from "@/lib/maintenanceTime";
import { updateStudentDateOfJoining } from "@/lib/apiClient";

export function JoiningDateEditor({
  studentId,
  value,
  onSaved,
}: {
  studentId: number;
  value: string | undefined;
  onSaved: () => void | Promise<void>;
}) {
  const initialValue = typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : "";
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(initialValue);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);

  const startEditing = () => {
    setDraft(initialValue);
    setSaveError(null);
    setEditing(true);
  };

  const cancelEditing = () => {
    setEditing(false);
    setSaveError(null);
    setDraft(initialValue);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !draft) return;
    setSaving(true);
    setSaveError(null);
    try {
      await updateStudentDateOfJoining(studentId, draft);
      await onSaved();
      setEditing(false);
    } catch (err: unknown) {
      const message =
        err && typeof err === "object" && "message" in err && typeof err.message === "string"
          ? err.message.trim()
          : "";
      setSaveError(message || "Could not update the date of joining");
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-ink whitespace-nowrap">{formatLogbookDate(value)}</span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label="Edit date of joining"
          onClick={startEditing}
          className="min-h-[44px] md:min-h-8"
        >
          Edit
        </Button>
      </div>
    );
  }

  const maxDate = isoToIstDateTimeInput(new Date()).slice(0, 10);

  return (
    <form noValidate onSubmit={handleSave} className="space-y-2">
      <Input
        type="date"
        aria-label="Date of joining"
        max={maxDate}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        disabled={saving}
        className="h-11 w-full min-w-[145px] rounded-lg px-2.5 py-1 text-sm md:h-8 md:w-auto md:text-xs"
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="submit"
          size="sm"
          disabled={saving || !draft}
          className="min-h-[44px] md:min-h-8"
        >
          Save
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={saving}
          onClick={cancelEditing}
          className="min-h-[44px] md:min-h-8"
        >
          Cancel
        </Button>
      </div>
      {saveError && (
        <p
          role="alert"
          className="rounded-md border border-status-border bg-status px-2.5 py-1.5 text-xs font-medium text-status-foreground"
        >
          {saveError}
        </p>
      )}
    </form>
  );
}
