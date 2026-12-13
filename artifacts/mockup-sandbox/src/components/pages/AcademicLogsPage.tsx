import * as React from "react";
import { Link } from "wouter";
import { AlertCircle, CheckCircle2, Clock, GraduationCap, PlusCircle, Loader2, Edit3, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { apiGet, apiPost, apiPatch } from "@/lib/apiClient";
import { openArogya, publishArogyaContext } from "@/lib/arogya-context";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { getCurrentUser, isDemoMode } from "@/lib/session";
import { getCurrentLogCreateScope, isLogCreateEligible, useLogCreateIntent } from "@/lib/log-create-navigation";
import { takeRelog } from "@/lib/quick-relog";
import { Badge } from "@/components/ui/badge";
import { statusBadgeClasses } from "@/lib/status-styles";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { MobileRecordFilters, useMobileRecordFilters } from "@/components/MobileRecordFilters";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Textarea } from "@/components/ui/textarea";
import { formatLogbookDate, todayForInput } from "@/lib/logbook-config";
import { useDepartment } from "@/lib/department-context";
import { academicFieldVisible, academicSectionForRecord, academicSectionName, readAcademicRecord, validateAcademicRecord, writeAcademicRecord, type AcademicLogbookSection } from "@/lib/academic-logbook";
import { AcademicRecordFields } from "@/components/AcademicRecordFields";
import { AcademicRecordDetails } from "@/components/AcademicRecordDetails";
import { categorySections, filterAcademicLogs, logbookCategory } from "@/lib/academic-navigation";
import type { VoiceLogExtractResponse } from "@workspace/api-zod";
import { VoiceLogRecorder } from "@/components/VoiceLogRecorder";
import { FreshFormNavigation, FreshFormSection } from "@/components/forms/FreshFormShell";
import { mergeGenericVoiceFields } from "@/lib/voiceLogMerge";

type AcademicLog = {
  number: number;
  date: string;
  type: string;
  presentationType: string;
  description?: string | null;
  topic: string;
  faculty: string;
  facultyRemarks?: string | null;
  status: "pending" | "verified" | "rejected";
};




const ACADEMIC_SECTIONS = [
  { id: "academic-form-activity", label: "Activity" },
  { id: "academic-form-details", label: "Details" },
  { id: "academic-form-review", label: "Review" },
] as const;

