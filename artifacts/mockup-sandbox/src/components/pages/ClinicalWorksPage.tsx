import * as React from "react";
import { AlertCircle, CheckCircle2, Clock, Edit3, Loader2, PlusCircle, Search, Stethoscope, Trash2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/apiClient";
import { openArogya, publishArogyaContext } from "@/lib/arogya-context";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { getCurrentUser, isDemoMode } from "@/lib/session";
import { getCurrentLogCreateScope, isLogCreateEligible, useLogCreateIntent } from "@/lib/log-create-navigation";
import { takeRelog } from "@/lib/quick-relog";
import { Badge } from "@/components/ui/badge";
import { statusBadgeClasses } from "@/lib/status-styles";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  ResponsiveModal,
  ResponsiveModalClose,
  ResponsiveModalContent,
  ResponsiveModalDescription,
  ResponsiveModalFooter,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
  ResponsiveModalTrigger,
} from "@/components/ui/responsive-modal";
import { useIsMobile } from "@/hooks/use-mobile";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatLogbookDate, todayForInput } from "@/lib/logbook-config";
import { useDepartment } from "@/lib/department-context";
import { voiceLogAiFillableKeys, type VoiceLogExtractResponse } from "@workspace/api-zod";
import { VoiceLogRecorder } from "@/components/VoiceLogRecorder";
import { FreshFormNavigation, FreshFormSection } from "@/components/forms/FreshFormShell";
import { mergeGenericVoiceFields } from "@/lib/voiceLogMerge";

type ClinicalWorkLog = {
  id: number;
  number: number;
  date: string;
  category: string;
  subType: string | null;
  patientAge: string;
  patientSex: "male" | "female" | "other";
  caseNumber: string;
  supervisorId: number | null;
  supervisorName: string | null;
  status: "pending" | "verified" | "rejected";
  facultyRemarks: string | null;
  // Radiology-specific (null for other departments)
  organSystem: string | null;
  clinicalFindings: string | null;
  competency: string | null;
};

const emptyForm = () => ({ date: todayForInput(), category: "", subType: "", patientAge: "", patientSex: "", caseNumber: "", supervisorId: "",
  organSystem: "", clinicalFindings: "", competency: "" });

const CLINICAL_SECTIONS = [
  { id: "clinical-form-work", label: "Work" },
  { id: "clinical-form-patient", label: "Patient" },
  { id: "clinical-form-review", label: "Review" },
] as const;

