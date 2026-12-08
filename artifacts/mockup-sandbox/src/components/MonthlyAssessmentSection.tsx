import * as React from "react";
import { ClipboardCheck, Pencil, RefreshCcw, Save, Trash2 } from "lucide-react";
import {
  MONTHLY_ASSESSMENT_CRITERIA,
  MONTHLY_ASSESSMENT_MAX_TOTAL,
  MONTHLY_ASSESSMENT_SCALE,
  computeMonthlyAssessmentTotal,
  monthlyAssessmentScaleLabel,
  type MonthlyAssessment,
  type MonthlyAssessmentScoreKey,
} from "@workspace/api-zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalDescription,
  ResponsiveModalFooter,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
} from "@/components/ui/responsive-modal";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/apiClient";
import { localDateValue } from "@/lib/quarterly-appraisal";
import { getCurrentUser } from "@/lib/session";
import { toast } from "sonner";

type MonthlyAssessmentStudent = {
  id: number;
  name: string;
  registrationNumber: string | null;
  batch: string | null;
  canWrite?: boolean;
};

const MONTH_OPTIONS = [
  { value: 1, label: "January", short: "JAN." },
  { value: 2, label: "February", short: "FEB." },
  { value: 3, label: "March", short: "MAR." },
  { value: 4, label: "April", short: "APR." },
  { value: 5, label: "May", short: "MAY" },
  { value: 6, label: "June", short: "JUNE" },
  { value: 7, label: "July", short: "JULY" },
  { value: 8, label: "August", short: "AUG." },
  { value: 9, label: "September", short: "SEPT." },
  { value: 10, label: "October", short: "OCT." },
  { value: 11, label: "November", short: "NOV." },
  { value: 12, label: "December", short: "DEC." },
] as const;

const SCALE_VALUES = [0, 1, 2, 3, 4] as const;

export function formatMonthlyColumnHeader(month: number, year: number): string {
  const found = MONTH_OPTIONS.find((item) => item.value === month);
  return `${found?.short ?? String(month).padStart(2, "0")} ${year}`;
}

function blankMonthlyScores(): Record<MonthlyAssessmentScoreKey, string> {
  return Object.fromEntries(
    MONTHLY_ASSESSMENT_CRITERIA.map(({ key }) => [key, ""]),
  ) as Record<MonthlyAssessmentScoreKey, string>;
}

function scoresFromRecord(record: MonthlyAssessment): Record<MonthlyAssessmentScoreKey, string> {
  return Object.fromEntries(
    MONTHLY_ASSESSMENT_CRITERIA.map(({ key }) => [key, String(record[key])]),
  ) as Record<MonthlyAssessmentScoreKey, string>;
}

function scaleLegendText(): string {
  return SCALE_VALUES.map((value) => `${value} ${MONTHLY_ASSESSMENT_SCALE[value]}`).join(" · ");
}

