import * as React from "react";
import { CheckCircle2, Clock, MapPin, PlusCircle, Loader2, Presentation, Edit3 } from "lucide-react";
import { toast } from "sonner";
import { apiGet, apiPost, apiPatch, apiPutFile, openConferenceFile } from "@/lib/apiClient";
import { compressImage } from "@/lib/compressImage";
import { openArogya, publishArogyaContext } from "@/lib/arogya-context";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { getCurrentUser, isDemoMode } from "@/lib/session";
import { getCurrentLogCreateScope, isLogCreateEligible, useLogCreateIntent } from "@/lib/log-create-navigation";
import { takeRelog } from "@/lib/quick-relog";
import { Badge } from "@/components/ui/badge";
import { statusBadgeClasses } from "@/lib/status-styles";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { formatLogbookDate, todayForInput } from "@/lib/logbook-config";
import { useDepartment } from "@/lib/department-context";
import { voiceLogAiFillableKeys, type VoiceLogExtractResponse } from "@workspace/api-zod";
import { VoiceLogRecorder } from "@/components/VoiceLogRecorder";
import { FreshFormNavigation, FreshFormSection } from "@/components/forms/FreshFormShell";
import { useIsMobile } from "@/hooks/use-mobile";
import { mergeGenericVoiceFields } from "@/lib/voiceLogMerge";

const CONFERENCE_SECTIONS = [
  { id: "conference-form-event", label: "Event" },
  { id: "conference-form-certificate", label: "Certificate" },
  { id: "conference-form-review", label: "Review" },
] as const;