export function ClinicalWorksPage() {
  const isMobile = useIsMobile();
  const { config, clinicalWorkCategories, clinicalWorkSubtypes, competencyLevels, academicLogbook } = useDepartment();
  const user = React.useMemo(() => getCurrentUser(), []);
  const hideCaseNumber = isDemoMode();
  const [logs, setLogs] = React.useState<ClinicalWorkLog[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [professors, setProfessors] = React.useState<Array<{ id: number; fullName: string }>>([]);
  const [professorsError, setProfessorsError] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);
  useLogCreateIntent(["clinical-work"], () => {
    publishArogyaContext(null);
    setEditId(null);
    setEditRemarks(null);
    setEditStatus(null);
    setForm({ ...emptyForm(), ...takeRelog("clinical-work", getCurrentLogCreateScope()) });
    setOpen(true);
  }, {
    targetPath: "/clinical-works",
    open,
    ready: Boolean(config),
    eligible: isLogCreateEligible({
      action: "clinical-work",
      targetPath: "/clinical-works",
      isStudent: user?.role === "student",
      config,
      demoMode: isDemoMode(),
      academicLogbook,
      clinicalWorkCategoriesCount: clinicalWorkCategories.length,
    }),
  });
  const [form, setForm] = React.useState(emptyForm);
  const [editId, setEditId] = React.useState<number | null>(null);
  const [editRemarks, setEditRemarks] = React.useState<string | null>(null);
  const [editStatus, setEditStatus] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [search, setSearch] = React.useState("");

  const names = React.useMemo(() => new Map([...clinicalWorkCategories, ...clinicalWorkSubtypes].map((item) => [item.value, item.name])), [clinicalWorkCategories, clinicalWorkSubtypes]);
  const subTypesFor = React.useCallback((category: string) => clinicalWorkSubtypes.filter((item) => item.parentValue === category), [clinicalWorkSubtypes]);
  const formSubTypes = subTypesFor(form.category);

  const fetchLogs = React.useCallback(async () => {
    if (!user?.studentProfileId) { setError("Not logged in"); setLoading(false); return; }
    try {
      setLoading(true);
      setError(null);
      const data = await apiGet(`/api/students/${user.studentProfileId}/logs`);
      const sorted = [...(data.clinicalWorkLogs || [])].sort((a: any, b: any) => b.id - a.id);
      setLogs(sorted.map((log: any, index: number) => ({ ...log, number: sorted.length - index })));
    } catch (err: any) {
      setError(err?.message || "Could not load your clinical work");
    } finally {
      setLoading(false);
    }
  }, [user?.studentProfileId]);

  React.useEffect(() => {
    void fetchLogs();
    if (user?.departmentId) {
      apiGet(`/api/departments/${user.departmentId}/professors`).then(setProfessors)
        .catch((err: any) => setProfessorsError(err?.message || "Could not load faculty members"));
    }
  }, [fetchLogs, user?.departmentId]);

  const setField = (field: keyof ReturnType<typeof emptyForm>, value: string) =>
    setForm((current) => field === "category" ? { ...current, category: value, subType: "" } : { ...current, [field]: value });

  const applyMochiDraft = (result: VoiceLogExtractResponse, earlierDraft: Readonly<Record<string, string>>) => {
    if (result.logType !== "clinical-work") return;
    const replaceable: Record<string, string> = { ...(editId ? {} : { date: todayForInput() }), ...earlierDraft };
    const draft = { ...result.fields };
    if (!clinicalWorkCategories.some((item) => item.value === draft.category)) draft.category = null;
    if (!competencyLevels.some((item) => item.value === draft.competency)) draft.competency = null;
    // A sub-type the resident picked pins the category it belongs to.
    const ownSubType = form.subType !== "" && form.subType !== replaceable.subType;
    // Only fields this form shows: it has no organ system control.
    const keys = voiceLogAiFillableKeys("clinical-work").filter((key) =>
      key !== "organSystem" && key !== "subType" && !(key === "category" && ownSubType)
      && (competencyLevels.length > 0 || (key !== "competency" && key !== "clinicalFindings")));
    let next = mergeGenericVoiceFields(form, draft, keys, replaceable).next;
    if (next.category !== form.category) next = { ...next, subType: "" };
    if (subTypesFor(next.category).some((item) => item.value === draft.subType)) {
      next = mergeGenericVoiceFields(next, draft, ["subType"], replaceable).next;
    }
    setForm(next);
  };

  const closeDialog = (value: boolean) => {
    setOpen(value);
    if (!value) {
      publishArogyaContext(null);
      setForm(emptyForm());
      setEditId(null);
      setEditRemarks(null);
      setEditStatus(null);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user?.studentProfileId) return;
    if (!form.category) { toast.error("Select a category"); return; }
    if (formSubTypes.length > 0 && !form.subType) { toast.error("Select a sub-type"); return; }
    if (!form.patientSex) { toast.error("Select the patient's sex"); return; }
    if (!form.supervisorId) { toast.error("Select a reviewing faculty member"); return; }
    // Radiology-specific required fields
    
    if (competencyLevels.length > 0 && !form.competency) { toast.error("Select a competency level"); return; }
    const payload: Record<string, unknown> = {
      date: form.date, category: form.category, subType: form.subType || null,
      patientAge: form.patientAge.trim(), patientSex: form.patientSex,
      caseNumber: form.caseNumber.trim(), supervisorId: Number(form.supervisorId),
      organSystem: form.organSystem || null,
      clinicalFindings: form.clinicalFindings.trim() || null,
      competency: form.competency || null,
    };
    setSubmitting(true);
    try {
      if (editId) await apiPatch(`/api/students/${user.studentProfileId}/clinical-works/${editId}`, payload);
      else await apiPost(`/api/students/${user.studentProfileId}/clinical-works`, payload);
      toast.success(
        editStatus === "rejected"
          ? "Clinical work resubmitted for faculty review"
          : editId
          ? "Clinical work updated"
          : "Clinical work sent to faculty"
      );
      closeDialog(false);
      await fetchLogs();
    } catch (err: any) {
      toast.error(err?.message || "Could not save this entry");
    } finally {
      setSubmitting(false);
    }
  };

  const remove = async (id: number) => {
    if (!user?.studentProfileId || !window.confirm("Delete this entry? This cannot be undone.")) return;
    try {
      await apiDelete(`/api/students/${user.studentProfileId}/clinical-works/${id}`);
      setLogs((current) => current.filter((log) => log.id !== id));
      toast.success("Entry deleted");
    } catch (err: any) {
      toast.error(err?.message || "Could not delete this entry");
    }
  };

  const startEdit = (log: ClinicalWorkLog) => {
    publishArogyaContext({ log: { type: "clinical-work", id: Number(log.id) } });
    setEditId(log.id);
    setEditRemarks(log.facultyRemarks || null);
    setEditStatus(log.status);
    setForm({ date: log.date, category: log.category, subType: log.subType || "", patientAge: log.patientAge, patientSex: log.patientSex,
      caseNumber: log.caseNumber, supervisorId: log.supervisorId ? String(log.supervisorId) : "",
      organSystem: log.organSystem || "", clinicalFindings: log.clinicalFindings || "", competency: log.competency || "" });
    setOpen(true);
  };

  const label = (log: ClinicalWorkLog) => ({ category: names.get(log.category) ?? log.category, subType: log.subType ? names.get(log.subType) ?? log.subType : null });
  const term = search.trim().toLowerCase();
  const filtered = logs.filter((log) => {
    if (!term) return true;
    const { category, subType } = label(log);
    return [log.number, category, subType, hideCaseNumber ? null : log.caseNumber, log.supervisorName]
      .some((value) => value != null && String(value).toLowerCase().includes(term));
  });
  const counts = new Map<string, number>();
  logs.filter((log) => log.status !== "rejected").forEach((log) => counts.set(log.category, (counts.get(log.category) ?? 0) + 1));
  // Verified entries per category: all of them for an overall minimum, this month's for a monthly one.
  const thisMonth = todayForInput().slice(0, 7);
  const verifiedCounts = new Map<string, { total: number; month: number }>();
  logs.filter((log) => log.status === "verified").forEach((log) => {
    const current = verifiedCounts.get(log.category) ?? { total: 0, month: 0 };
    verifiedCounts.set(log.category, { total: current.total + 1, month: current.month + (log.date.startsWith(thisMonth) ? 1 : 0) });
  });

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <p className="page-eyebrow">Imaging and procedures</p>
          <h2 className="page-title mt-1">Clinical work</h2>
          <p className="mt-2 max-w-2xl text-sm text-helper">Log each study or procedure you performed and send it to a faculty member for verification.</p>
        </div>
        <ResponsiveModal presentation="form" open={open} unsavedKey={JSON.stringify(form)} onOpenChange={closeDialog}>
          <ResponsiveModalTrigger asChild>
            <Button disabled={clinicalWorkCategories.length === 0}><PlusCircle className="h-4 w-4" /> Log clinical work</Button>
          </ResponsiveModalTrigger>
          <ResponsiveModalContent className="fp-form-dialog fp-form-entry max-h-[90vh] overflow-y-auto rounded-2xl bg-white sm:max-w-2xl">
            <ResponsiveModalHeader>
              <ResponsiveModalTitle className="flex items-center gap-2 text-xl"><Stethoscope className="h-5 w-5 text-forest" /> {editStatus === "rejected" ? "Resubmit clinical work" : editId ? "Edit clinical work" : "New clinical work"}</ResponsiveModalTitle>
              <ResponsiveModalDescription>{editStatus === "rejected" ? "Review the faculty feedback below, edit the details, and resubmit for verification." : "All fields are required."}</ResponsiveModalDescription>
            </ResponsiveModalHeader>
            <form onSubmit={submit} className="space-y-5">
              {editStatus === "rejected" && (
                <div className="rounded-xl border border-status-border bg-status p-3.5 text-xs text-status-foreground">
                  <div className="flex items-center gap-1.5 font-semibold text-status-foreground">
                    <AlertCircle className="h-4 w-4 shrink-0 text-status-foreground" />
                    <span>Faculty Feedback / Revision Reason:</span>
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap rounded-lg bg-card p-2.5 text-ink border border-status-border font-medium leading-relaxed">
                    {editRemarks || "No specific feedback was provided. Please verify the entry details and resubmit."}
                  </p>
                </div>
              )}
              {user?.studentProfileId ? (
                <VoiceLogRecorder studentId={user.studentProfileId} logType="clinical-work" disabled={submitting} onExtracted={applyMochiDraft} freshForm={isMobile} />
              ) : null}
              <FreshFormNavigation mobile={isMobile} sections={CLINICAL_SECTIONS} />
              <FreshFormSection mobile={isMobile} section={CLINICAL_SECTIONS[0]}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Category" htmlFor="cw-category">
                    <Select value={form.category} onValueChange={(value) => setField("category", value)}>
                      <SelectTrigger id="cw-category"><SelectValue placeholder="Select a category" /></SelectTrigger>
                      <SelectContent>
                        {clinicalWorkCategories.map((item) => <SelectItem key={item.value} value={item.value}>{item.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </Field>
                  {formSubTypes.length > 0 && (
                    <Field label="Sub-type" htmlFor="cw-subtype">
                      <Select value={form.subType} onValueChange={(value) => setField("subType", value)}>
                        <SelectTrigger id="cw-subtype"><SelectValue placeholder="Select a sub-type" /></SelectTrigger>
                        <SelectContent>
                          {formSubTypes.map((item) => <SelectItem key={item.value} value={item.value}>{item.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </Field>
                  )}
                </div>
              </FreshFormSection>
              <FreshFormSection mobile={isMobile} section={CLINICAL_SECTIONS[1]}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Date" htmlFor="cw-date"><Input id="cw-date" type="date" value={form.date} onChange={(e) => setField("date", e.target.value)} required /></Field>
                  <Field label="Case number" htmlFor="cw-case"><Input id="cw-case" inputMode="numeric" value={form.caseNumber} onChange={(e) => setField("caseNumber", e.target.value)} required maxLength={160} /></Field>
                  <Field label="Age" htmlFor="cw-age"><Input id="cw-age" value={form.patientAge} onChange={(e) => setField("patientAge", e.target.value)} placeholder="e.g. 45 years" required maxLength={160} /></Field>
                  <Field label="Sex" htmlFor="cw-sex">
                    <Select value={form.patientSex} onValueChange={(value) => setField("patientSex", value)}>
                      <SelectTrigger id="cw-sex"><SelectValue placeholder="Select" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="male">Male</SelectItem>
                        <SelectItem value="female">Female</SelectItem>
                        <SelectItem value="other">Other</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              </FreshFormSection>
              <FreshFormSection mobile={isMobile} section={CLINICAL_SECTIONS[2]}>
                <Field label="Reviewing faculty member" htmlFor="cw-supervisor">
                  {professorsError ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <p role="alert" className="text-sm text-status-foreground">{professorsError}</p>
                      <Button type="button" variant="outline" size="sm" onClick={openArogya}>Ask Mochi about this</Button>
                    </div>
                  ) : (
                    <Select value={form.supervisorId} onValueChange={(value) => setField("supervisorId", value)}>
                      <SelectTrigger id="cw-supervisor"><SelectValue placeholder="Select a faculty member" /></SelectTrigger>
                      <SelectContent>
                        {professors.map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.fullName}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
                {/* Radiology-specific fields — only shown when the department has organ system options */}
                {competencyLevels.length > 0 && (
                  <>
                    <div className="grid gap-4 sm:grid-cols-2">
                    
                      {competencyLevels.length > 0 && (
                        <Field label="Competency Level *" htmlFor="cw-competency">
                          <Select value={form.competency} onValueChange={(value) => setField("competency", value)}>
                            <SelectTrigger id="cw-competency"><SelectValue placeholder="Select competency" /></SelectTrigger>
                            <SelectContent>
                              {competencyLevels.map((item) => <SelectItem key={item.value} value={item.value}>{item.name}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </Field>
                      )}
                    </div>
                    <details open={!isMobile} className="rounded-xl border border-line-soft bg-mist/30 p-3 md:border-0 md:bg-transparent md:p-0">
                      <summary className="cursor-pointer select-none text-xs font-semibold uppercase tracking-wide text-forest md:hidden">
                        Clinical Findings (optional)
                      </summary>
                      <div className="mt-3 md:mt-0">
                        <Field label="Clinical Findings" htmlFor="cw-findings">
                          <Textarea id="cw-findings" value={form.clinicalFindings}
                            onChange={(e) => setField("clinicalFindings", e.target.value)}
                            placeholder="Record what was found on the imaging study or procedure…"
                            maxLength={5000} className="min-h-[80px] resize-y" />
                        </Field>
                      </div>
                    </details>
                  </>
                )}
              </FreshFormSection>
              <ResponsiveModalFooter className="sticky bottom-0 z-10 -mx-4 border-t border-line-soft bg-card/95 px-4 py-3 backdrop-blur md:static md:mx-0 md:border-0 md:bg-transparent md:p-0">
                <ResponsiveModalClose asChild><Button type="button" variant="outline" disabled={submitting}>Cancel</Button></ResponsiveModalClose>
                <Button 
                  type="submit" 
                  className={editStatus === "rejected" ? "bg-destructive hover:bg-deep text-white" : ""}
                  disabled={submitting}
                >
                  {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {editStatus === "rejected" ? (
                    <>
                      <RotateCcw className="mr-1.5 h-4 w-4" /> Resubmit for review
                    </>
                  ) : editId ? (
                    "Save changes"
                  ) : (
                    "Send to faculty"
                  )}
                </Button>
              </ResponsiveModalFooter>
            </form>
          </ResponsiveModalContent>
        </ResponsiveModal>
      </div>

      {clinicalWorkCategories.length === 0 && (
        <p className="rounded-xl bg-mist p-4 text-sm text-forest">Your HOD has not set up clinical work categories yet.</p>
      )}

      {!loading && !error && clinicalWorkCategories.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {clinicalWorkCategories.map((item) => {
            // A minimum of 0 means the HOD has not made this category mandatory.
            const logged = counts.get(item.value) ?? 0;
            const monthly = item.period === "month";
            const verified = (monthly ? verifiedCounts.get(item.value)?.month : verifiedCounts.get(item.value)?.total) ?? 0;
            const hasMinimum = item.required > 0;
            const done = hasMinimum && verified >= item.required;
            const pct = hasMinimum ? Math.min(Math.round((verified / item.required) * 100), 100) : 0;
            return (
              <div key={item.value} className={`rounded-xl border p-4 ${done ? "border-status-border bg-status" : "border-line-soft bg-white"}`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 break-words text-xs font-semibold leading-snug text-ink">{item.name}</p>
                  {done && <CheckCircle2 className="h-4 w-4 shrink-0 text-status-foreground" />}
                </div>
                <p className="mt-2 text-xl font-bold text-ink">{logged}</p>
                {hasMinimum ? (
                  <>
                    <p className="text-[11px] text-helper">{verified} of {item.required} verified{monthly ? " this month" : ""}</p>
                    <div className="mt-2 h-1.5 w-full rounded-full bg-sage">
                      <div className={`h-1.5 rounded-full transition-all ${done ? "bg-forest" : "bg-forest"}`} style={{ width: `${pct}%` }} />
                    </div>
                  </>
                ) : (
                  <p className="text-[11px] text-helper">No minimum set</p>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Card>
        <CardHeader className="flex flex-col justify-between gap-4 border-b border-line-soft md:flex-row md:items-center">
          <div className="relative w-full max-w-md">
            <Search className="absolute left-3 top-3 h-4 w-4 text-forest" aria-hidden />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} className="h-11 pl-9" aria-label="Search clinical work"
              placeholder={hideCaseNumber ? "Search category or sub-type..." : "Search category, sub-type or case number..."} />
          </div>
          {!loading && !error && <Badge variant="outline" className="w-fit border-line-soft bg-mist px-3 py-1 text-forest">{logs.length} logged</Badge>}
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex h-48 flex-col items-center justify-center gap-3" role="status">
              <Loader2 className="h-8 w-8 animate-spin text-forest" />
              <p className="text-sm text-helper">Loading clinical work...</p>
            </div>
          ) : error ? (
            <div className="p-4 sm:p-6">
              <MochiFetchError
                title="Unable to load clinical work"
                message={error}
                onRetry={() => void fetchLogs()}
                retrying={loading}
                secondaryAction={{ label: "Ask Mochi about this", onClick: () => openArogya() }}
                scope="clinical-works"
                className="min-h-0 border-none shadow-none"
              />
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center gap-2 text-center">
              <p className="text-base font-semibold text-ink">{logs.length === 0 ? "No clinical work logged yet" : "No entries match your search"}</p>
              <p className="max-w-sm text-sm text-helper">{logs.length === 0 ? "Use “Log clinical work” to add your first entry." : "Clear the search to see every entry."}</p>
            </div>
          ) : (
              <>
                <div className="space-y-3 p-3 md:hidden">
                  {filtered.map((log) => {
                    const { category, subType } = label(log);
                    return (
                      <div key={log.id} className="rounded-xl border border-line-soft bg-white p-3.5 shadow-sm space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-helper">
                              <span className="font-bold text-ink">#{log.number}</span>
                              <span>{formatLogbookDate(log.date)}</span>
                              {!hideCaseNumber && log.caseNumber && <span className="font-semibold text-forest">· {log.caseNumber}</span>}
                            </div>
                            <p className="mt-1 font-semibold text-ink">{category}</p>
                            {subType && <p className="text-xs text-helper">{subType}</p>}
                            <p className="mt-1 text-xs text-soft-ink capitalize">
                              {log.patientAge} / {log.patientSex}
                              {log.supervisorName ? ` · ${log.supervisorName}` : ""}
                            </p>
                          </div>
                          <div className="shrink-0">{statusBadge(log.status)}</div>
                        </div>
                        {log.status !== "pending" && log.facultyRemarks && (
                          <p className={`truncate rounded-lg px-2.5 py-1.5 text-xs ${log.status === "rejected" ? "bg-status text-status-foreground font-medium" : "bg-mist/50 text-soft-ink"}`}>
                            {log.facultyRemarks}
                          </p>
                        )}
                        {(log.status === "rejected" || log.status === "pending") && (
                          <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-line-soft/60">
                            {log.status === "rejected" ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="min-h-[44px] border-status-border text-status-foreground bg-status hover:bg-status hover:text-status-foreground font-semibold text-xs gap-1.5 px-3"
                                onClick={() => startEdit(log)}
                              >
                                <RotateCcw className="h-3.5 w-3.5" /> Resubmit
                              </Button>
                            ) : (
                              <>
                                <Button variant="outline" size="sm" aria-label={`Edit entry ${log.number}`} className="min-h-[44px] text-forest border-line-soft hover:bg-mist" onClick={() => startEdit(log)}>
                                  <Edit3 className="mr-1.5 h-4 w-4" /> Edit
                                </Button>
                                <Button variant="ghost" size="sm" aria-label={`Delete entry ${log.number}`} className="min-h-[44px] text-status-foreground hover:bg-status hover:text-status-foreground" onClick={() => void remove(log.id)}>
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="hidden md:block">
                  <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Number</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Category</TableHead>
                  {!hideCaseNumber && <TableHead>Case number</TableHead>}
                  <TableHead>Age / Sex</TableHead>
                  
                  {competencyLevels.length > 0 && <TableHead>Competency</TableHead>}
                  <TableHead>Faculty</TableHead>
                  <TableHead>Remarks</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((log) => {
                  const { category, subType } = label(log);
                  return (
                    <TableRow key={log.id}>
                      <TableCell className="font-bold">{log.number}</TableCell>
                      <TableCell>{formatLogbookDate(log.date)}</TableCell>
                      <TableCell>
                        <p className="font-semibold text-ink">{category}</p>
                        {subType && <p className="text-xs text-helper">{subType}</p>}
                      </TableCell>
                      {!hideCaseNumber && <TableCell className="font-semibold text-forest">{log.caseNumber}</TableCell>}
                      <TableCell className="capitalize">{log.patientAge} / {log.patientSex}</TableCell>
                      
                      {competencyLevels.length > 0 && <TableCell className="text-xs text-soft-ink">{log.competency ?? <span className="text-helper">—</span>}</TableCell>}
                      <TableCell>{log.supervisorName ?? "—"}</TableCell>
                      <TableCell className="max-w-[180px] text-xs">
                        {log.status === "pending" ? <span className="text-helper">—</span>
                          : <span title={log.facultyRemarks || "No remark"} className={`block truncate ${log.status === "rejected" && log.facultyRemarks ? "font-medium text-status-foreground" : "text-soft-ink"}`}>{log.facultyRemarks || "No remark"}</span>}
                      </TableCell>
                      <TableCell>{statusBadge(log.status)}</TableCell>
                      <TableCell className="text-right">
                        {log.status === "rejected" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="border-status-border text-status-foreground bg-status hover:bg-status hover:text-status-foreground font-semibold text-xs gap-1.5 h-8 px-2.5"
                            onClick={() => startEdit(log)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Resubmit
                          </Button>
                        ) : log.status === "pending" ? (
                          <div className="flex items-center justify-end gap-1">
                            <Button variant="ghost" size="sm" aria-label={`Edit entry ${log.number}`} className="text-forest hover:bg-mist hover:text-forest" onClick={() => startEdit(log)}><Edit3 className="h-4 w-4" /></Button>
                            <Button variant="ghost" size="sm" aria-label={`Delete entry ${log.number}`} className="text-status-foreground hover:bg-status hover:text-status-foreground" onClick={() => void remove(log.id)}><Trash2 className="h-4 w-4" /></Button>
                          </div>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
                  </Table>
                </div>
              </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return <div className="space-y-2"><Label htmlFor={htmlFor}>{label}</Label>{children}</div>;
}

function statusBadge(status: ClinicalWorkLog["status"]) {
  if (status === "verified") return <Badge className={statusBadgeClasses("verified")}><CheckCircle2 className="mr-1 h-3 w-3" /> Verified</Badge>;
  if (status === "rejected") return <Badge className={statusBadgeClasses("rejected")}><AlertCircle className="mr-1 h-3 w-3" /> Rejected</Badge>;
  return <Badge className={statusBadgeClasses("pending")}><Clock className="mr-1 h-3 w-3" /> Pending</Badge>;
}
