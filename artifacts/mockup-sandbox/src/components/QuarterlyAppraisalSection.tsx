import * as React from "react";
import { ClipboardCheck, Printer, Save, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useDepartment } from "@/lib/department-context";
import { QuarterlyAppraisalRecord } from "@/components/QuarterlyAppraisalRecord";
import { apiGet, apiPost } from "@/lib/apiClient";
import { getCurrentUser, isDemoMode } from "@/lib/session";
import { toast } from "sonner";
import {
  appraisalScoreBand,
  localDateValue,
  quarterlyAppraisalCategories,
  type AppraisalScoreKey,
  type AppraisalStudent,
  type QuarterlyAppraisal,
} from "@/lib/quarterly-appraisal";
import { useDemoTypedValue } from "./demo-movie/DemoTypedText";
import { useDemoMotionEnabled } from "@/components/DemoMotion";
import { openArogya, publishArogyaContext } from "@/lib/arogya-context";
import { displayAssistantError } from "./arogya/assistantCopy";

function blankScores(): Record<AppraisalScoreKey, string> {
  return Object.fromEntries(quarterlyAppraisalCategories.map(({ key }) => [key, ""])) as Record<AppraisalScoreKey, string>;
}

/**
 * A small score button that opens a compact 1–9 slider. The slider starts unscored: the first touch
 * sets a score, so nothing is saved just because the slider happened to rest on a number.
 */