export function ConferencesPage() {
  const isMobile = useIsMobile();
  const [open, setOpen] = React.useState(false);
  const [logs, setLogs] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [form, setForm] = React.useState({
    date: todayForInput(),
    conferenceName: "",
    conferenceType: "conference",
    level: "",
    category: "",
    role: "attended",
    location: "",
    certificateUrl: "",
    supervisorId: "",
  });
  const [editLogId, setEditLogId] = React.useState<number | null>(null);

  const user = React.useMemo(() => getCurrentUser(), []);
  const { config, conferenceLevels, academicLogbook } = useDepartment();
  const isConferenceDateRange = Boolean(config?.enabledFeatures?.conferenceDateRange);
  const conferencePhotosEnabled = Boolean(config?.enabledFeatures?.conferencePhotos) && !isDemoMode();
  const [fromDate, setFromDate] = React.useState(todayForInput());
  const [toDate, setToDate] = React.useState(todayForInput());
  const [professors, setProfessors] = React.useState<any[]>([]);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [photoFile, setPhotoFile] = React.useState<{ blob: Blob; name: string; size: number } | null>(null);
  const [photoError, setPhotoError] = React.useState<string | null>(null);
  const [photoPreparing, setPhotoPreparing] = React.useState(false);
  const [photoInputKey, setPhotoInputKey] = React.useState(0);

  const handlePhotoSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target.files?.[0];
    setPhotoError(null);
    setPhotoFile(null);
    if (!input) return;
    setPhotoPreparing(true);
    try {
      if (!["image/jpeg", "image/png", "image/webp"].includes(input.type)) {
        throw new Error("Choose a JPG, PNG, or WebP image");
      }
      const { blob, size } = await compressImage(input);
      if (size > 1024 * 1024) {
        throw new Error("Image must be 1 MB or smaller");
      }
      setPhotoFile({ blob, name: input.name.replace(/\.[^.]+$/, "") + ".jpg", size });
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : "Could not read this image");
    } finally {
      setPhotoPreparing(false);
    }
  };

  const resetCreateForm = React.useCallback(() => {
    publishArogyaContext(null);
    setForm({
      date: todayForInput(),
      conferenceName: "",
      conferenceType: "conference",
      level: "",
      category: "",
      role: "attended",
      location: "",
      certificateUrl: "",
      supervisorId: "",
    });
    setFromDate(todayForInput());
    setToDate(todayForInput());
    setEditLogId(null);
    setPhotoFile(null);
    setPhotoError(null);
    setPhotoInputKey((k) => k + 1);
  }, []);

  useLogCreateIntent(["conference"], () => {
    resetCreateForm();
    const relog = takeRelog("conference", getCurrentLogCreateScope());
    if (relog) setForm((current) => ({ ...current, ...relog }));
    setOpen(true);
  }, {
    targetPath: "/conferences",
    open,
    ready: Boolean(config),
    eligible: isLogCreateEligible({
      action: "conference",
      targetPath: "/conferences",
      isStudent: user?.role === "student",
      config,
      demoMode: isDemoMode(),
      academicLogbook,
    }),
  });

  const fetchLogs = React.useCallback(async () => {
    if (!user?.studentProfileId) {
      setError("Not logged in");
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const data = await apiGet(`/api/students/${user.studentProfileId}/logs`);
      const sortedLogs = (data.conferenceLogs || []).sort((a: any, b: any) => b.id - a.id);
      setLogs(sortedLogs.map((log: any, index: number) => ({ 
        ...log, 
        number: sortedLogs.length - index,
        faculty: log.supervisorName || "—",
      })));
    } catch (err: any) {
      setError(err.message || "Failed to load conference logs");
    } finally {
      setLoading(false);
    }
  }, [user?.studentProfileId]);

  React.useEffect(() => {
    if (user?.departmentId) {
      apiGet(`/api/departments/${user.departmentId}/professors`).then(setProfessors).catch(console.error);
    }
  }, [user?.departmentId]);

  React.useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  const applyMochiDraft = (result: VoiceLogExtractResponse, earlierDraft: Readonly<Record<string, string>>) => {
    if (result.logType !== "conference") return;
    const defaults: Record<string, string> = editLogId ? {} : { date: todayForInput(), conferenceType: "conference", role: "attended" };
    const replaceable = { ...defaults, ...earlierDraft };
    const level = result.fields.level;
    const draft: Record<string, string | null> = { ...result.fields, level: conferenceLevels?.some((item) => item.value === level) ? level : null };
    const keys = voiceLogAiFillableKeys("conference").filter((key) => !(key === "location" && config?.enabledFeatures?.hideConferenceLocation));
    setForm(mergeGenericVoiceFields(form, draft, keys, replaceable).next);
    // A date range takes the one dictated day, only while both ends are still untouched.
    if (isConferenceDateRange && draft.date && fromDate === replaceable.date && toDate === replaceable.date) {
      setFromDate(draft.date);
      setToDate(draft.date);
    }
  };

  const submit = async (event: React.FormEvent) => {
    if (isConferenceDateRange && fromDate && toDate && toDate < fromDate) {
      toast.error("To date cannot be earlier than From date");
      return;
    }
    const submissionDate = isConferenceDateRange
      ? (fromDate === toDate ? fromDate : `${fromDate} to ${toDate}`)
      : form.date;
    event.preventDefault();
    
    setIsSubmitting(true);
    try {
      const payload = {
        conferenceName: form.conferenceName,
        conferenceType: form.conferenceType,
        level: form.level === "none" ? null : form.level || null,
        category: form.category || null,
        role: form.role,
        date: submissionDate,
        location: form.location || null,
        certificateUrl: form.certificateUrl || null,
        supervisorId: form.supervisorId === "none" ? null : form.supervisorId || null,
      };
      
      if (photoPreparing) return;
      let savedId: number | undefined;
      if (editLogId) {
        await apiPatch(`/api/students/${user?.studentProfileId}/conference-logs/${editLogId}`, payload);
        savedId = editLogId;
      } else {
        const created = await apiPost(`/api/students/${user?.studentProfileId}/conference-logs`, payload);
        savedId = created?.id;
      }

      if (conferencePhotosEnabled && photoFile && savedId) {
        try {
          await apiPutFile(`/api/students/${user?.studentProfileId}/conference-logs/${savedId}/file`, photoFile.blob, photoFile.name);
        } catch (photoErr: any) {
          await fetchLogs();
          toast.error(photoErr?.message ? `Conference log saved, but photo upload failed (${photoErr.message})` : "Conference log saved, but photo upload failed");
          return;
        }
      }

      await fetchLogs();
      setOpen(false);
      setEditLogId(null);
      setPhotoFile(null);
      setPhotoError(null);
      setPhotoInputKey((k) => k + 1);
      setForm({ ...form, conferenceName: "", conferenceType: "conference", level: "", category: "", location: "", certificateUrl: "", supervisorId: "" });
      setFromDate(todayForInput());
      setToDate(todayForInput());
      toast.success(editLogId ? `Conference log updated successfully` : `Conference log submitted successfully`);
    } catch (err: any) {
      toast.error(err.message || "Failed to submit conference log");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {error && (
        <MochiFetchError
          title="Unable to load conferences & CME logs"
          message={error}
          onRetry={fetchLogs}
          retrying={loading}
          secondaryAction={{ label: "Ask Mochi about this", onClick: () => openArogya() }}
          scope="conferences"
          className="min-h-0"
        />
      )}
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <p className="page-eyebrow">Professional Development</p>
          <h2 className="page-title mt-1">Workshops, Conferences &amp; CME</h2>
          <p className="mt-2 text-sm text-helper">Log workshops, conferences, or CME programmes you have attended or presented at.</p>
        </div>
        <Dialog open={open} onOpenChange={(val) => { 
          setOpen(val); 
          if (!val) { resetCreateForm(); }
        }}>
          <DialogTrigger asChild><Button><PlusCircle className="h-4 w-4" /> Log entry</Button></DialogTrigger>
          <DialogContent data-mobile-form={isMobile || undefined} className="fp-form-dialog fp-form-entry rounded-2xl bg-white sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{editLogId ? "Edit workshop / conference / CME log" : "New workshop / conference / CME log"}</DialogTitle>
              <DialogDescription>Add details about a workshop, conference, or CME programme you attended or presented at.</DialogDescription>
            </DialogHeader>
            <form onSubmit={submit} className="space-y-4">
              {user?.studentProfileId ? (
                <VoiceLogRecorder studentId={user.studentProfileId} logType="conference" disabled={isSubmitting} onExtracted={applyMochiDraft} freshForm={isMobile} />
              ) : null}
              <FreshFormNavigation mobile={isMobile} sections={CONFERENCE_SECTIONS} />
              <FreshFormSection mobile={isMobile} section={CONFERENCE_SECTIONS[0]}>
                {isConferenceDateRange ? (
                  <>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="From Date">
                        <Input
                          aria-label="From Date"
                          type="date"
                          value={fromDate}
                          onChange={(e) => {
                            const val = e.target.value;
                            setFromDate(val);
                            if (val && toDate && val > toDate) {
                              setToDate(val);
                            }
                          }}
                          onClick={(e) => {
                            try { e.currentTarget.showPicker?.(); } catch {}
                          }}
                          className="cursor-pointer [&::-webkit-calendar-picker-indicator]:cursor-pointer"
                          required
                        />
                      </Field>
                      <Field label="To Date">
                        <Input
                          aria-label="To Date"
                          type="date"
                          value={toDate}
                          onChange={(e) => setToDate(e.target.value)}
                          onClick={(e) => {
                            try { e.currentTarget.showPicker?.(); } catch {}
                          }}
                          className="cursor-pointer [&::-webkit-calendar-picker-indicator]:cursor-pointer"
                          required
                        />
                      </Field>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="Workshop / Conference / CME">
                        <Select value={form.conferenceType} onValueChange={(value) => setForm({ ...form, conferenceType: value })}>
                          <SelectTrigger aria-label="Workshop / Conference / CME"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="workshop">Workshop</SelectItem>
                            <SelectItem value="conference">Conference</SelectItem>
                            <SelectItem value="cme">CME</SelectItem>
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field label="Level (optional)">
                        <Select value={form.level} onValueChange={(value) => setForm({ ...form, level: value })}>
                          <SelectTrigger aria-label="Level (optional)"><SelectValue placeholder="Select level" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">None</SelectItem>
                            {conferenceLevels?.map((level: any) => (
                              <SelectItem key={level.id} value={level.value}>{level.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="Date">
                        <Input
                          aria-label="Date"
                          type="date"
                          value={form.date}
                          onChange={(e) => setForm({ ...form, date: e.target.value })}
                          onClick={(e) => {
                            try { e.currentTarget.showPicker?.(); } catch {}
                          }}
                          className="cursor-pointer [&::-webkit-calendar-picker-indicator]:cursor-pointer"
                          required
                        />
                      </Field>
                      <Field label="Workshop / Conference / CME">
                        <Select value={form.conferenceType} onValueChange={(value) => setForm({ ...form, conferenceType: value })}>
                          <SelectTrigger aria-label="Workshop / Conference / CME"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="workshop">Workshop</SelectItem>
                            <SelectItem value="conference">Conference</SelectItem>
                            <SelectItem value="cme">CME</SelectItem>
                          </SelectContent>
                        </Select>
                      </Field>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="Level (optional)">
                        <Select value={form.level} onValueChange={(value) => setForm({ ...form, level: value })}>
                          <SelectTrigger aria-label="Level (optional)"><SelectValue placeholder="Select level" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">None</SelectItem>
                            {conferenceLevels?.map((level: any) => (
                              <SelectItem key={level.id} value={level.value}>{level.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                      {!config?.enabledFeatures?.hideConferenceLocation && (
                        <Field label="Location (optional)"><Input aria-label="Location (optional)" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} maxLength={160} /></Field>
                      )}
                    </div>
                  </>
                )}
                <Field label="Workshop / Conference / CME Name">
                  <Input aria-label="Workshop / Conference / CME Name" value={form.conferenceName} onChange={(e) => setForm({ ...form, conferenceName: e.target.value })} required />
                </Field>
                {isConferenceDateRange && !config?.enabledFeatures?.hideConferenceLocation && (
                  <Field label="Location (optional)"><Input aria-label="Location (optional)" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} maxLength={160} /></Field>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Role">
                    <Select value={form.role} onValueChange={(value) => setForm({ ...form, role: value })}>
                      <SelectTrigger aria-label="Role"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="attended">Attended</SelectItem>
                        <SelectItem value="presented">Presented</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="Category (optional)"><Input aria-label="Category (optional)" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} maxLength={160} /></Field>
                </div>
              </FreshFormSection>
              <FreshFormSection mobile={isMobile} section={CONFERENCE_SECTIONS[1]}>
                <Field label="Certificate URL (optional)"><Input aria-label="Certificate URL (optional)" type="url" placeholder="https://" value={form.certificateUrl} onChange={(e) => setForm({ ...form, certificateUrl: e.target.value })} /></Field>
                {conferencePhotosEnabled && (
                  <Field label="Photo / Certificate image (JPG, PNG, WebP, up to 1 MB)">
                    <Input
                      key={photoInputKey}
                      aria-label="Photo / Certificate image (JPG, PNG, WebP, up to 1 MB)"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handlePhotoSelect}
                      disabled={isSubmitting || photoPreparing}
                    />
                    {photoPreparing && <p className="text-xs text-helper">Compressing image...</p>}
                    {photoFile && !photoPreparing && <p className="text-xs text-forest">Ready: {photoFile.name} ({Math.max(1, Math.round(photoFile.size / 1024))} KB)</p>}
                    {photoError && <p className="text-xs text-status-foreground">{photoError}</p>}
                  </Field>
                )}
              </FreshFormSection>
              <FreshFormSection mobile={isMobile} section={CONFERENCE_SECTIONS[2]}>
                <Field label="Reviewing faculty (optional)">
                  <Select value={form.supervisorId} onValueChange={(value) => setForm({ ...form, supervisorId: value })}>
                    <SelectTrigger aria-label="Reviewing faculty (optional)"><SelectValue placeholder="Select a faculty member" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None (skip verification)</SelectItem>
                      {professors.map(p => <SelectItem key={p.id} value={String(p.id)}>{p.fullName}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              </FreshFormSection>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
                <Button type="submit" disabled={isSubmitting}>
                  {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Submit log
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <Summary label="Awaiting review" value={logs.filter((log) => log.status === "pending").length} />
        <Summary label="Verified logs" value={logs.filter((log) => log.status === "verified").length} />
        <Summary label="Total entries" value={logs.length} />
      </div>

      <Card>
        <CardHeader className="border-b border-line-soft"><CardTitle className="flex items-center gap-2 text-lg"><Presentation className="h-5 w-5 text-forest" /> Workshop / Conference / CME record</CardTitle></CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex h-48 flex-col items-center justify-center space-y-4">
              <Loader2 className="h-8 w-8 animate-spin text-forest" />
              <p className="text-sm font-medium text-helper">Loading conference logs...</p>
            </div>
          ) : logs.length === 0 ? (
            <Empty className="py-14">
              <EmptyHeader>
                <EmptyMedia variant="icon"><Presentation className="h-6 w-6" /></EmptyMedia>
                <EmptyTitle>No entries yet</EmptyTitle>
                <EmptyDescription>Workshops, conferences, and CME programmes you attend or present at will appear here.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button onClick={() => setOpen(true)}>Log entry</Button>
              </EmptyContent>
            </Empty>
          ) : (
            <Table>
              <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>{isConferenceDateRange ? "Dates" : "Date"}</TableHead><TableHead>Type</TableHead><TableHead>Title</TableHead><TableHead>Level</TableHead><TableHead>Role</TableHead>{!config?.enabledFeatures?.hideConferenceLocation && <TableHead>Location</TableHead>}<TableHead>Reviewing faculty</TableHead><TableHead>Remarks</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>
                {logs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="font-bold">{log.number}</TableCell>
                    <TableCell>{formatLogbookDate(log.date)}</TableCell>
                    <TableCell className="uppercase text-xs font-semibold">{log.conferenceType === "workshop" ? "Workshop" : log.conferenceType === "cme" ? "CME" : "Conference"}</TableCell>
                    <TableCell className="max-w-sm font-semibold">{log.conferenceName}
                      {log.certificateFileType && user?.studentProfileId && (
                        <div className="mt-0.5 text-xs font-normal">
                          <button type="button" className="text-forest hover:underline" onClick={() => openConferenceFile(user.studentProfileId!, log.id).catch((err) => toast.error(err instanceof Error ? err.message : "Unable to open photo"))}>
                            View photo ↗
                          </button>
                        </div>
                      )}
                    </TableCell>
                    <TableCell>{log.level ? <span className="capitalize">{conferenceLevels?.find((l: any) => l.value === log.level)?.name || log.level}</span> : "—"}</TableCell>
                    <TableCell><Badge variant="outline" className="border-plum-border bg-plum-soft text-plum capitalize">{log.role}</Badge></TableCell>
                    {!config?.enabledFeatures?.hideConferenceLocation && <TableCell>{log.location ? <span className="flex items-center gap-1"><MapPin className="h-3 w-3" />{log.location}</span> : "—"}</TableCell>}
                    <TableCell>{log.faculty}</TableCell>
                    <TableCell className="text-xs max-w-[160px]">
                      {log.status === "pending"
                        ? <span className="text-helper">—</span>
                        : log.facultyRemarks
                          ? <span title={log.facultyRemarks} className="block truncate cursor-help text-soft-ink">{log.facultyRemarks}</span>
                          : <span className="text-helper">No remark</span>}
                    </TableCell>
                    <TableCell>{log.status === "verified" ? <Badge className={statusBadgeClasses("verified")}><CheckCircle2 className="mr-1 h-3 w-3" /> Verified</Badge> : log.status === "rejected" ? <Badge className={statusBadgeClasses("rejected")}><CheckCircle2 className="mr-1 h-3 w-3" /> Rejected</Badge> : <Badge className={statusBadgeClasses("pending")}><Clock className="mr-1 h-3 w-3" /> Pending</Badge>}</TableCell>
                    <TableCell className="text-right">
                      {log.status === "pending" && (
                        <Button variant="ghost" size="sm" className="text-forest hover:text-forest hover:bg-mist" onClick={() => {
                          setEditLogId(log.id);
                          if (log.date?.includes(" to ")) {
                            const [f, t] = log.date.split(" to ");
                            setFromDate(f.trim());
                            setToDate(t.trim());
                          } else if (log.date) {
                            setFromDate(log.date);
                            setToDate(log.date);
                          } else {
                            setFromDate(todayForInput());
                            setToDate(todayForInput());
                          }
                          publishArogyaContext({ log: { type: "conference", id: Number(log.id) } });
                          setForm({
                            date: log.date, conferenceName: log.conferenceName || "", conferenceType: log.conferenceType || "conference", level: log.level || "", category: log.category || "", role: log.role || "attended",
                            location: log.location || "", certificateUrl: log.certificateUrl || "", supervisorId: log.supervisorId ? String(log.supervisorId) : "none",
                          });
                          setPhotoFile(null);
                          setPhotoError(null);
                          setPhotoInputKey((k) => k + 1);
                          setOpen(true);
                        }}>
                          <Edit3 className="h-4 w-4" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-2"><Label>{label}</Label>{children}</div>;
}

function Summary({ label, value }: { label: string; value: number }) {
  return <Card><CardContent className="p-3 sm:p-5"><p className="text-2xl font-bold text-forest sm:text-3xl">{value}</p><p className="mt-1 text-[11px] font-bold uppercase leading-tight tracking-wide text-helper sm:leading-[inherit] sm:tracking-wider">{label}</p></CardContent></Card>;
}