export function AcademicLogsPage({ categoryId }: { categoryId?: string } = {}) {
  const isMobile = useIsMobile();
  const mobileFilters = useMobileRecordFilters();
  const { academics: configuredAcademicOptions, config, academicLogbook } = useDepartment();
  const [selectedYear, setSelectedYear] = React.useState("all");
  const category = logbookCategory(academicLogbook, categoryId);
  const sections = categorySections(academicLogbook, categoryId);
  const configuredOptions = configuredAcademicOptions.filter((option) => (!categoryId || !!category?.sectionValues.includes(option.value))
    && !academicLogbook?.sections.some((section) => section.value === option.value && section.archived));
  const academicOptions = [...configuredOptions, ...sections
    .filter((section) => !configuredAcademicOptions.some((option) => option.value === section.value))
    .map((section, index) => ({ id: -index - 1, name: section.name || section.value, value: section.value, required: 0, period: "total" as const }))];
  const [open, setOpen] = React.useState(false);
  const [logs, setLogs] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [form, setForm] = React.useState({
    date: todayForInput(),
    type: "",
    presentationType: "",
    topic: "",
    description: "",
    supervisorId: "",
    trainingYear: "",
  });
  const [recordValues, setRecordValues] = React.useState<Record<string, string>>({});
  const [recordSection, setRecordSection] = React.useState<AcademicLogbookSection | undefined>();
  const [formError, setFormError] = React.useState("");
  const formErrorRef = React.useRef<HTMLParagraphElement>(null);
  const section = recordSection?.value === form.type ? recordSection : academicLogbook?.sections.find((item) => item.value === form.type);
  const availableOptions = academicOptions.filter((option) => !form.trainingYear
    || !academicLogbook?.sections.some((item) => item.value === option.value)
    || academicLogbook.sections.some((item) => item.value === option.value && item.years.includes(Number(form.trainingYear))));
  const [editLogId, setEditLogId] = React.useState<number | null>(null);
  const [editLogRemarks, setEditLogRemarks] = React.useState<string | null>(null);
  const [editLogStatus, setEditLogStatus] = React.useState<string | null>(null);

  const startEditAcademic = (log: any) => {
    setEditLogId(log.id);
    setEditLogRemarks(log.facultyRemarks || null);
    setEditLogStatus(log.status);
    publishArogyaContext({ log: { type: "academic", id: Number(log.id) } });
    const record = readAcademicRecord(log.description);
    setRecordSection(academicSectionForRecord(academicLogbook, log.activityType, log.description));
    setRecordValues(record?.values ?? {});
    setFormError("");
    setForm({
      date: log.date,
      type: log.activityType || log.type,
      presentationType: log.presentationType === "—" ? "" : (log.presentationType || ""),
      topic: log.topic || "",
      supervisorId: String(log.supervisorId || ""),
      description: record?.notes ?? log.description ?? "",
      trainingYear: record ? String(record.trainingYear) : ""
    });
    setOpen(true);
  };

  const user = React.useMemo(() => getCurrentUser(), []);
  const [professors, setProfessors] = React.useState<any[]>([]);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  React.useEffect(() => { if (formError) formErrorRef.current?.focus(); }, [formError]);

  const openNewLog = (type = "", openDialog = true) => {
    setEditLogId(null);
    setEditLogRemarks(null);
    setEditLogStatus(null);
    setForm({ date: todayForInput(), type, presentationType: "", topic: "", description: "", supervisorId: "",
      trainingYear: selectedYear === "all" ? "" : selectedYear });
    setRecordValues({});
    setRecordSection(undefined);
    setFormError("");
    publishArogyaContext(null);
    if (openDialog) setOpen(true);
  };
  const academicTargetPath = categoryId ? `/academics/${categoryId}` : "/academics";
  useLogCreateIntent(["academic"], () => {
    openNewLog("", true);
    // Quick re-log: an empty form plus the earlier entry's configured choices.
    const relog = takeRelog("academic", getCurrentLogCreateScope());
    if (relog) setForm((current) => ({ ...current, ...relog }));
  }, {
    targetPath: academicTargetPath,
    open,
    ready: Boolean(config),
    eligible: isLogCreateEligible({
      action: "academic",
      targetPath: academicTargetPath,
      isStudent: user?.role === "student",
      config,
      demoMode: isDemoMode(),
      academicLogbook,
      academics: configuredAcademicOptions,
    }),
  });
  const visibleLogs = filterAcademicLogs(logs, academicLogbook, categoryId, selectedYear);
  const mobileLogs = mobileFilters.filter(visibleLogs, (log) => [log.topic, log.type, log.activityType, log.faculty, log.date].join(" "));



  const fetchLogs = React.useCallback(async () => {
    if (!user?.studentProfileId) {
      setError("Not logged in");
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const data = await apiGet(`/api/students/${user.studentProfileId}/logs`);
      const sortedLogs = (data.academicLogs || []).sort((a: any, b: any) => b.id - a.id);
      setLogs(sortedLogs.map((log: any, index: number) => ({ 
        ...log, 
        number: sortedLogs.length - index,
        type: academicSectionName(academicLogbook, log.activityType),
        presentationType: log.presentationType || "—",
        faculty: log.supervisorName || "Unknown",
      })));
    } catch (err: any) {
      setError(err.message || "Failed to load academic logs");
    } finally {
      setLoading(false);
    }
  }, [user?.studentProfileId, academicLogbook]);

  React.useEffect(() => {
    if (user?.departmentId) {
      apiGet(`/api/departments/${user.departmentId}/professors`).then(setProfessors).catch(console.error);
    }
  }, [user?.departmentId]);

  React.useEffect(() => {
    if (!categoryId || category) fetchLogs();
  }, [fetchLogs, categoryId, category]);

  // Mochi drafts the base fields only; the section's own record fields stay manual.
  const applyMochiDraft = (result: VoiceLogExtractResponse, earlierDraft: Readonly<Record<string, string>>) => {
    if (result.logType !== "academic") return;
    const replaceable: Record<string, string> = { ...(editLogId ? {} : { date: todayForInput() }), ...earlierDraft };
    const draft = { ...result.fields };
    const spokenType = draft.type?.toLowerCase();
    draft.type = availableOptions.find((option) => option.value.toLowerCase() === spokenType || option.name.toLowerCase() === spokenType)?.value ?? null;
    // Changing the category clears its details, so it stays once the resident has filled any.
    const ownDetails = Object.values(recordValues).some(Boolean)
      || (form.presentationType !== "" && form.presentationType !== replaceable.presentationType);
    const keepType = form.type !== "" && ownDetails;
    let next = mergeGenericVoiceFields(form, draft, keepType ? ["date", "topic"] : ["date", "type", "topic"], replaceable).next;
    if (next.type !== form.type) {
      if (form.type !== "") { next = { ...next, presentationType: "" }; setRecordValues({}); }
      setFormError("");
    }
    const nextSection = recordSection?.value === next.type ? recordSection : academicLogbook?.sections.find((item) => item.value === next.type);
    const extras = Boolean(config?.enabledFeatures?.academicActivityExtras);
    // Where the form offers a list for the format, only one of its entries can be filled.
    const formats = nextSection ? nextSection.participation ?? [] : extras ? ["Presented", "Attended", "Supervised"] : null;
    if (formats) {
      const spokenFormat = draft.presentationType?.toLowerCase();
      draft.presentationType = formats.find((value) => value.toLowerCase() === spokenFormat) ?? null;
    }
    const keys = nextSection || extras ? ["presentationType", "description"] : ["presentationType"];
    setForm(mergeGenericVoiceFields(next, draft, keys, replaceable).next);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError("");
    if (!form.type || !form.date || !form.topic.trim()) {
      setFormError("Enter the date, activity category and topic or activities.");
      return;
    }
    if (!form.supervisorId) {
      setFormError("Please select a reviewing faculty member.");
      return;
    }
    const description = section
      ? writeAcademicRecord(Number(form.trainingYear), Object.fromEntries(Object.entries(recordValues)
        .filter(([key]) => section.fields.some((field) => field.key === key && academicFieldVisible(field, recordValues)))), form.description)
      : form.description;
    if (section) {
      const error = validateAcademicRecord(section, description, form.date, form.presentationType);
      if (error) { setFormError(error); return; }
    }
    
    setIsSubmitting(true);
    try {


      const payload = {
        activityType: form.type,
        presentationType: form.presentationType || null,
        topic: form.topic,
        date: form.date,
        supervisorId: form.supervisorId,
        description,
      };
      
      if (editLogId) {
        await apiPatch(`/api/students/${user?.studentProfileId}/academic-logs/${editLogId}`, payload);
      } else {
        await apiPost(`/api/students/${user?.studentProfileId}/academic-logs`, payload);
      }
      
      await fetchLogs();
      setOpen(false);
      setEditLogId(null);
      setEditLogRemarks(null);
      setEditLogStatus(null);
      setForm({ ...form, topic: "", supervisorId: "", description: "" });
      setRecordValues({});
      toast.success(
        editLogStatus === "rejected"
          ? "Academic activity resubmitted for faculty review"
          : editLogId
          ? "Academic activity updated successfully"
          : "Academic activity submitted successfully"
      );
    } catch (err: any) {
      setFormError(err.message || "Failed to submit academic log");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (categoryId && !category) return (
    <div className="space-y-4 p-6" role="alert">
      <h2 className="page-title">Category unavailable</h2>
      <p>This logbook category is not available for your department.</p>
      <Button asChild variant="outline"><Link href="/academics">Open academic activities</Link></Button>
    </div>
  );

  return (
    <div className="space-y-6 pb-12">
      {error && (
        <MochiFetchError
          title="Unable to load activity records"
          message={error}
          onRetry={fetchLogs}
          retryLabel="Try Again"
          retrying={loading}
          secondaryAction={{ label: "Ask Mochi about this", onClick: () => openArogya() }}
          scope="academic-logs"
          className="min-h-0"
        />
      )}
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <p className="page-eyebrow">Academic record</p>
          <h2 className="page-title mt-1">{category?.title || academicLogbook?.title || "Academic activities"}</h2>
          <p className="mt-2 text-sm text-helper">{category ? "Record entries in this category and select a training year to see the available logbook sections." : academicLogbook
            ? "Record lectures, practicals, daily activities, teaching, postings, research, assessment marks, attendance and appraisal."
            : "Presentations, journal clubs, seminars, symposia, mortality meetings and conferences."}</p>
        </div>
        <ResponsiveModal presentation="form" open={open} unsavedKey={JSON.stringify(form)} onOpenChange={(val) => {
          if (isSubmitting) return;
          setOpen(val);
          if (!val) {
            publishArogyaContext(null);
            setForm({ date: todayForInput(), type: "", presentationType: "", topic: "", description: "", supervisorId: "", trainingYear: "" });
            setEditLogId(null);
            setEditLogRemarks(null);
            setEditLogStatus(null);
            setRecordValues({});
            setFormError("");
          }
        }}>
          <ResponsiveModalTrigger asChild><Button onClick={() => openNewLog("", false)}><PlusCircle className="h-4 w-4" /> {academicLogbook ? "Add log entry" : "Log academic activity"}</Button></ResponsiveModalTrigger>
          <ResponsiveModalContent className="fp-form-dialog fp-form-entry max-h-[85dvh] overflow-y-auto rounded-2xl bg-white sm:max-w-xl">
            <ResponsiveModalHeader>
              <ResponsiveModalTitle>{editLogStatus === "rejected" ? "Resubmit academic activity" : editLogId ? "Edit log entry" : "New log entry"}</ResponsiveModalTitle>
              <ResponsiveModalDescription>{editLogStatus === "rejected" ? "Review the faculty feedback below, update your details, and resubmit for verification." : academicLogbook ? "Choose the logbook year and section, then enter the details for faculty verification. Record completed appraisal ratings from your appraisal form." : "Add attendance or presentation details for faculty verification."}</ResponsiveModalDescription>
            </ResponsiveModalHeader>
            <form onSubmit={submit} className="space-y-4">
              {user?.studentProfileId ? (
                <VoiceLogRecorder studentId={user.studentProfileId} logType="academic" disabled={isSubmitting} onExtracted={applyMochiDraft} freshForm={isMobile} />
              ) : null}
              {editLogStatus === "rejected" && (
                <div className="rounded-xl border border-status-border bg-status p-3.5 text-xs text-status-foreground">
                  <div className="flex items-center gap-1.5 font-semibold text-status-foreground">
                    <AlertCircle className="h-4 w-4 shrink-0 text-status-foreground" />
                    <span>Faculty Feedback / Revision Reason:</span>
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap rounded-lg bg-card p-2.5 text-ink border border-status-border font-medium leading-relaxed">
                    {editLogRemarks || "No specific feedback was provided. Please verify the activity details and resubmit."}
                  </p>
                </div>
              )}
              {formError && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-border bg-status p-3">
                  <p ref={formErrorRef} role="alert" tabIndex={-1} className="text-sm text-status-foreground">{formError}</p>
                  <Button type="button" variant="outline" size="sm" onClick={openArogya}>Ask Mochi about this</Button>
                </div>
              )}
              <FreshFormNavigation mobile={isMobile} sections={ACADEMIC_SECTIONS} />
              <FreshFormSection mobile={isMobile} section={ACADEMIC_SECTIONS[0]}>
                {academicLogbook && <Field label="Logbook year *">
                  <Select value={form.trainingYear} onValueChange={(trainingYear) => {
                    const keepSection = !section || section.years.includes(Number(trainingYear));
                    setForm({ ...form, trainingYear, ...(keepSection ? {} : { type: "", presentationType: "" }) });
                    if (!keepSection) setRecordValues({});
                    setFormError("");
                  }} disabled={isSubmitting}>
                    <SelectTrigger aria-label="Logbook year"><SelectValue placeholder="Select year" /></SelectTrigger>
                    <SelectContent>{[1, 2, 3].map((year) => <SelectItem key={year} value={String(year)}>Year {year}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={section?.fields.some((field) => field.notBeforeLogDate) ? "Start date" : "Date"}><Input aria-label="Entry date" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required disabled={isSubmitting} /></Field>
                  <Field label="Activity category">
                    <Select value={form.type} onValueChange={(value) => { setForm({ ...form, type: value, presentationType: "" }); setRecordValues({}); setFormError(""); }} disabled={isSubmitting}>
                      <SelectTrigger aria-label="Activity category"><SelectValue placeholder="Select a section" /></SelectTrigger>
                      <SelectContent>
                        {!academicOptions.length && <p className="text-sm text-helper">Your HOD has not configured academic activities yet.</p>}
                        {availableOptions.map((item) => <SelectItem key={item.value} value={item.value}>{item.name}</SelectItem>)}
                        {editLogId && !availableOptions.some((item) => item.value === form.type) && <SelectItem value={form.type}>{section?.name || form.type} (existing entry)</SelectItem>}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
                {section ? (section.participation && <Field label="Participation *">
                  <Select value={form.presentationType} onValueChange={(presentationType) => setForm({ ...form, presentationType })} disabled={isSubmitting}>
                    <SelectTrigger aria-label="Participation"><SelectValue placeholder="Select participation" /></SelectTrigger>
                    <SelectContent>{section.participation.map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>) : config?.enabledFeatures?.academicActivityExtras ? (
                  <Field label="Presentation format (optional)">
                    <Select value={form.presentationType} onValueChange={(value) => setForm({ ...form, presentationType: value })}>
                      <SelectTrigger aria-label="Presentation format (optional)"><SelectValue placeholder="Select format" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Presented">Presented</SelectItem>
                        <SelectItem value="Attended">Attended</SelectItem>
                        <SelectItem value="Supervised">Supervised</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                ) : (
                  <Field label="Presentation format (optional)"><Input aria-label="Presentation format (optional)" value={form.presentationType} onChange={(e) => setForm({ ...form, presentationType: e.target.value })} maxLength={160} /></Field>
                )}
              </FreshFormSection>
              <FreshFormSection mobile={isMobile} section={ACADEMIC_SECTIONS[1]}>
                <Field label={section?.topicLabel || "Topic / Title / Impression"}>
                  {section?.multilineTopic
                    ? <Textarea aria-label={section.topicLabel} value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} maxLength={4000} required disabled={isSubmitting} />
                    : <Input aria-label={section?.topicLabel || "Topic / Title / Impression"} value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} maxLength={4000} required disabled={isSubmitting} />}
                </Field>
                {section && <AcademicRecordFields section={section} values={recordValues} onChange={setRecordValues} disabled={isSubmitting} />}
                {(section || config?.enabledFeatures?.academicActivityExtras) && (
                  <details open={!isMobile} className="rounded-xl border border-line-soft bg-mist/30 p-3 md:border-0 md:bg-transparent md:p-0">
                    <summary className="cursor-pointer select-none text-xs font-semibold uppercase tracking-wide text-forest md:hidden">
                      {section ? "Notes (optional)" : "Description (optional)"}
                    </summary>
                    <div className="mt-3 md:mt-0">
                      <Field label={section ? "Notes (optional)" : "Description (optional)"}><Textarea aria-label={section ? "Notes" : "Description"} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={2000} disabled={isSubmitting} /></Field>
                    </div>
                  </details>
                )}
              </FreshFormSection>
              <FreshFormSection mobile={isMobile} section={ACADEMIC_SECTIONS[2]}>
                <Field label="Reviewing faculty member">
                  <Select value={form.supervisorId} onValueChange={(value) => setForm({ ...form, supervisorId: value })} disabled={isSubmitting}>
                    <SelectTrigger aria-label="Reviewing faculty member"><SelectValue placeholder="Select a faculty member" /></SelectTrigger>
                    <SelectContent>
                      {professors.map(p => <SelectItem key={p.id} value={String(p.id)}>{p.fullName}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              </FreshFormSection>
              <ResponsiveModalFooter className="sticky bottom-0 z-10 -mx-4 border-t border-line-soft bg-card/95 px-4 py-3 backdrop-blur md:static md:mx-0 md:border-0 md:bg-transparent md:p-0">
                <ResponsiveModalClose asChild><Button type="button" variant="outline" disabled={isSubmitting}>Cancel</Button></ResponsiveModalClose>
                <Button 
                  type="submit" 
                  className={editLogStatus === "rejected" ? "bg-destructive hover:bg-deep text-white" : ""}
                  disabled={isSubmitting}
                >
                  {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {editLogStatus === "rejected" ? (
                    <>
                      <RotateCcw className="mr-1.5 h-4 w-4" /> Resubmit for review
                    </>
                  ) : editLogId ? (
                    "Update entry"
                  ) : (
                    "Send to faculty"
                  )}
                </Button>
              </ResponsiveModalFooter>
            </form>
          </ResponsiveModalContent>
        </ResponsiveModal>
      </div>

      {!!category?.relatedPages?.length && <nav aria-label="Related records" className="flex flex-wrap gap-2">
        {category.relatedPages.map((page) => <Button key={page.href} asChild variant="outline"><Link href={page.href}>{page.title}</Link></Button>)}
      </nav>}

      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <Summary label="Awaiting review" value={loading || error ? "—" : visibleLogs.filter((log) => log.status === "pending").length} />
        <Summary label="Verified activities" value={loading || error ? "—" : visibleLogs.filter((log) => log.status === "verified").length} />
        <Summary label="Valid academic activities" value={loading || error ? "—" : visibleLogs.filter((log) => log.status !== "rejected").length} />
      </div>

      {academicLogbook && <Card>
        <CardHeader className="gap-3 border-b border-line-soft sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-lg">Logbook sections</CardTitle>
          <div className="space-y-1 sm:w-40"><Label htmlFor="logbook-year-filter">Show year</Label>
            <Select value={selectedYear} onValueChange={setSelectedYear}>
              <SelectTrigger id="logbook-year-filter"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All years</SelectItem>{[1, 2, 3].map((year) => <SelectItem key={year} value={String(year)}>Year {year}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent className="grid gap-2 p-4 sm:grid-cols-2">
          {categorySections(academicLogbook, categoryId, selectedYear).map((item) => (
            <button key={item.value} type="button" onClick={() => openNewLog(item.value)}
              className="flex items-center justify-between gap-3 rounded-xl border border-line-soft p-3 text-left hover:border-line hover:bg-mist focus-visible:outline-2 focus-visible:outline-ring">
              <span><span className="block text-sm font-medium text-ink">{item.name || item.value}</span>
                <span className="mt-1 block text-xs text-helper">{loading || error ? "" : `${visibleLogs.filter((log) => log.activityType === item.value && log.status !== "rejected").length} recorded · `}Years {item.years.join(", ")}</span>
              </span><PlusCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-forest" />
            </button>
          ))}
        </CardContent>
      </Card>}

      {configuredOptions.some((item) => item.required > 0) && <Card>
        <CardHeader className="border-b border-line-soft">
          <CardTitle className="text-lg">Mandatory academic requirements</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
          {configuredOptions.filter((item) => item.required > 0).map((requirement) => {
            const logged = logs.filter((log) => log.activityType === requirement.value && log.status !== "rejected" && (requirement.period !== "month" || log.date.startsWith(todayForInput().slice(0, 7)))).length;
            return (
              <div key={requirement.name} className="rounded-2xl border border-line-soft bg-mist p-4">
                <p className="text-sm font-bold text-ink">{requirement.name}</p>
                <p className="mt-3 text-2xl font-bold text-forest">{requirement.required}</p>
                <p className="text-xs text-helper">{requirement.period === "month" ? "per month" : "overall"}</p>
                <p className="mt-3 text-xs font-semibold text-ink">{logged} logged {requirement.period === "month" ? "this month" : "overall"}</p>
              </div>
            );
          })}
        </CardContent>
      </Card>}

      <Card>
        <CardHeader className="border-b border-line-soft"><CardTitle className="flex items-center gap-2 text-lg"><GraduationCap className="h-5 w-5 text-forest" /> Academic activity record</CardTitle></CardHeader>
        <MobileRecordFilters filters={mobileFilters} searchLabel="Search academic activities" />
        <CardContent className="p-0">
          {loading ? (
            <div className="flex h-48 flex-col items-center justify-center space-y-4">
              <Loader2 className="h-8 w-8 animate-spin text-forest" />
              <p className="text-sm font-medium text-helper">Loading academic activities...</p>
            </div>
          ) : mobileLogs.length === 0 ? (
            <Empty className="py-14">
              <EmptyHeader>
                <EmptyMedia variant="icon"><GraduationCap className="h-6 w-6" /></EmptyMedia>
                <EmptyTitle>{error ? "Activity records are unavailable" : visibleLogs.length ? "No matching activities" : "No entries recorded"}</EmptyTitle>
                <EmptyDescription>{error ? "Use Try Again above to reload your records." : visibleLogs.length ? "Change your search or clear the filters above." : "Add a log entry to record your training activity for faculty review."}</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button onClick={() => openNewLog()}>{academicLogbook ? "Add log entry" : "Log academic activity"}</Button>
              </EmptyContent>
            </Empty>
          ) : (
            <>
              <div className="space-y-3 p-3 md:hidden">
                {mobileLogs.map((log) => (
                  <div key={log.id} className="rounded-xl border border-line-soft bg-white p-3.5 shadow-sm space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-helper">
                          <span className="font-bold text-ink">#{log.number}</span>
                          <span>{formatLogbookDate(log.date)}</span>
                          {log.presentationType && <span>· {log.presentationType}</span>}
                        </div>
                        <p className="mt-1 font-semibold text-ink">{log.topic}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <Badge variant="outline" className="border-line-soft bg-mist text-forest">{log.type}</Badge>
                          {log.faculty && <span className="text-xs text-helper">{log.faculty}</span>}
                        </div>
                      </div>
                      <div className="shrink-0">
                        {log.status === "verified" ? (
                          <Badge className={statusBadgeClasses("verified")}><CheckCircle2 className="mr-1 h-3 w-3" /> Verified</Badge>
                        ) : log.status === "rejected" ? (
                          <Badge className={statusBadgeClasses("rejected")}><AlertCircle className="mr-1 h-3 w-3" /> Rejected</Badge>
                        ) : (
                          <Badge className={statusBadgeClasses("pending")}><Clock className="mr-1 h-3 w-3" /> Pending</Badge>
                        )}
                      </div>
                    </div>
                    {log.description && (
                      <details className="text-xs">
                        <summary className="cursor-pointer font-medium text-forest">View details</summary>
                        <AcademicRecordDetails activityType={log.activityType} description={log.description} />
                      </details>
                    )}
                    {log.status !== "pending" && (log.facultyRemarks || log.facultyGrade) && (
                      <div className={`rounded-lg px-2.5 py-1.5 text-xs ${log.status === "rejected" && log.facultyRemarks ? "bg-status text-status-foreground font-medium" : "bg-mist/50 text-soft-ink"}`}>
                        {log.facultyGrade && <span className="mr-2 font-bold text-forest">Grade: {log.facultyGrade}</span>}
                        {log.facultyRemarks && <span className="truncate block">{log.facultyRemarks}</span>}
                      </div>
                    )}
                    {(log.status === "rejected" || log.status === "pending") && (
                      <div className="flex justify-end pt-1 border-t border-line-soft/60">
                        {log.status === "rejected" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="min-h-[44px] border-terracotta-border text-terracotta bg-terracotta-soft hover:bg-terracotta-soft/80 font-semibold text-xs gap-1.5 px-3"
                            onClick={() => startEditAcademic(log)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Resubmit
                          </Button>
                        ) : (
                          <Button
                            aria-label={`Edit ${log.topic}`}
                            variant="outline"
                            size="sm"
                            className="min-h-[44px] text-forest border-line-soft hover:bg-mist"
                            onClick={() => startEditAcademic(log)}
                          >
                            <Edit3 className="mr-1.5 h-4 w-4" /> Edit
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="hidden md:block">
                <Table>
              <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Date</TableHead><TableHead>Activity</TableHead><TableHead>Presentation</TableHead><TableHead>Topic / conference</TableHead><TableHead>Reviewing faculty member</TableHead><TableHead>Grade</TableHead><TableHead>Remarks</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>
                {visibleLogs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="font-bold">{log.number}</TableCell>
                    <TableCell>{formatLogbookDate(log.date)}</TableCell>
                    <TableCell><Badge variant="outline" className="border-line-soft bg-mist text-forest">{log.type}</Badge></TableCell>
                    <TableCell>{log.presentationType}</TableCell>
                    <TableCell className="max-w-sm whitespace-pre-wrap font-semibold">{log.topic}
                      {log.description && <details className="mt-2"><summary className="cursor-pointer text-xs font-medium text-forest">View details</summary>
                        <AcademicRecordDetails activityType={log.activityType} description={log.description} />
                      </details>}
                    </TableCell>
                    <TableCell>{log.faculty}</TableCell>
                    <TableCell className="font-medium">
                      {log.status === "pending"
                        ? <span className="text-helper">—</span>
                        : log.facultyGrade
                          ? <span className="font-bold text-forest">{log.facultyGrade}</span>
                          : <span className="text-helper">No grade</span>}
                    </TableCell>
                    <TableCell className="text-xs max-w-[160px]">
                      {log.status === "pending"
                        ? <span className="text-helper">—</span>
                        : log.status === "rejected"
                          ? <span title={log.facultyRemarks || "No remark"} className={`block truncate cursor-help font-medium ${log.facultyRemarks ? "text-status-foreground" : "text-helper"}`}>
                              {log.facultyRemarks || "No remark"}
                            </span>
                          : log.facultyRemarks
                            ? <span title={log.facultyRemarks} className="block truncate cursor-help text-soft-ink">{log.facultyRemarks}</span>
                            : <span className="text-helper">No remark</span>}
                    </TableCell>
                    <TableCell>{log.status === "verified" ? <Badge className={statusBadgeClasses("verified")}><CheckCircle2 className="mr-1 h-3 w-3" /> Verified</Badge> : log.status === "rejected" ? <Badge className={statusBadgeClasses("rejected")}><AlertCircle className="mr-1 h-3 w-3" /> Rejected</Badge> : <Badge className={statusBadgeClasses("pending")}><Clock className="mr-1 h-3 w-3" /> Pending</Badge>}</TableCell>
                    <TableCell className="text-right">
                      {log.status === "rejected" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="border-terracotta-border text-terracotta bg-terracotta-soft hover:bg-terracotta-soft/80 font-semibold text-xs gap-1.5 h-8 px-2.5"
                          onClick={() => startEditAcademic(log)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> Resubmit
                        </Button>
                      ) : log.status === "pending" ? (
                        <Button
                          aria-label={`Edit ${log.topic}`}
                          variant="ghost"
                          size="sm"
                          className="text-forest hover:text-forest hover:bg-mist"
                          onClick={() => startEditAcademic(log)}
                        >
                          <Edit3 className="h-4 w-4" />
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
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

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-2"><Label>{label}</Label>{children}</div>;
}

function Summary({ label, value }: { label: string; value: number | string }) {
  return <Card><CardContent className="p-3 sm:p-5"><p className="text-2xl font-bold text-forest sm:text-3xl">{value}</p><p className="mt-1 text-[11px] font-bold uppercase leading-tight tracking-wide text-helper sm:leading-[inherit] sm:tracking-wider">{label}</p></CardContent></Card>;
}
