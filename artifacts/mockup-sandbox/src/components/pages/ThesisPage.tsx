import * as React from "react";
import { Edit3 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatLogbookDate } from "@/lib/logbook-config";
import { apiGet, apiPost } from "@/lib/apiClient";
import { getCurrentUser, isDemoMode } from "@/lib/session";
import { useDepartment } from "@/lib/department-context";
import { isLogCreateEligible, useLogCreateIntent } from "@/lib/log-create-navigation";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import type { VoiceLogExtractResponse } from "@workspace/api-zod";
import { VoiceLogRecorder } from "@/components/VoiceLogRecorder";
import { FreshFormNavigation, FreshFormSection } from "@/components/forms/FreshFormShell";
import { useIsMobile } from "@/hooks/use-mobile";
import { mergeGenericVoiceFields } from "@/lib/voiceLogMerge";

const dateFields = [
  ["protocolSubmissionDate", "Protocol submission"], ["iecClearanceDate", "IEC clearance"],
  ["dataCollectionStartDate", "Data collection start"], ["dataCollectionEndDate", "Data collection end"],
  ["submissionDate", "Thesis submission"],
] as const;
type DateKey = typeof dateFields[number][0];
type Thesis = { thesisTitle: string; guideId: number | null; coGuideId: number | null } & Record<DateKey, string | null>;
type Faculty = { id: number; fullName: string };
const emptyThesis: Thesis = { thesisTitle: "", guideId: null, coGuideId: null, protocolSubmissionDate: null,
  iecClearanceDate: null, dataCollectionStartDate: null, dataCollectionEndDate: null, submissionDate: null };

const THESIS_SECTIONS = [
  { id: "thesis-form-guides", label: "Topic & guides" },
  { id: "thesis-form-dates", label: "Milestones" },
] as const;

export function ThesisPage() {
  return <ThesisPageView mochiWrite />;
}

