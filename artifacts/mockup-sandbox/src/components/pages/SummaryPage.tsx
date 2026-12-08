import * as React from "react";
import { useLocation } from "wouter";
import {
  AlertTriangle,
  Award,
  CalendarDays,
  ClipboardCheck,
  FileText,
  GraduationCap,
  Loader2,
  Presentation,
  Printer,
  RefreshCcw,
  Stethoscope,
} from "lucide-react";
import { apiGet } from "@/lib/apiClient";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useDepartment } from "@/lib/department-context";
import { academicSectionName } from "@/lib/academic-logbook";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type LogStatusRow = {
  status?: string | null;
};

type PostingSummaryRow = LogStatusRow & {
  id: number;
  ward: string;
};

type AcademicSummaryRow = LogStatusRow & {
  id: number;
  activityType: string;
};

type ConferenceSummaryRow = LogStatusRow & {
  id: number;
  conferenceType?: string | null;
};

type AssessmentSummaryRow = {
  id: number;
  type?: string | null;
};

type MonthlyAssessmentSummaryRow = {
  id: string;
  month: number;
  year: number;
  assessmentDate: string;
  evaluatorName?: string | null;
};

type ThesisSummary = {
  thesisTitle?: string | null;
  protocolStatus?: string | null;
  midTermStatus?: string | null;
  finalSubmissionStatus?: string | null;
};

type CertificationSummaryRow = LogStatusRow & {
  id: number;
};

type SummaryData = {
  caseLogs: LogStatusRow[];
  procedureLogs: LogStatusRow[];
  clinicalWorkLogs: LogStatusRow[];
  academicLogs: AcademicSummaryRow[];
  conferenceLogs: ConferenceSummaryRow[];
  postings: PostingSummaryRow[];
  assessments: AssessmentSummaryRow[];
  monthlyAssessments: MonthlyAssessmentSummaryRow[];
  thesis: ThesisSummary | null;
  certifications: CertificationSummaryRow[];
};

type StatusCounts = {
  total: number;
  verified: number;
  pending: number;
};

function countByStatus(rows: LogStatusRow[]): StatusCounts {
  let verified = 0;
  let pending = 0;
  for (const row of rows) {
    if (row.status === "verified" || row.status === "approved" || row.status === "completed") {
      verified += 1;
    } else if (row.status === "pending" || row.status === "submitted") {
      pending += 1;
    }
  }
  return { total: rows.length, verified, pending };
}

function normalizeArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object" && Array.isArray((value as { data?: unknown }).data)) {
    return (value as { data: T[] }).data;
  }
  return [];
}

function conferenceTypeLabel(type?: string | null): string {
  if (type === "workshop") return "Workshop";
  if (type === "cme") return "CME";
  return "Conference";
}

