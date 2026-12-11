import * as React from "react";
import { useSearch } from "wouter";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { PlusCircle } from "lucide-react";
import { apiPost } from "@/lib/apiClient";
import { QuarterlyAppraisalSection } from "@/components/QuarterlyAppraisalSection";
import { MonthlyAssessmentSection } from "@/components/MonthlyAssessmentSection";

// Called by ProfessorPortal, not by FacultyAssessments, so a half-typed form
// survives switching tabs (the tab body unmounts when it is not active).
export function useAssessmentForm() {
  const [assessExamName, setAssessExamName] = React.useState("");
  const [assessStudentId, setAssessStudentId] = React.useState("");
  const [assessMarks, setAssessMarks] = React.useState("");
  const [assessType, setAssessType] = React.useState<string>("quarterly");
  const [assessDate, setAssessDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [assessSubmitting, setAssessSubmitting] = React.useState(false);
  return {
    assessExamName, setAssessExamName,
    assessStudentId, setAssessStudentId,
    assessMarks, setAssessMarks,
    assessType, setAssessType,
    assessDate, setAssessDate,
    assessSubmitting, setAssessSubmitting,
  };
}

export function FacultyAssessments({ embedded, form, allStudents, extendedAssessmentTypes, monthlyAssessmentEnabled, hideQuarterlyAppraisal }: {
  embedded: boolean;
  form: ReturnType<typeof useAssessmentForm>;
  allStudents: any[];
  extendedAssessmentTypes: boolean;
  monthlyAssessmentEnabled: boolean;
  hideQuarterlyAppraisal: boolean;
}) {
  const {
    assessExamName, setAssessExamName,
    assessStudentId, setAssessStudentId,
    assessMarks, setAssessMarks,
    assessType, setAssessType,
    assessDate, setAssessDate,
    assessSubmitting, setAssessSubmitting,
  } = form;

  // `?intent=` comes from the faculty (+) actions (see lib/faculty-add-actions).
  // Ignored inside the HOD portal, which owns its own URL.
  const search = useSearch();
  const addFormRef = React.useRef<HTMLDivElement>(null);
  const feedbackRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (embedded) return;
    const intent = new URLSearchParams(search).get("intent");
    if (intent === "add-assessment") {
      addFormRef.current?.scrollIntoView({ block: "start" });
      addFormRef.current?.querySelector<HTMLElement>("form button, form input")?.focus({ preventScroll: true });
    } else if (intent === "give-feedback") {
      feedbackRef.current?.scrollIntoView({ block: "start" });
    } else {
      return;
    }
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.hash);
  }, [embedded, search]);

  return (
    <>
      <div ref={addFormRef} className="scroll-mt-20">
      <Card data-tour="faculty-add-assessment" className="border border-line-soft bg-white">
        <CardHeader className="pb-3 border-b border-line-soft">
          <CardTitle className="text-base font-bold text-ink">Add Assessment Score</CardTitle>
          <CardDescription className="text-xs text-helper">
            Enter exam results for a student in your department. The assessment will be attributed to your account automatically.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-6">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!assessExamName || !assessMarks || !assessStudentId) {
                toast.error("Please fill in all required fields");
                return;
              }
              setAssessSubmitting(true);
              try {
                await apiPost(`/api/students/${assessStudentId}/assessments`, {
                  examName: assessExamName,
                  type: assessType,
                  date: assessDate,
                  marks: assessMarks,
                });
                toast.success("Assessment recorded successfully");
                setAssessExamName("");
                setAssessStudentId("");
                setAssessMarks("");
                setAssessType(extendedAssessmentTypes ? "continuous" : "quarterly");
                setAssessDate(new Date().toISOString().slice(0, 10));
              } catch (err: any) {
                toast.error(err.message || "Failed to record assessment");
              } finally {
                setAssessSubmitting(false);
              }
            }}
            className="space-y-5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-ink">Student <span className="text-status-foreground">*</span></label>
                <Select value={assessStudentId} onValueChange={setAssessStudentId}>
                  <SelectTrigger className="text-xs">
                    <SelectValue placeholder="Select student" />
                  </SelectTrigger>
                  <SelectContent>
                    {allStudents.map((s: any) => (
                      <SelectItem key={s.id} value={String(s.id)}>
                        {s.name}
                        {s.registrationNumber ? ` — ${s.registrationNumber}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-ink">Exam Name <span className="text-status-foreground">*</span></label>
                <Input
                  value={assessExamName}
                  onChange={(e) => setAssessExamName(e.target.value)}
                  placeholder="e.g. Q1 Theory Exam 2026"
                  className="text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-ink">Marks (out of 100) <span className="text-status-foreground">*</span></label>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  value={assessMarks}
                  onChange={(e) => setAssessMarks(e.target.value)}
                  placeholder="e.g. 78"
                  className="text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-ink">Type</label>
                <Select value={assessType} onValueChange={(val: any) => setAssessType(val)}>
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {extendedAssessmentTypes ? (
                      <>
                        <SelectItem value="continuous">Continuous</SelectItem>
                        <SelectItem value="quarterly">Quarterly</SelectItem>
                        <SelectItem value="half_yearly">Half Yearly</SelectItem>
                        <SelectItem value="annual">Annual</SelectItem>
                      </>
                    ) : (
                      <>
                        <SelectItem value="quarterly">Quarterly</SelectItem>
                        <SelectItem value="annual">Annual</SelectItem>
                      </>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-ink">Date</label>
                <Input
                  type="date"
                  value={assessDate}
                  onChange={(e) => setAssessDate(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>
            <Button
              type="submit"
              disabled={assessSubmitting}
              className="bg-forest hover:bg-deep text-white font-semibold text-xs gap-2"
            >
              <PlusCircle className="h-4 w-4" />
              {assessSubmitting ? "Saving..." : "Record Assessment"}
            </Button>
          </form>
        </CardContent>
      </Card>
      </div>
      {(monthlyAssessmentEnabled || !hideQuarterlyAppraisal) && (
        <div ref={feedbackRef} className="scroll-mt-20">
          {monthlyAssessmentEnabled ? <MonthlyAssessmentSection /> : <QuarterlyAppraisalSection />}
        </div>
      )}
    </>
  );
}