// `mochiWrite` is opt-in because the Psychiatry workspace reuses this view without it.
export function ThesisPageView({ hiddenMilestones, mochiWrite = false }: { hiddenMilestones?: readonly string[]; mochiWrite?: boolean }) {
  const isMobile = useIsMobile();
  const visibleDateFields = hiddenMilestones?.length ? dateFields.filter(([key]) => !hiddenMilestones.includes(key)) : dateFields;
  const user = getCurrentUser()!;
  const { config, academicLogbook } = useDepartment();
  const isPubOnly = config?.enabledFeatures?.publicationsOnly;
  const label = (config?.enabledFeatures?.useThesisAndPublicationsLabel || isPubOnly) ? "Thesis and Publications" : "Thesis";
  const base = `/api/students/${user.studentProfileId}`;
  const [thesis, setThesis] = React.useState<Thesis | null>(null);
  const [draft, setDraft] = React.useState<Thesis>(emptyThesis);
  const [faculty, setFaculty] = React.useState<Faculty[]>([]);
  const [thesisOpen, setThesisOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const openThesisEditor = React.useCallback(() => {
    setDraft(thesis || emptyThesis);
    setThesisOpen(true);
  }, [thesis]);
  useLogCreateIntent(["thesis"], openThesisEditor, {
    targetPath: "/thesis",
    open: thesisOpen,
    ready: Boolean(config) && !loading && !error,
    eligible: isLogCreateEligible({
      action: "thesis",
      targetPath: "/thesis",
      isStudent: user?.role === "student",
      config,
      demoMode: isDemoMode(),
      academicLogbook,
    }),
  });
  const load = React.useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [research, staff] = await Promise.all([
        apiGet<{ data: Thesis | null }>(`${base}/thesis`),
        apiGet<Faculty[]>(`/api/departments/${user.departmentId}/professors`),
      ]);
      setThesis(research.data); setFaculty(staff);
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to load thesis"); }
    finally { setLoading(false); }
  }, [base, user.departmentId]);
  React.useEffect(() => { void load(); }, [load]);

  function applyMochiDraft(result: VoiceLogExtractResponse, earlierDraft: Readonly<Record<string, string>>) {
    if (result.logType !== "thesis") return;
    const shown = ["thesisTitle", ...(isPubOnly ? [] : visibleDateFields.map(([key]) => key))];
    const current = { thesisTitle: draft.thesisTitle, ...Object.fromEntries(visibleDateFields.map(([key]) => [key, draft[key] ?? ""])) };
    const { next, filled } = mergeGenericVoiceFields<Record<string, string>>(current, result.fields, shown, earlierDraft);
    setDraft({ ...draft, ...Object.fromEntries(filled.map((key) => [key, next[key]])) });
  }
  async function saveThesis(event: React.FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      const body = { thesisTitle: draft.thesisTitle, guideId: draft.guideId, coGuideId: draft.coGuideId,
        ...Object.fromEntries(dateFields.map(([key]) => [key, draft[key] ?? null])) };
      await apiPost(`${base}/thesis`, body);
      setThesisOpen(false); toast.success(isPubOnly ? "Publication saved" : "Thesis milestones saved"); await load();
    } catch (err) { toast.error(err instanceof Error ? err.message : "Unable to save data"); }
    finally { setBusy(false); }
  }
  const guideName = (id: number | null) => faculty.find((person) => person.id === id)?.fullName || (id ? "Inactive faculty member" : "Not selected");
  return <div className="space-y-6 pb-12">
    <div><p className="page-eyebrow">Research</p><h2 className="page-title mt-1">{label}</h2>
      <p className="mt-2 text-sm text-helper">{isPubOnly ? "Record your thesis and publications." : "Record your research timeline and milestones."}</p></div>
    {error && (
      <MochiFetchError
        title="Unable to load research details"
        message={error}
        onRetry={load}
        retrying={loading}
        scope="thesis"
        className="min-h-0"
      />
    )}
    {loading ? <p role="status">Loading?</p> : !error && <>
      <Card data-tour="student-thesis" className="overflow-hidden border-card-edge bg-card">
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
          <div><p className="page-eyebrow">{isPubOnly ? "Publication details" : "Thesis milestone tracker"}</p>
            <CardTitle className="mt-2 max-w-3xl text-xl">{thesis?.thesisTitle || (isPubOnly ? "No publications recorded yet" : "No thesis recorded yet")}</CardTitle>
            {!isPubOnly && thesis && <p className="mt-2 text-sm text-soft-ink">Guide: {guideName(thesis.guideId)} | Co-guide: {guideName(thesis.coGuideId)}</p>}
            {thesis && (thesis as any).facultyRemarks && (
              <div className="mt-2 rounded-lg border border-status-border bg-status px-3 py-2">
                <p className="text-xs font-semibold text-status-foreground">Guide remarks</p>
                <p className="mt-0.5 text-xs text-status-foreground">{(thesis as any).facultyRemarks}</p>
              </div>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={openThesisEditor}><Edit3 className="h-4 w-4" /> {thesis ? "Edit" : "Add"}</Button>
        </CardHeader>
        {!isPubOnly && (
          <CardContent className={`grid gap-4 sm:grid-cols-2 ${visibleDateFields.length <= 3 ? "lg:grid-cols-3" : "lg:grid-cols-5"}`}>
            {visibleDateFields.map(([key, label]) => <div key={key} className="rounded-xl border border-line-soft p-4">
              <p className="text-xs font-semibold text-helper">{label}</p><p className="mt-2 text-sm">{thesis?.[key] ? formatLogbookDate(thesis[key]!) : "Not recorded"}</p>
            </div>)}
          </CardContent>
        )}
      </Card>
    </>}
    <Dialog open={thesisOpen} onOpenChange={(open) => { if (!busy) setThesisOpen(open); }}>
      <DialogContent data-mobile-form={isMobile || undefined} onInteractOutside={(event) => event.preventDefault()} className="fp-form-dialog fp-form-entry max-h-[90vh] overflow-y-auto bg-white sm:max-w-2xl">
        <DialogHeader><DialogTitle>{isPubOnly ? "Edit publications" : "Edit thesis milestones"}</DialogTitle><DialogDescription>{isPubOnly ? "Enter your publication details." : "Choose guides from your department. Leave unknown dates blank."}</DialogDescription></DialogHeader>
        <form onSubmit={saveThesis} className="space-y-4">
          {mochiWrite && user.studentProfileId ? (
            <VoiceLogRecorder studentId={user.studentProfileId} logType="thesis" disabled={busy} onExtracted={applyMochiDraft} freshForm={isMobile} />
          ) : null}
          <FreshFormNavigation mobile={isMobile && !isPubOnly} sections={THESIS_SECTIONS} />
          <FreshFormSection mobile={isMobile} section={isPubOnly ? undefined : THESIS_SECTIONS[0]}>
            <Field label={isPubOnly ? "Publication Details" : "Topic"}><Input required maxLength={4000} value={draft.thesisTitle} onChange={(e) => setDraft({ ...draft, thesisTitle: e.target.value })} /></Field>
            {!isPubOnly && (
              <div className="grid gap-4 sm:grid-cols-2">{(["guideId", "coGuideId"] as const).map((key) => <Field key={key} label={key === "guideId" ? "Guide" : "Co-guide (optional)"}>
                <select className="h-10 w-full rounded-md border bg-white px-3 text-sm" required={key === "guideId"} value={draft[key] ?? ""} onChange={(e) => setDraft({ ...draft, [key]: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Select faculty</option>{faculty.map((person) => <option key={person.id} value={person.id}>{person.fullName}</option>)}
                </select>
              </Field>)}</div>
            )}
          </FreshFormSection>
          {!isPubOnly && (
            <FreshFormSection mobile={isMobile} section={THESIS_SECTIONS[1]}>
              <div className="grid gap-4 sm:grid-cols-2">{visibleDateFields.map(([key, label]) => <Field key={key} label={label}>
                <Input type="date" value={draft[key] || ""} onChange={(e) => setDraft({ ...draft, [key]: e.target.value || null })} />
              </Field>)}</div>
            </FreshFormSection>
          )}
          <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setThesisOpen(false)}>Cancel</Button><Button type="submit" disabled={busy || (!isPubOnly && !faculty.length)}>{busy ? "Saving?" : (isPubOnly ? "Save publications" : "Save milestones")}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}

function Field({ label, children }: { label: string; children: React.ReactElement }) {
  const id = React.useId();
  return <div className="space-y-2"><Label htmlFor={id}>{label}</Label>{React.cloneElement(children as React.ReactElement<{ id: string }>, { id })}</div>;
}