export function MonthlyAssessmentMatrix({
  assessments,
  printable = false,
  canEditRecord,
  onEdit,
  onDelete,
  busyId,
}: {
  assessments: MonthlyAssessment[];
  printable?: boolean;
  canEditRecord?: (record: MonthlyAssessment) => boolean;
  onEdit?: (record: MonthlyAssessment) => void;
  onDelete?: (record: MonthlyAssessment) => void;
  busyId?: string | null;
}) {
  const sorted = React.useMemo(
    () => [...assessments].sort((a, b) => (a.year - b.year) || (a.month - b.month)),
    [assessments],
  );

  const remarksEntries = React.useMemo(
    () => sorted.filter((item) => item.remarks && item.remarks.trim().length > 0),
    [sorted],
  );

  if (sorted.length === 0) {
    return (
      <p className="py-5 text-center text-sm text-soft-ink">
        No monthly assessments have been recorded yet.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line-soft bg-mist px-3.5 py-2 text-xs text-soft-ink">
        <span className="font-semibold text-ink">Evaluation Scale (0–4):</span>
        <span>{scaleLegendText()}</span>
      </div>

      <div className="overflow-x-auto rounded-lg border border-line-soft">
        <table className={`w-full border-collapse text-left ${printable ? "text-[11px]" : "text-sm"}`}>
          <caption className="sr-only">Monthly assessment matrix (criteria A–I on a 0–4 scale)</caption>
          <thead className="bg-mist text-xs uppercase tracking-wide text-soft-ink">
            <tr>
              <th scope="col" className="min-w-[16rem] border-b border-r border-line-soft px-3.5 py-2.5 font-semibold text-ink">
                Criteria
              </th>
              {sorted.map((record) => {
                const editable = !printable && Boolean(canEditRecord?.(record)) && (Boolean(onEdit) || Boolean(onDelete));
                return (
                  <th
                    key={record.id}
                    scope="col"
                    className="min-w-[6.5rem] border-b border-r border-line-soft px-3 py-2.5 text-center font-semibold text-ink last:border-r-0"
                  >
                    <div className="flex flex-col items-center gap-1">
                      <span>{formatMonthlyColumnHeader(record.month, record.year)}</span>
                      {editable && (
                        <div className="flex items-center gap-1 print:hidden">
                          {onEdit && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-6 w-6 text-soft-ink hover:text-ink"
                              aria-label={`Edit ${formatMonthlyColumnHeader(record.month, record.year)}`}
                              disabled={busyId === record.id}
                              onClick={() => onEdit(record)}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                          )}
                          {onDelete && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-6 w-6 text-soft-ink hover:text-status-foreground"
                              aria-label={`Delete ${formatMonthlyColumnHeader(record.month, record.year)}`}
                              disabled={busyId === record.id}
                              onClick={() => onDelete(record)}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-line-soft">
            {MONTHLY_ASSESSMENT_CRITERIA.map(({ code, key, label }) => (
              <tr key={key} className="hover:bg-mist/40">
                <th scope="row" className="border-r border-line-soft px-3.5 py-2.5 font-medium text-ink">
                  <span className="mr-1.5 font-semibold text-forest">{code}.</span>
                  {label}
                </th>
                {sorted.map((record) => {
                  const score = record[key];
                  return (
                    <td
                      key={`${record.id}-${key}`}
                      title={`${label}: ${score} (${monthlyAssessmentScaleLabel(score)})`}
                      className="border-r border-line-soft px-3 py-2.5 text-center font-semibold text-ink last:border-r-0"
                    >
                      {score}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-line-soft bg-mist/60">
            <tr>
              <th scope="row" className="border-r border-line-soft px-3.5 py-2.5 font-bold text-ink">
                Total / {MONTHLY_ASSESSMENT_MAX_TOTAL}
              </th>
              {sorted.map((record) => {
                const total = typeof record.totalScore === "number" ? record.totalScore : computeMonthlyAssessmentTotal(record);
                return (
                  <td key={`${record.id}-total`} className="border-r border-line-soft px-3 py-2.5 text-center font-bold text-forest last:border-r-0">
                    {total} / {MONTHLY_ASSESSMENT_MAX_TOTAL}
                  </td>
                );
              })}
            </tr>
            <tr className="border-t border-line-soft">
              <th scope="row" className="border-r border-line-soft px-3.5 py-2 text-xs font-semibold text-soft-ink">
                Assessor
              </th>
              {sorted.map((record) => (
                <td key={`${record.id}-assessor`} className="border-r border-line-soft px-3 py-2 text-center text-xs text-soft-ink last:border-r-0">
                  <div className="font-medium text-ink">{record.evaluatorName}</div>
                  {record.assessmentDate && <div className="text-[10px] text-helper">{record.assessmentDate}</div>}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>

      {remarksEntries.length > 0 && (
        <div className="rounded-lg border border-line-soft bg-mist/50 p-3.5 space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-soft-ink">Evaluator remarks</h4>
          <dl className="space-y-1.5 text-xs">
            {remarksEntries.map((record) => (
              <div key={`${record.id}-remark`} className="flex flex-col gap-0.5 sm:flex-row sm:gap-2">
                <dt className="shrink-0 font-semibold text-ink">{formatMonthlyColumnHeader(record.month, record.year)}:</dt>
                <dd className="whitespace-pre-wrap text-soft-ink">{record.remarks}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

export function MonthlyAssessmentSection() {
  const currentUser = React.useMemo(() => getCurrentUser(), []);
  const now = React.useMemo(() => new Date(), []);

  const [students, setStudents] = React.useState<MonthlyAssessmentStudent[]>([]);
  const [studentsLoading, setStudentsLoading] = React.useState(true);
  const [studentsError, setStudentsError] = React.useState<string | null>(null);

  const [studentId, setStudentId] = React.useState("");
  const [assessments, setAssessments] = React.useState<MonthlyAssessment[]>([]);
  const [assessmentsLoading, setAssessmentsLoading] = React.useState(false);
  const [assessmentsError, setAssessmentsError] = React.useState<string | null>(null);

  const [month, setMonth] = React.useState(String(now.getMonth() + 1));
  const [year, setYear] = React.useState(String(now.getFullYear()));
  const [assessmentDate, setAssessmentDate] = React.useState(localDateValue(now));
  const [scores, setScores] = React.useState<Record<MonthlyAssessmentScoreKey, string>>(blankMonthlyScores);
  const [remarks, setRemarks] = React.useState("");
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const [editingRecord, setEditingRecord] = React.useState<MonthlyAssessment | null>(null);
  const [editDate, setEditDate] = React.useState("");
  const [editScores, setEditScores] = React.useState<Record<MonthlyAssessmentScoreKey, string>>(blankMonthlyScores);
  const [editRemarks, setEditRemarks] = React.useState("");
  const [editError, setEditError] = React.useState<string | null>(null);
  const [editSaving, setEditSaving] = React.useState(false);

  const [deleteTarget, setDeleteTarget] = React.useState<MonthlyAssessment | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const selectedStudent = React.useMemo(
    () => students.find((item) => String(item.id) === studentId) ?? null,
    [students, studentId],
  );
  const canWriteSelected = selectedStudent ? selectedStudent.canWrite !== false : true;

  const loadStudents = React.useCallback(async () => {
    setStudentsLoading(true);
    setStudentsError(null);
    try {
      const result = await apiGet("/api/monthly-assessments/students");
      setStudents(Array.isArray(result) ? result : []);
    } catch (error: any) {
      setStudentsError(error?.message || "Could not load the students available for monthly assessment.");
    } finally {
      setStudentsLoading(false);
    }
  }, []);

  const loadAssessments = React.useCallback(async (targetStudentId: string) => {
    if (!targetStudentId) {
      setAssessments([]);
      setAssessmentsError(null);
      return;
    }
    setAssessmentsLoading(true);
    setAssessmentsError(null);
    try {
      const result = await apiGet(`/api/monthly-assessments/students/${targetStudentId}`);
      setAssessments(Array.isArray(result) ? result : []);
    } catch (error: any) {
      setAssessmentsError(error?.message || "Could not load monthly assessments for this student.");
      setAssessments([]);
    } finally {
      setAssessmentsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadStudents();
  }, [loadStudents]);

  React.useEffect(() => {
    void loadAssessments(studentId);
  }, [loadAssessments, studentId]);

  const firstMissingScore = MONTHLY_ASSESSMENT_CRITERIA.find(({ key }) => scores[key] === "");
  const enteredTotal = MONTHLY_ASSESSMENT_CRITERIA.reduce((sum, { key }) => {
    const val = scores[key];
    return val === "" ? sum : sum + Number(val);
  }, 0);

  const onStudentChange = (value: string) => {
    setStudentId(value);
    setScores(blankMonthlyScores());
    setRemarks("");
    setFormError(null);
  };

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);

    if (!canWriteSelected) {
      setFormError("Only the resident's assigned mentor or the HOD can record monthly assessments.");
      return;
    }

    const parsedYear = Number(year);
    const parsedMonth = Number(month);
    if (
      !studentId ||
      !Number.isInteger(parsedMonth) ||
      parsedMonth < 1 ||
      parsedMonth > 12 ||
      !Number.isInteger(parsedYear) ||
      parsedYear < 2000 ||
      parsedYear > 2200 ||
      !assessmentDate ||
      firstMissingScore
    ) {
      setFormError("Select a student, valid month, year (2000–2200), date, and all 9 criterion scores (0–4).");
      return;
    }

    setSaving(true);
    try {
      const scoreValues = Object.fromEntries(
        MONTHLY_ASSESSMENT_CRITERIA.map(({ key }) => [key, Number(scores[key])]),
      );
      await apiPost(`/api/monthly-assessments/students/${studentId}`, {
        month: parsedMonth,
        year: parsedYear,
        assessmentDate,
        ...scoreValues,
        remarks: remarks.trim() || null,
      });
      toast.success("Monthly assessment saved");
      setScores(blankMonthlyScores());
      setRemarks("");
      await loadAssessments(studentId);
    } catch (error: any) {
      setFormError(error?.message || "Could not save this monthly assessment.");
    } finally {
      setSaving(false);
    }
  };

  const canEditRecord = React.useCallback(
    (record: MonthlyAssessment) => {
      if (!currentUser) return false;
      if (currentUser.role === "hod") return true;
      return canWriteSelected && record.evaluatorId === currentUser.id;
    },
    [currentUser, canWriteSelected],
  );

  const openEditModal = (record: MonthlyAssessment) => {
    setEditingRecord(record);
    setEditDate(record.assessmentDate);
    setEditScores(scoresFromRecord(record));
    setEditRemarks(record.remarks ?? "");
    setEditError(null);
  };

  const handleUpdate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingRecord || !studentId) return;
    setEditError(null);

    const missing = MONTHLY_ASSESSMENT_CRITERIA.find(({ key }) => editScores[key] === "");
    if (!editDate || missing) {
      setEditError("Complete the assessment date and all 9 criterion scores.");
      return;
    }

    setEditSaving(true);
    setBusyId(editingRecord.id);
    try {
      const scoreValues = Object.fromEntries(
        MONTHLY_ASSESSMENT_CRITERIA.map(({ key }) => [key, Number(editScores[key])]),
      );
      await apiPatch(`/api/monthly-assessments/students/${studentId}/${editingRecord.id}`, {
        assessmentDate: editDate,
        ...scoreValues,
        remarks: editRemarks.trim() || null,
      });
      toast.success("Monthly assessment updated");
      setEditingRecord(null);
      await loadAssessments(studentId);
    } catch (error: any) {
      setEditError(error?.message || "Could not update this monthly assessment.");
    } finally {
      setEditSaving(false);
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !studentId) return;
    setBusyId(deleteTarget.id);
    try {
      await apiDelete(`/api/monthly-assessments/students/${studentId}/${deleteTarget.id}`);
      toast.success("Monthly assessment deleted");
      setDeleteTarget(null);
      await loadAssessments(studentId);
    } catch (error: any) {
      toast.error(error?.message || "Could not delete this monthly assessment.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-5" aria-labelledby="monthly-assessment-heading">
      <Card className="border-line-soft bg-white">
        <CardHeader className="border-b border-line-soft pb-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-lg bg-mist p-2 text-forest">
              <ClipboardCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <CardTitle id="monthly-assessment-heading" className="text-base font-bold text-ink">
                Postgraduate monthly evaluation (Criteria A–I)
              </CardTitle>
              <CardDescription className="mt-1 text-sm text-soft-ink">
                Record monthly resident evaluations on a 0–4 scale: {scaleLegendText()}.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-5 sm:p-6">
          {studentsLoading ? (
            <div className="flex min-h-24 items-center justify-center text-sm text-soft-ink" role="status">
              Loading available students…
            </div>
          ) : studentsError ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-border bg-status p-4" role="alert">
              <p className="text-sm text-status-foreground">{studentsError}</p>
              <Button type="button" variant="outline" size="sm" onClick={loadStudents}>
                <RefreshCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Try again
              </Button>
            </div>
          ) : students.length === 0 ? (
            <div className="rounded-lg border border-dashed border-input bg-mist p-5 text-sm text-soft-ink">
              There are no approved students in your department to evaluate.
            </div>
          ) : (
            <form noValidate onSubmit={handleSave} className="space-y-6" aria-busy={saving}>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="monthly-student">PG student</Label>
                  <Select value={studentId} onValueChange={onStudentChange}>
                    <SelectTrigger id="monthly-student">
                      <SelectValue placeholder="Select a student" />
                    </SelectTrigger>
                    <SelectContent>
                      {students.map((student) => (
                        <SelectItem key={student.id} value={String(student.id)}>
                          {student.name}
                          {student.registrationNumber ? ` · ${student.registrationNumber}` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="monthly-month">Month</Label>
                  <Select value={month} onValueChange={setMonth}>
                    <SelectTrigger id="monthly-month">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MONTH_OPTIONS.map((item) => (
                        <SelectItem key={item.value} value={String(item.value)}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="monthly-year">Year</Label>
                  <Input
                    id="monthly-year"
                    type="number"
                    min="2000"
                    max="2200"
                    value={year}
                    onChange={(event) => setYear(event.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="monthly-date">Assessment date</Label>
                  <Input
                    id="monthly-date"
                    type="date"
                    value={assessmentDate}
                    onChange={(event) => setAssessmentDate(event.target.value)}
                  />
                </div>
              </div>

              {selectedStudent && !canWriteSelected && (
                <div className="rounded-lg border border-line-soft bg-mist px-4 py-3 text-xs text-soft-ink" role="status">
                  You can view this student&apos;s monthly evaluation matrix below. Only their assigned mentor or the HOD can record or edit monthly scores.
                </div>
              )}

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-ink">Evaluation criteria (A–I)</h4>
                    <p className="mt-0.5 text-xs text-soft-ink">Assign a score from 0 to 4 for each criterion.</p>
                  </div>
                  <div className="rounded-md border border-line-soft bg-mist px-3 py-1 text-xs font-semibold text-ink">
                    Total: <span className="text-forest">{enteredTotal}</span> / {MONTHLY_ASSESSMENT_MAX_TOTAL}
                  </div>
                </div>
                <div className="overflow-x-auto rounded-lg border border-line-soft">
                  <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
                    <caption className="sr-only">Monthly assessment score entry</caption>
                    <thead className="bg-mist text-xs uppercase tracking-wide text-soft-ink">
                      <tr>
                        <th scope="col" className="px-4 py-3">Criterion</th>
                        <th scope="col" className="w-60 px-4 py-3">Score (0–4)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line-soft">
                      {MONTHLY_ASSESSMENT_CRITERIA.map(({ code, key, label }) => (
                        <tr key={key}>
                          <th scope="row" className="px-4 py-3 font-medium text-ink">
                            <span className="mr-2 font-semibold text-forest">{code}.</span>
                            {label}
                          </th>
                          <td className="px-4 py-2.5">
                            <Select
                              value={scores[key]}
                              disabled={!canWriteSelected}
                              onValueChange={(value) => setScores((current) => ({ ...current, [key]: value }))}
                            >
                              <SelectTrigger id={`monthly-${key}`} aria-label={`Score for ${label}`} className="h-10">
                                <SelectValue placeholder="Select score" />
                              </SelectTrigger>
                              <SelectContent>
                                {SCALE_VALUES.map((score) => (
                                  <SelectItem key={score} value={String(score)}>
                                    {score} · {MONTHLY_ASSESSMENT_SCALE[score]}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="monthly-remarks">Remarks (optional)</Label>
                <Textarea
                  id="monthly-remarks"
                  className="min-h-20 resize-none"
                  maxLength={2000}
                  disabled={!canWriteSelected}
                  value={remarks}
                  onChange={(event) => setRemarks(event.target.value)}
                  placeholder="Optional faculty remarks for this month's evaluation"
                />
              </div>

              {formError && (
                <div className="rounded-md border border-status-border bg-status px-3 py-2 text-sm text-status-foreground" role="alert">
                  {formError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-4">
                <p className="text-xs text-helper">One record per student per month/year. Saved evaluations appear in the student&apos;s logbook and print view.</p>
                <Button type="submit" disabled={saving || !canWriteSelected} className="min-w-44 gap-2">
                  <Save className="h-4 w-4" aria-hidden="true" />
                  {saving ? "Saving…" : "Save monthly assessment"}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      {studentId && (
        <Card className="border-line-soft bg-white">
          <CardHeader className="border-b border-line-soft pb-4">
            <CardTitle className="text-base">Month-by-month evaluation matrix</CardTitle>
            <CardDescription className="mt-1">
              Recorded monthly scores across criteria A–I for {selectedStudent?.name ?? "selected student"}.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-5 sm:p-6">
            {assessmentsLoading ? (
              <p className="py-5 text-center text-sm text-soft-ink" role="status">Loading monthly assessments…</p>
            ) : assessmentsError ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-border bg-status p-4" role="alert">
                <p className="text-sm text-status-foreground">{assessmentsError}</p>
                <Button type="button" size="sm" variant="outline" onClick={() => loadAssessments(studentId)}>
                  <RefreshCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Try again
                </Button>
              </div>
            ) : (
              <MonthlyAssessmentMatrix
                assessments={assessments}
                canEditRecord={canEditRecord}
                onEdit={openEditModal}
                onDelete={(record) => setDeleteTarget(record)}
                busyId={busyId}
              />
            )}
          </CardContent>
        </Card>
      )}

      <ResponsiveModal open={Boolean(editingRecord)} onOpenChange={(open) => { if (!open && !editSaving) setEditingRecord(null); }}>
        <ResponsiveModalContent className="sm:max-w-[680px] max-h-[85vh] overflow-y-auto bg-white">
          {editingRecord && (
            <form onSubmit={handleUpdate} className="space-y-4">
              <ResponsiveModalHeader>
                <ResponsiveModalTitle>
                  Edit Monthly Assessment — {formatMonthlyColumnHeader(editingRecord.month, editingRecord.year)}
                </ResponsiveModalTitle>
                <ResponsiveModalDescription>
                  Update criterion scores, assessment date, or remarks for {editingRecord.studentName}.
                </ResponsiveModalDescription>
              </ResponsiveModalHeader>

              <div className="space-y-1.5">
                <Label htmlFor="edit-monthly-date">Assessment date</Label>
                <Input
                  id="edit-monthly-date"
                  type="date"
                  value={editDate}
                  onChange={(event) => setEditDate(event.target.value)}
                />
              </div>

              <div className="overflow-x-auto rounded-lg border border-line-soft">
                <table className="w-full border-collapse text-left text-sm">
                  <tbody className="divide-y divide-line-soft">
                    {MONTHLY_ASSESSMENT_CRITERIA.map(({ code, key, label }) => (
                      <tr key={key}>
                        <th scope="row" className="px-3.5 py-2.5 font-medium text-ink">
                          <span className="mr-1.5 font-semibold text-forest">{code}.</span>
                          {label}
                        </th>
                        <td className="w-52 px-3.5 py-2">
                          <Select
                            value={editScores[key]}
                            onValueChange={(value) => setEditScores((current) => ({ ...current, [key]: value }))}
                          >
                            <SelectTrigger aria-label={`Edit score for ${label}`} className="h-9">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {SCALE_VALUES.map((score) => (
                                <SelectItem key={score} value={String(score)}>
                                  {score} · {MONTHLY_ASSESSMENT_SCALE[score]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-monthly-remarks">Remarks</Label>
                <Textarea
                  id="edit-monthly-remarks"
                  className="min-h-20 resize-none"
                  maxLength={2000}
                  value={editRemarks}
                  onChange={(event) => setEditRemarks(event.target.value)}
                />
              </div>

              {editError && (
                <div className="rounded-md border border-status-border bg-status px-3 py-2 text-sm text-status-foreground" role="alert">
                  {editError}
                </div>
              )}

              <ResponsiveModalFooter className="gap-2">
                <Button type="button" variant="outline" disabled={editSaving} onClick={() => setEditingRecord(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={editSaving}>
                  {editSaving ? "Saving…" : "Save changes"}
                </Button>
              </ResponsiveModalFooter>
            </form>
          )}
        </ResponsiveModalContent>
      </ResponsiveModal>

      <ResponsiveModal open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open && !busyId) setDeleteTarget(null); }}>
        <ResponsiveModalContent className="sm:max-w-[440px] bg-white">
          {deleteTarget && (
            <>
              <ResponsiveModalHeader>
                <ResponsiveModalTitle>Delete monthly assessment?</ResponsiveModalTitle>
                <ResponsiveModalDescription>
                  Remove the {formatMonthlyColumnHeader(deleteTarget.month, deleteTarget.year)} evaluation for {deleteTarget.studentName}. This cannot be undone.
                </ResponsiveModalDescription>
              </ResponsiveModalHeader>
              <ResponsiveModalFooter className="gap-2">
                <Button type="button" variant="outline" disabled={Boolean(busyId)} onClick={() => setDeleteTarget(null)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={Boolean(busyId)}
                  onClick={handleConfirmDelete}
                >
                  {busyId === deleteTarget.id ? "Deleting…" : "Delete"}
                </Button>
              </ResponsiveModalFooter>
            </>
          )}
        </ResponsiveModalContent>
      </ResponsiveModal>
    </section>
  );
}
