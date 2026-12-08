import * as React from "react";
import { ClipboardCheck, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatLogbookDate } from "@/lib/logbook-config";
import { apiGet } from "@/lib/apiClient";
import { getCurrentUser } from "@/lib/session";
import { useDepartment } from "@/lib/department-context";
import { toast } from "sonner";
import { QuarterlyAppraisalRecord } from "@/components/QuarterlyAppraisalRecord";
import { MonthlyAssessmentMatrix } from "@/components/MonthlyAssessmentSection";
import type { QuarterlyAppraisal } from "@/lib/quarterly-appraisal";
import type { MonthlyAssessment } from "@workspace/api-zod";

type Assessment = {
  number: number;
  examName: string;
  type: string;
  date: string;
  marks: number;
  maximum: number;
  assessorId: number;
  assessorName: string;
};

export function AssessmentsPage() {
  const [assessments, setAssessments] = React.useState<Assessment[]>([]);
  const user = React.useMemo(() => getCurrentUser(), []);
  const { config } = useDepartment();
  const extendedAssessmentTypes = Boolean(config?.enabledFeatures?.extendedAssessmentTypes);
  const monthlyAssessmentEnabled = Boolean(config?.enabledFeatures?.monthlyAssessment);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [appraisals, setAppraisals] = React.useState<QuarterlyAppraisal[]>([]);
  const [appraisalsLoading, setAppraisalsLoading] = React.useState(false);
  const [appraisalsError, setAppraisalsError] = React.useState<string | null>(null);
  const [monthlyAssessments, setMonthlyAssessments] = React.useState<MonthlyAssessment[]>([]);
  const [monthlyLoading, setMonthlyLoading] = React.useState(false);
  const [monthlyError, setMonthlyError] = React.useState<string | null>(null);

  const fetchAssessments = React.useCallback(async () => {
    if (!user?.studentProfileId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet(`/api/students/${user.studentProfileId}/assessments`);
      setAssessments(data || []);
    } catch (e: any) {
      toast.error("Failed to fetch assessments");
      // AGENTS.md sec 7 (SEC-17): assessments stays [] on failure, which otherwise
      // renders identically to "you genuinely have none yet" below.
      setError(e?.message || "Could not load your assessments");
    } finally {
      setLoading(false);
    }
  }, [user?.studentProfileId]);

  React.useEffect(() => {
    fetchAssessments();
  }, [fetchAssessments]);

  const fetchAppraisals = React.useCallback(async () => {
    if (!user?.studentProfileId) return;
    setAppraisalsLoading(true);
    setAppraisalsError(null);
    try {
      const data = await apiGet("/api/appraisals/mine");
      setAppraisals(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setAppraisalsError(e?.message || "Could not load your quarterly appraisals");
    } finally {
      setAppraisalsLoading(false);
    }
  }, [user?.studentProfileId]);

  React.useEffect(() => {
    fetchAppraisals();
  }, [fetchAppraisals]);

  const fetchMonthlyAssessments = React.useCallback(async () => {
    if (!user?.studentProfileId || !monthlyAssessmentEnabled) {
      setMonthlyAssessments([]);
      setMonthlyError(null);
      return;
    }
    setMonthlyLoading(true);
    setMonthlyError(null);
    try {
      const data = await apiGet("/api/monthly-assessments/mine");
      setMonthlyAssessments(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setMonthlyError(e?.message || "Could not load your monthly evaluations");
    } finally {
      setMonthlyLoading(false);
    }
  }, [user?.studentProfileId, monthlyAssessmentEnabled]);

  React.useEffect(() => {
    fetchMonthlyAssessments();
  }, [fetchMonthlyAssessments]);

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <p className="page-eyebrow flex items-center gap-2">Training progress</p>
          <h2 className="page-title mt-1">Assessments</h2>
          <p className="mt-2 text-sm text-helper">Your {extendedAssessmentTypes ? "continuous, quarterly, half yearly, and annual" : "quarterly and annual"} assessment results, entered by your faculty assessor.</p>
        </div>
      </div>

      <Card data-tour="student-assessments" className="border-card-edge bg-card">
        <CardHeader className="border-b border-card-edge">
          <CardTitle className="text-lg">Assessment Records</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
             <div className="p-8 text-center text-helper">Loading...</div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center gap-4 p-8 text-center" role="alert">
              <p className="text-sm font-medium text-status-foreground">{error}</p>
              <Button size="sm" variant="outline" onClick={fetchAssessments} className="border-status-border text-status-foreground">Try again</Button>
            </div>
          ) : assessments.length === 0 ? (
            <Empty className="py-14">
              <EmptyHeader>
                <EmptyMedia variant="icon"><ClipboardCheck className="h-6 w-6" /></EmptyMedia>
                <EmptyTitle>No assessments recorded</EmptyTitle>
                <EmptyDescription>Assessment scores will appear here once your faculty member enters them.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader className="bg-mist">
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Exam Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Marks</TableHead>
                  <TableHead>Assessed By</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {assessments.map((item) => (
                  <TableRow key={item.number}>
                    <TableCell className="font-medium text-ink">{formatLogbookDate(item.date)}</TableCell>
                    <TableCell>{item.examName}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="capitalize">{item.type?.replace(/_/g, " ")}</Badge>
                    </TableCell>
                    <TableCell className="font-bold text-ink">{item.marks} / {item.maximum}</TableCell>
                    <TableCell>{item.assessorName}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {monthlyAssessmentEnabled && (
        <section className="space-y-4" aria-labelledby="student-monthly-evaluations-heading">
          <div>
            <p className="page-eyebrow">Monthly evaluation</p>
            <h3 id="student-monthly-evaluations-heading" className="mt-1 text-xl font-bold text-ink">Postgraduate Monthly Evaluation Matrix</h3>
            <p className="mt-1 text-sm text-helper">Monthly evaluations (criteria A–I on a 0–4 scale) recorded by your mentor and HOD.</p>
          </div>
          {monthlyLoading ? (
            <Card className="border-card-edge bg-card"><CardContent className="p-8 text-center text-helper" role="status">Loading monthly evaluations…</CardContent></Card>
          ) : monthlyError ? (
            <Card className="border-status-border bg-white"><CardContent className="flex flex-wrap items-center justify-between gap-3 p-5" role="alert"><p className="text-sm text-status-foreground">{monthlyError}</p><Button size="sm" variant="outline" onClick={fetchMonthlyAssessments}>Try again</Button></CardContent></Card>
          ) : (
            <Card className="border-card-edge bg-card">
              <CardContent className="p-5 sm:p-6">
                <MonthlyAssessmentMatrix assessments={monthlyAssessments} />
              </CardContent>
            </Card>
          )}
        </section>
      )}

      {(!monthlyAssessmentEnabled || appraisals.length > 0) && (
        <section className="space-y-4" aria-labelledby="student-quarterly-appraisals-heading">
          <div>
            <p className="page-eyebrow">Faculty appraisal</p>
            <h3 id="student-quarterly-appraisals-heading" className="mt-1 text-xl font-bold text-ink">Postgraduate Students Quarterly Appraisal Forms</h3>
            <p className="mt-1 text-sm text-helper">Quarterly appraisals saved by your faculty and HOD appear here. You can print each form.</p>
          </div>
          {appraisalsLoading ? (
            <Card className="border-card-edge bg-card"><CardContent className="p-8 text-center text-helper" role="status">Loading quarterly appraisals…</CardContent></Card>
          ) : appraisalsError ? (
            <Card className="border-status-border bg-white"><CardContent className="flex flex-wrap items-center justify-between gap-3 p-5" role="alert"><p className="text-sm text-status-foreground">{appraisalsError}</p><Button size="sm" variant="outline" onClick={fetchAppraisals}>Try again</Button></CardContent></Card>
          ) : appraisals.length === 0 ? (
            <Card className="border-card-edge bg-card"><CardContent className="p-8 text-center text-sm text-helper">No quarterly appraisal forms have been saved for you yet.</CardContent></Card>
          ) : appraisals.map((appraisal) => <QuarterlyAppraisalRecord key={appraisal.id} appraisal={appraisal} />)}
        </section>
      )}
    </div>
  );
}