function ScorePicker({ id, label, value, invalid, onChange }: { id: string; label: string; value: string; invalid: boolean; onChange: (value: string) => void }) {
  const [open, setOpen] = React.useState(false);
  const current = value ? Number(value) : 5;
  const touch = () => { if (!value) onChange(String(current)); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          aria-label={`Score for ${label}${value ? `: ${value}` : ", not scored"}`}
          aria-invalid={invalid || undefined}
          className={cn(
            "grid size-11 shrink-0 place-items-center rounded-full border text-base font-bold tabular-nums transition-all active:scale-95",
            value ? "border-forest bg-forest text-white shadow-sm" : invalid ? "border-terracotta bg-terracotta-soft text-terracotta" : "border-line-soft bg-white text-helper hover:border-forest/40",
            open && "ring-4 ring-forest/15",
          )}
        >
          {value || "–"}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" sideOffset={8} className="w-64 rounded-2xl border-line-soft bg-white p-4 shadow-xl">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <p className="min-w-0 truncate text-xs font-medium text-soft-ink">{label}</p>
          <span className={cn("text-2xl font-bold tabular-nums transition-colors", value ? "text-forest" : "text-helper")}>{value || "–"}</span>
        </div>
        <Slider
          min={1}
          max={9}
          step={1}
          value={[current]}
          aria-label={`Score for ${label}`}
          onPointerDown={touch}
          onKeyDown={touch}
          onValueChange={([next]) => onChange(String(next))}
          onValueCommit={() => window.setTimeout(() => setOpen(false), 350)}
          className={cn("py-2 [&_[role=slider]]:size-6 [&_[role=slider]]:border-forest [&_[role=slider]]:shadow-md", !value && "opacity-50")}
        />
        <div className="mt-1 flex justify-between px-1 text-[10px] tabular-nums text-helper" aria-hidden="true">
          {Array.from({ length: 9 }, (_, index) => (
            <button key={index} type="button" tabIndex={-1} onClick={() => { onChange(String(index + 1)); window.setTimeout(() => setOpen(false), 250); }}
              className={cn("w-4 rounded text-center", Number(value) === index + 1 && "font-bold text-forest")}>{index + 1}</button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function QuarterlyAppraisalSection() {
  const scoreSlider = Boolean(useDepartment().config?.enabledFeatures?.appraisalScoreSlider);
  const currentUser = React.useMemo(() => getCurrentUser(), []);
  const now = new Date();
  const [students, setStudents] = React.useState<AppraisalStudent[]>([]);
  const [studentsLoading, setStudentsLoading] = React.useState(true);
  const [studentsError, setStudentsError] = React.useState<string | null>(null);
  const [studentId, setStudentId] = React.useState("");
  const [appraisals, setAppraisals] = React.useState<QuarterlyAppraisal[]>([]);
  const [appraisalsLoading, setAppraisalsLoading] = React.useState(false);
  const [appraisalsError, setAppraisalsError] = React.useState<string | null>(null);
  const [quarter, setQuarter] = React.useState(String(Math.floor(now.getMonth() / 3) + 1));
  const [year, setYear] = React.useState(String(now.getFullYear()));
  const [appraisalDate, setAppraisalDate] = React.useState(localDateValue(now));
  const [publications, setPublications] = React.useState("");
  const [scores, setScores] = React.useState<Record<AppraisalScoreKey, string>>(blankScores);
  const [facultyRemarks, setFacultyRemarks] = React.useState("");
  const [remediationSuggestions, setRemediationSuggestions] = React.useState("");
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [draftLoading, setDraftLoading] = React.useState(false);
  const [draftError, setDraftError] = React.useState<string | null>(null);

  const [facultyRemarksTarget, setFacultyRemarksTarget] = React.useState("");
  const [remediationTarget, setRemediationTarget] = React.useState("");
  const [hasDrafted, setHasDrafted] = React.useState(false);
  
  const [userEditedRemarks, setUserEditedRemarks] = React.useState(false);
  const [userEditedRemediation, setUserEditedRemediation] = React.useState(false);

  React.useEffect(() => {
    if (!studentId) { publishArogyaContext(null); return; }
    const validationCodes: string[] = [];
    const issueText = formError ?? draftError ?? "";
    if (/already exists|already been/i.test(issueText)) validationCodes.push("appraisal_exists");
    if (/remediation/i.test(issueText)) validationCodes.push("remediation_required");
    if (/publication/i.test(issueText)) validationCodes.push("publication_required");
    if (/date/i.test(issueText)) validationCodes.push("date_required");
    if (/score|10 scores/i.test(issueText)) validationCodes.push("score_required");
    publishArogyaContext({
      studentId: Number(studentId),
      ...(Number(quarter) >= 1 && Number(quarter) <= 4 && Number(year) >= 2000 && Number(year) <= 2200
        ? { appraisalPeriod: { quarter: Number(quarter), year: Number(year) } } : {}),
      ...(validationCodes.length ? { validationCodes } : {}),
    });
  }, [studentId, quarter, year, formError, draftError]);

  const demoMotionEnabled = useDemoMotionEnabled();
  const { revealedText: revealedRemarks } = useDemoTypedValue(facultyRemarksTarget, isDemoMode() && demoMotionEnabled);
  const { revealedText: revealedRemediation } = useDemoTypedValue(remediationTarget, isDemoMode() && demoMotionEnabled);

  React.useEffect(() => {
    if (isDemoMode() && facultyRemarksTarget && !userEditedRemarks) {
      setFacultyRemarks(revealedRemarks);
    }
  }, [revealedRemarks, facultyRemarksTarget, userEditedRemarks]);

  React.useEffect(() => {
    if (isDemoMode() && remediationTarget && !userEditedRemediation) {
      setRemediationSuggestions(revealedRemediation);
    }
  }, [revealedRemediation, remediationTarget, userEditedRemediation]);

  const loadStudents = React.useCallback(async () => {
    setStudentsLoading(true);
    setStudentsError(null);
    try {
      const result = await apiGet("/api/appraisals/students");
      setStudents(Array.isArray(result) ? result : []);
    } catch (error: any) {
      setStudentsError(error?.message || "Could not load the students available for appraisal.");
    } finally {
      setStudentsLoading(false);
    }
  }, []);

  const loadAppraisals = React.useCallback(async (targetStudentId: string) => {
    if (!targetStudentId) {
      setAppraisals([]);
      setAppraisalsError(null);
      return;
    }
    setAppraisalsLoading(true);
    setAppraisalsError(null);
    try {
      const result = await apiGet(`/api/appraisals/students/${targetStudentId}`);
      setAppraisals(Array.isArray(result) ? result : []);
    } catch (error: any) {
      setAppraisalsError(error?.message || "Could not load saved quarterly appraisals.");
      setAppraisals([]);
    } finally {
      setAppraisalsLoading(false);
    }
  }, []);

  React.useEffect(() => { loadStudents(); }, [loadStudents]);
  React.useEffect(() => { loadAppraisals(studentId); }, [loadAppraisals, studentId]);

  const firstMissingScore = quarterlyAppraisalCategories.find(({ key }) => !scores[key]);
  const requiredFieldsReady = Boolean(studentId && quarter && year && appraisalDate && publications && !firstMissingScore);

  const onStudentChange = (value: string) => {
    setStudentId(value);
    setScores(blankScores());
    setFacultyRemarks("");
    setRemediationSuggestions("");
    setPublications("");
    setFormError(null);
    setDraftError(null);
    setHasDrafted(false);
    setFacultyRemarksTarget("");
    setRemediationTarget("");
  };

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    if (!studentId || !quarter || !year || !appraisalDate || !publications || firstMissingScore) {
      setFormError("Complete the student, quarter, year, date, publication status, and all 10 scores.");
      if (firstMissingScore) document.getElementById(`appraisal-${firstMissingScore.key}`)?.focus();
      else if (!studentId) document.getElementById("appraisal-student")?.focus();
      else if (!publications) document.getElementById("appraisal-publications")?.focus();
      return;
    }
    const anyLowScore = quarterlyAppraisalCategories.some(({ key }) => Number(scores[key]) < 4);
    if (anyLowScore && !remediationSuggestions.trim()) {
      setFormError("Add remediation suggestions because at least one score is below 4.");
      document.getElementById("appraisal-remediation")?.focus();
      return;
    }

    setSaving(true);
    try {
      const scoreValues = Object.fromEntries(quarterlyAppraisalCategories.map(({ key }) => [key, Number(scores[key])]));
      await apiPost(`/api/appraisals/students/${studentId}`, {
        quarter: Number(quarter),
        year: Number(year),
        appraisalDate,
        publications: publications === "yes",
        facultyRemarks: facultyRemarks.trim(),
        remediationSuggestions: remediationSuggestions.trim(),
        ...scoreValues,
      });
      toast.success("Quarterly appraisal saved");
      setScores(blankScores());
      setFacultyRemarks("");
      setRemediationSuggestions("");
      setPublications("");
      setHasDrafted(false);
      setFacultyRemarksTarget("");
      setRemediationTarget("");
      await loadAppraisals(studentId);
    } catch (error: any) {
      setFormError(error?.message || "Could not save this quarterly appraisal. Check the entries and try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleDraftWithArogya = async () => {
    if (draftLoading || saving) return;
    if (!requiredFieldsReady) {
      setFormError("Complete the student, quarter, year, date, publication status, and all 10 scores before drafting.");
      if (!studentId) document.getElementById("appraisal-student")?.focus();
      else if (!publications) document.getElementById("appraisal-publications")?.focus();
      else if (firstMissingScore) document.getElementById(`appraisal-${firstMissingScore.key}`)?.focus();
      return;
    }
    setFormError(null);
    setDraftLoading(true);
    setDraftError(null);
    try {
      const result = await apiPost(`/api/arogya/appraisal-draft/${studentId}`, {});
      if (isDemoMode()) {
        setHasDrafted(true);
        setUserEditedRemarks(false);
        setUserEditedRemediation(false);
        setFacultyRemarksTarget("");
        setRemediationTarget("");
        setTimeout(() => {
          setFacultyRemarksTarget(result.facultyRemarks ?? "");
          setRemediationTarget(result.remediationSuggestions ?? "");
        }, 10);
      } else {
        setFacultyRemarks(result.facultyRemarks ?? "");
        setRemediationSuggestions(result.remediationSuggestions ?? "");
      }
    } catch (err: any) {
      // apiPost throws ApiError; the Arogya routes return { error: "..." } not { message: "..." }
      // so we read err.data.error first, then fall back to err.message
      setDraftError(displayAssistantError(err?.data?.error || err?.message, "Mochi couldn't draft remarks right now."));
    } finally {
      setDraftLoading(false);
    }
  };

  return (
    <section data-tour="quarterly-appraisal" className="space-y-5" aria-labelledby="quarterly-appraisal-heading">
      <Card className="border-line-soft bg-white">
        <CardHeader className="border-b border-line-soft pb-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-lg bg-mist p-2 text-forest"><ClipboardCheck className="h-5 w-5" aria-hidden="true" /></div>
            <div>
              <CardTitle id="quarterly-appraisal-heading" className="text-base font-bold text-ink">Postgraduate students quarterly appraisal</CardTitle>
              <CardDescription className="mt-1 text-sm text-soft-ink">
                "Record and review appraisals for approved students in your department."
                {!scoreSlider && <>{" "}Scores use the form guide: 1–3 Not Satisfactory, 4–6 Satisfactory, 7–9 More Than Satisfactory.</>}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-5 sm:p-6">
          {studentsLoading ? (
            <div className="flex min-h-24 items-center justify-center text-sm text-soft-ink" role="status">Loading available students…</div>
          ) : studentsError ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-border bg-status p-4" role="alert">
              <p className="text-sm text-status-foreground">{studentsError}</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={loadStudents}>Try again</Button>
                <Button type="button" variant="outline" size="sm" onClick={openArogya}>Ask Mochi about this</Button>
              </div>
            </div>
          ) : students.length === 0 ? (
            <div className="rounded-lg border border-dashed border-input bg-mist p-5 text-sm text-soft-ink">
              There are no approved students in your department to appraise.
            </div>
          ) : (
            <form noValidate onSubmit={handleSave} className="space-y-6" aria-busy={saving}>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="appraisal-student">PG student</Label>
                  <Select value={studentId} onValueChange={onStudentChange}>
                    <SelectTrigger id="appraisal-student" aria-invalid={Boolean(formError && !studentId)}>
                      <SelectValue placeholder="Select a student" />
                    </SelectTrigger>
                    <SelectContent>
                      {students.map((student) => <SelectItem key={student.id} value={String(student.id)}>{student.name} · {student.registrationNumber}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="appraisal-quarter">Quarter</Label>
                  <Select value={quarter} onValueChange={setQuarter}>
                    <SelectTrigger id="appraisal-quarter"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[1, 2, 3, 4].map((value) => <SelectItem key={value} value={String(value)}>Quarter {value}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="appraisal-year">Year</Label>
                  <Input id="appraisal-year" type="number" min="2000" max="2200" value={year} onChange={(event) => setYear(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="appraisal-date">Date / month</Label>
                  <Input id="appraisal-date" type="date" value={appraisalDate} onChange={(event) => setAppraisalDate(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="appraisal-publications">Publications</Label>
                  <Select value={publications} onValueChange={setPublications}>
                    <SelectTrigger id="appraisal-publications" aria-invalid={Boolean(formError && !publications)}>
                      <SelectValue placeholder="Select yes or no" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="yes">Yes</SelectItem>
                      <SelectItem value="no">No</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <h4 className="text-sm font-semibold text-ink">Appraisal scores</h4>
                  <p className="mt-1 text-xs text-soft-ink">{scoreSlider ? "Tap a circle to give a score from 1 to 9 for every category." : "Choose one score from 1 to 9 for every category."}</p>
                </div>
                {scoreSlider ? (
                  <ul className="divide-y divide-line-soft rounded-lg border border-line-soft">
                    {quarterlyAppraisalCategories.map(({ key, label }) => (
                      <li key={key} className="flex items-center justify-between gap-3 px-4 py-2.5">
                        <p className="min-w-0 text-sm font-medium text-ink">{label}</p>
                        <ScorePicker id={`appraisal-${key}`} label={label} value={scores[key]} invalid={Boolean(formError && !scores[key])}
                          onChange={(value) => setScores((current) => ({ ...current, [key]: value }))} />
                      </li>
                    ))}
                  </ul>
                ) : (
                <div className="overflow-x-auto rounded-lg border border-line-soft">
                  <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
                    <caption className="sr-only">Quarterly appraisal score entry</caption>
                    <thead className="bg-mist text-xs uppercase tracking-wide text-soft-ink">
                      <tr><th scope="col" className="px-4 py-3">Particulars</th><th scope="col" className="w-60 px-4 py-3">Score (1–9)</th></tr>
                    </thead>
                    <tbody className="divide-y divide-line-soft">
                      {quarterlyAppraisalCategories.map(({ key, label }) => (
                        <tr key={key}>
                          <th scope="row" className="px-4 py-3 font-medium text-ink">{label}</th>
                          <td className="px-4 py-2.5">
                            <Select value={scores[key]} onValueChange={(value) => setScores((current) => ({ ...current, [key]: value }))}>
                              <SelectTrigger id={`appraisal-${key}`} aria-label={`Score for ${label}`} aria-invalid={Boolean(formError && !scores[key])} className="h-10">
                                <SelectValue placeholder="Select score" />
                              </SelectTrigger>
                              <SelectContent>
                                {Array.from({ length: 9 }, (_, index) => index + 1).map((score) => (
                                  <SelectItem key={score} value={String(score)}>{score} · {appraisalScoreBand(score)}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                )}
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5" data-tour="appraisal-remarks">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                    <div className="min-w-0">
                      <Label htmlFor="appraisal-faculty-remarks">Faculty remarks</Label>
                      <p id="appraisal-draft-help" className="mt-1 text-xs leading-relaxed text-helper">
                        Mochi drafts from training progress and posting data; it does not use the selected quarter or entered scores.
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-tour="appraisal-draft"
                      disabled={!requiredFieldsReady || draftLoading || saving}
                      onClick={handleDraftWithArogya}
                      aria-describedby="appraisal-draft-help"
                      className="min-h-11 shrink-0 gap-1.5 border-line-soft bg-white px-3 text-forest shadow-sm hover:bg-mist focus-visible:ring-ring"
                      id="appraisal-draft-arogya"
                    >
                      <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {draftLoading ? "Drafting…" : "Draft with Mochi"}
                    </Button>
                  </div>
                  {draftError && <div className="flex flex-wrap items-center justify-between gap-2" role="alert">
                    <p className="text-xs text-status-foreground">{draftError}</p>
                    <Button type="button" variant="outline" size="sm" className="min-h-10" onClick={openArogya}>Ask Mochi about this</Button>
                  </div>}
                  <Textarea
                    id="appraisal-faculty-remarks"
                    className="min-h-24 resize-none"
                    maxLength={5000}
                    value={facultyRemarks}
                    onChange={(event) => {
                      setFacultyRemarks(event.target.value);
                      if (isDemoMode()) setUserEditedRemarks(true);
                    }}
                    placeholder="Faculty remarks on this student's progress"
                  />
                  {isDemoMode() && hasDrafted && <p className="text-[10px] text-helper font-medium text-right">Sample AI output</p>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="appraisal-remediation">Remediation suggestions</Label>
                  <p id="appraisal-remediation-help" className="text-xs text-soft-ink">Required if any category score is below 4.</p>
                  <Textarea
                    id="appraisal-remediation"
                    aria-invalid={Boolean(formError && quarterlyAppraisalCategories.some(({ key }) => Number(scores[key]) < 4) && !remediationSuggestions.trim())}
                    aria-describedby="appraisal-remediation-help"
                    className="min-h-24 resize-none"
                    maxLength={5000}
                    value={remediationSuggestions}
                    onChange={(event) => {
                      setRemediationSuggestions(event.target.value);
                      if (isDemoMode()) setUserEditedRemediation(true);
                    }}
                    placeholder="Add the suggested remediation when a score is below 4"
                  />
                </div>
              </div>

              {formError && <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-status-border bg-status px-3 py-2" role="alert">
                <p className="text-sm text-status-foreground">{formError}</p>
                <Button type="button" variant="outline" size="sm" className="min-h-10" onClick={openArogya}>Ask Mochi about this</Button>
              </div>}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-4">
                <p className="text-xs text-helper">The saved form will be visible to the student and can be printed.</p>
                <Button type="submit" disabled={saving} className="min-w-44 gap-2">
                  <Save className="h-4 w-4" aria-hidden="true" />
                  {saving ? "Saving appraisal…" : "Save quarterly appraisal"}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      {studentId && (
        <Card className="border-line-soft bg-white">
          <CardHeader className="border-b border-line-soft pb-4">
            <div className="flex items-center justify-between gap-3">
              <div><CardTitle className="text-base">Saved quarterly appraisals</CardTitle><CardDescription className="mt-1">Review or print the records available to your role.</CardDescription></div>
              <Printer className="h-5 w-5 shrink-0 text-helper" aria-hidden="true" />
            </div>
          </CardHeader>
          <CardContent className="space-y-4 p-5 sm:p-6">
            {appraisalsLoading ? <p className="py-5 text-center text-sm text-soft-ink" role="status">Loading saved appraisals…</p>
              : appraisalsError ? (
                <div className="flex flex-wrap items-center justify-between gap-3" role="alert">
                  <p className="text-sm text-status-foreground">{appraisalsError}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => loadAppraisals(studentId)}>Try again</Button>
                    <Button type="button" variant="outline" size="sm" onClick={openArogya}>Ask Mochi about this</Button>
                  </div>
                </div>
              )
                : appraisals.length === 0 ? <p className="py-5 text-center text-sm text-soft-ink">No quarterly appraisal has been saved for this student yet.</p>
                  : appraisals.map((appraisal) => <QuarterlyAppraisalRecord key={appraisal.id} appraisal={appraisal} />)}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