export function SummaryPage() {
  const [, setLocation] = useLocation();
  const user = useCurrentUser();
  const { config, postings: catalogPostings, academics: catalogAcademics, academicLogbook } = useDepartment();
  const features = config?.enabledFeatures ?? {};
  const monthlyAssessmentEnabled = Boolean(features.monthlyAssessment);

  const [data, setData] = React.useState<SummaryData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const fetchSummary = React.useCallback(async () => {
    if (!user?.studentProfileId) {
      setError("No student profile ID found in session. Please sign in again.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const studentId = user.studentProfileId;
      const [logsRes, postingsRes, assessmentsRes, thesisRes, certRes, monthlyRes] = await Promise.all([
        apiGet<{
          caseLogs?: LogStatusRow[];
          procedureLogs?: LogStatusRow[];
          clinicalWorkLogs?: LogStatusRow[];
          academicLogs?: AcademicSummaryRow[];
          conferenceLogs?: ConferenceSummaryRow[];
        }>(`/api/students/${studentId}/logs`),
        apiGet<unknown>(`/api/students/${studentId}/postings`),
        apiGet<unknown>(`/api/students/${studentId}/assessments`),
        apiGet<{ data?: ThesisSummary | null }>(`/api/students/${studentId}/thesis`),
        apiGet<unknown>(`/api/students/${studentId}/certifications`),
        monthlyAssessmentEnabled ? apiGet<unknown>("/api/monthly-assessments/mine") : Promise.resolve([]),
      ]);

      setData({
        caseLogs: Array.isArray(logsRes?.caseLogs) ? logsRes.caseLogs : [],
        procedureLogs: Array.isArray(logsRes?.procedureLogs) ? logsRes.procedureLogs : [],
        clinicalWorkLogs: Array.isArray(logsRes?.clinicalWorkLogs) ? logsRes.clinicalWorkLogs : [],
        academicLogs: Array.isArray(logsRes?.academicLogs) ? logsRes.academicLogs : [],
        conferenceLogs: Array.isArray(logsRes?.conferenceLogs) ? logsRes.conferenceLogs : [],
        postings: normalizeArray<PostingSummaryRow>(postingsRes),
        assessments: normalizeArray<AssessmentSummaryRow>(assessmentsRes),
        monthlyAssessments: normalizeArray<MonthlyAssessmentSummaryRow>(monthlyRes),
        thesis: thesisRes?.data ?? null,
        certifications: normalizeArray<CertificationSummaryRow>(certRes),
      });
    } catch (err) {
      setData(null);
      setError(err instanceof Error ? err.message : "Could not load your logbook summary.");
    } finally {
      setLoading(false);
    }
  }, [user?.studentProfileId, monthlyAssessmentEnabled]);

  React.useEffect(() => {
    void fetchSummary();
  }, [fetchSummary]);

  if (loading) {
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center space-y-4">
        <Loader2 className="h-8 w-8 animate-spin text-forest" />
        <p className="text-sm text-helper">Loading your training summary...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="flex min-h-[45vh] flex-col items-center justify-center space-y-4 rounded-2xl border border-status-border bg-status p-8 text-center">
        <AlertTriangle className="h-10 w-10 text-status-foreground" />
        <div className="space-y-1">
          <p className="text-base font-semibold text-status-foreground">Unable to load logbook summary</p>
          <p className="text-sm text-soft-ink">{error}</p>
        </div>
        <Button onClick={() => void fetchSummary()} variant="outline" className="border-status-border text-status-foreground">
          <RefreshCcw className="mr-2 h-4 w-4" /> Try again
        </Button>
      </div>
    );
  }

  if (!data) return null;

  const overviewCards: Array<{
    key: string;
    label: string;
    counts: StatusCounts;
    icon: React.ComponentType<{ className?: string }>;
  }> = [];

  if (!features.hideCaseLogs) {
    overviewCards.push({ key: "cases", label: "Case Logs", counts: countByStatus(data.caseLogs), icon: FileText });
  }
  if (!features.hideProcedureLogs) {
    overviewCards.push({ key: "procedures", label: "Procedure Logs", counts: countByStatus(data.procedureLogs), icon: Stethoscope });
  }
  if (features.clinicalWorks) {
    overviewCards.push({ key: "clinical-works", label: "Clinical Work", counts: countByStatus(data.clinicalWorkLogs), icon: Stethoscope });
  }
  if (!features.hidePostings) {
    overviewCards.push({ key: "postings", label: "Postings", counts: countByStatus(data.postings), icon: CalendarDays });
  }
  overviewCards.push({
    key: "academics",
    label: academicLogbook?.title || "Academic Activities",
    counts: countByStatus(data.academicLogs),
    icon: GraduationCap,
  });
  if (features.attendedConferences) {
    overviewCards.push({
      key: "conferences",
      label: "Workshops / Conferences / CME",
      counts: countByStatus(data.conferenceLogs),
      icon: Presentation,
    });
  }

  // Group postings by catalog + logged wards.
  const postingGroups = new Map<string, PostingSummaryRow[]>();
  for (const item of catalogPostings) {
    postingGroups.set(item.name, []);
  }
  for (const row of data.postings) {
    const key = row.ward || "Unspecified";
    const list = postingGroups.get(key) ?? [];
    list.push(row);
    postingGroups.set(key, list);
  }

  // Group academic / forensic logbook entries by active sections, legacy sections with entries, and any other recorded types.
  const academicGroups = new Map<string, { label: string; rows: AcademicSummaryRow[]; legacy?: boolean }>();
  if (academicLogbook) {
    for (const sec of academicLogbook.sections) {
      academicGroups.set(sec.value, { label: sec.name || sec.value, rows: [] });
    }
  } else {
    for (const item of catalogAcademics) {
      academicGroups.set(item.value, { label: item.name, rows: [] });
    }
  }
  for (const row of data.academicLogs) {
    const existing = academicGroups.get(row.activityType);
    if (existing) {
      existing.rows.push(row);
    } else {
      const isLegacy = Boolean(academicLogbook?.legacySections?.some((sec) => sec.value === row.activityType));
      academicGroups.set(row.activityType, {
        label: academicSectionName(academicLogbook, row.activityType),
        rows: [row],
        legacy: isLegacy,
      });
    }
  }

  // Group workshops/conferences/CME by type.
  const conferenceBreakdown = new Map<string, ConferenceSummaryRow[]>([
    ["Workshop", []],
    ["Conference", []],
    ["CME", []],
  ]);
  for (const row of data.conferenceLogs) {
    const labelText = conferenceTypeLabel(row.conferenceType);
    const list = conferenceBreakdown.get(labelText) ?? [];
    list.push(row);
    conferenceBreakdown.set(labelText, list);
  }

  const certCounts = countByStatus(data.certifications);

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <p className="page-eyebrow">Consolidated Record</p>
          <h2 className="page-title mt-1">Logbook Summary</h2>
          <p className="mt-2 text-sm text-helper">
            Total, verified, and pending counts across your active logbook sections.
          </p>
        </div>
        <Button onClick={() => setLocation("/print")} className="self-start md:self-auto">
          <Printer className="mr-2 h-4 w-4" /> Print / Save as PDF
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {overviewCards.map((card) => {
          const Icon = card.icon;
          return (
            <Card key={card.key} className="border-card-edge bg-card">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-semibold text-ink">{card.label}</CardTitle>
                <Icon className="h-4 w-4 text-forest" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold text-forest">{card.counts.total}</div>
                <div className="mt-2 flex flex-wrap gap-2 text-xs">
                  <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-900">
                    {card.counts.verified} verified
                  </Badge>
                  <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-900">
                    {card.counts.pending} pending
                  </Badge>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {!features.hidePostings && (
        <Card className="border-card-edge bg-card">
          <CardHeader className="border-b border-line-soft">
            <CardTitle className="flex items-center gap-2 text-lg">
              <CalendarDays className="h-5 w-5 text-forest" /> Postings Summary
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader className="bg-mist">
                <TableRow>
                  <TableHead>Posting</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Verified</TableHead>
                  <TableHead className="text-right">Pending</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {postingGroups.size === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="py-6 text-center text-sm text-helper">
                      No postings configured or recorded yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  Array.from(postingGroups.entries()).map(([ward, rows]) => {
                    const counts = countByStatus(rows);
                    return (
                      <TableRow key={ward}>
                        <TableCell className="font-medium text-ink">{ward}</TableCell>
                        <TableCell className="text-right font-semibold">{counts.total}</TableCell>
                        <TableCell className="text-right text-emerald-800">{counts.verified}</TableCell>
                        <TableCell className="text-right text-amber-800">{counts.pending}</TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card className="border-card-edge bg-card">
        <CardHeader className="border-b border-line-soft">
          <CardTitle className="flex items-center gap-2 text-lg">
            <GraduationCap className="h-5 w-5 text-forest" /> {academicLogbook?.title || "Academic Activities"} Summary
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader className="bg-mist">
              <TableRow>
                <TableHead>Section</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Verified</TableHead>
                <TableHead className="text-right">Pending</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {academicGroups.size === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-sm text-helper">
                    No academic entries recorded yet.
                  </TableCell>
                </TableRow>
              ) : (
                Array.from(academicGroups.entries()).map(([key, group]) => {
                  const counts = countByStatus(group.rows);
                  return (
                    <TableRow key={key}>
                      <TableCell className="font-medium text-ink">
                        {group.label}
                        {group.legacy && (
                          <Badge variant="outline" className="ml-2 text-[10px] text-helper">
                            Archived section
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-semibold">{counts.total}</TableCell>
                      <TableCell className="text-right text-emerald-800">{counts.verified}</TableCell>
                      <TableCell className="text-right text-amber-800">{counts.pending}</TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {features.attendedConferences && (
        <Card className="border-card-edge bg-card">
          <CardHeader className="border-b border-line-soft">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Presentation className="h-5 w-5 text-forest" /> Workshops, Conferences &amp; CME
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader className="bg-mist">
                <TableRow>
                  <TableHead>Programme Type</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Verified</TableHead>
                  <TableHead className="text-right">Pending</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {Array.from(conferenceBreakdown.entries()).map(([labelText, rows]) => {
                  const counts = countByStatus(rows);
                  return (
                    <TableRow key={labelText}>
                      <TableCell className="font-medium text-ink">{labelText}</TableCell>
                      <TableCell className="text-right font-semibold">{counts.total}</TableCell>
                      <TableCell className="text-right text-emerald-800">{counts.verified}</TableCell>
                      <TableCell className="text-right text-amber-800">{counts.pending}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="border-card-edge bg-card">
          <CardHeader className="border-b border-line-soft">
            <CardTitle className="flex items-center gap-2 text-lg">
              <ClipboardCheck className="h-5 w-5 text-forest" />
              {monthlyAssessmentEnabled ? "Monthly & General Assessments" : "Assessments"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 pt-5 text-sm">
            {monthlyAssessmentEnabled && (
              <div className="flex items-center justify-between rounded-xl border border-line-soft bg-mist px-4 py-3">
                <span className="font-medium text-ink">Monthly evaluations recorded</span>
                <span className="text-lg font-bold text-forest">{data.monthlyAssessments.length}</span>
              </div>
            )}
            <div className="flex items-center justify-between rounded-xl border border-line-soft bg-mist px-4 py-3">
              <span className="font-medium text-ink">Exam / assessment entries</span>
              <span className="text-lg font-bold text-forest">{data.assessments.length}</span>
            </div>
          </CardContent>
        </Card>

        <Card className="border-card-edge bg-card">
          <CardHeader className="border-b border-line-soft">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Award className="h-5 w-5 text-forest" /> Thesis &amp; Certifications
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 pt-5 text-sm">
            <div className="rounded-xl border border-line-soft bg-mist px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-helper">Thesis</p>
              <p className="mt-1 font-medium text-ink">
                {data.thesis?.thesisTitle || "No thesis record saved yet"}
              </p>
              {data.thesis && (
                <p className="mt-1 text-xs text-helper">
                  Protocol: {data.thesis.protocolStatus || "—"} · Mid-term: {data.thesis.midTermStatus || "—"} · Final: {data.thesis.finalSubmissionStatus || "—"}
                </p>
              )}
            </div>
            <div className="flex items-center justify-between rounded-xl border border-line-soft bg-mist px-4 py-3">
              <span className="font-medium text-ink">Certifications</span>
              <div className="flex items-center gap-2">
                <span className="text-lg font-bold text-forest">{certCounts.total}</span>
                <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-900">
                  {certCounts.verified} verified
                </Badge>
                <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-900">
                  {certCounts.pending} pending
                </Badge>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
