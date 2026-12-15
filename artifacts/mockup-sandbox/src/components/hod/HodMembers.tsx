import * as React from "react";
import { Link, useLocation } from "wouter";
import { useIsMobile } from "@/hooks/use-mobile";
import { CheckCircle2, Copy, GraduationCap, MoreHorizontal, Search, UserPlus, Users, X, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ProgressRing } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ProfessorPortal } from "@/components/ProfessorPortal";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { useDemoAnimatedValue } from "@/components/DemoMotion";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CanopyExtension } from "@/components/layout/CanopyHeader";
import { SummaryCard } from "@/components/hod/HodDepartment";
import { RouteSegments } from "@/components/hod/HodReview";
import { JoiningDateEditor } from "@/components/hod/JoiningDateEditor";
import { useDepartment } from "@/lib/department-context";
import { formatLogbookDate } from "@/lib/logbook-config";
import { isDemoMode } from "@/lib/session";
import type { DepartmentRoster, HodMembersSegment, Registration } from "@/lib/hod-views";

const touch = "min-h-[44px] md:min-h-8";
const filterSelect =
  "h-11 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring md:h-9";

type AccountActions = {
  onDeactivate: (id: number, name: string) => void;
  onReactivate: (id: number, name: string) => void;
};

type RosterLoad = {
  roster: DepartmentRoster | null;
  rosterLoading: boolean;
  rosterError: string | null;
  onRetryRoster: () => void;
};

function isPositiveSafeId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function isValidRosterStudentAccount(
  row: unknown,
  students: readonly unknown[],
): boolean {
  if (!row || typeof row !== "object") return false;
  const candidate = row as Record<string, unknown>;
  if (!isPositiveSafeId(candidate.id) || !isPositiveSafeId(candidate.studentProfileId)) {
    return false;
  }
  if (candidate.userId !== undefined && candidate.userId !== null && candidate.userId !== candidate.id) {
    return false;
  }
  let matchingAccountIds = 0;
  let matchingProfileIds = 0;
  for (const item of students) {
    if (!item || typeof item !== "object") continue;
    const other = item as Record<string, unknown>;
    if (other.id === candidate.id) matchingAccountIds += 1;
    if (other.studentProfileId === candidate.studentProfileId) matchingProfileIds += 1;
  }
  return matchingAccountIds === 1 && matchingProfileIds === 1;
}

/** Match a mentee card (students.id) strictly by unique explicit studentProfileId -> roster user id. */
export function resolveRosterStudentForMentee(
  roster: DepartmentRoster | null | undefined,
  mentee: { id?: unknown; studentProfileId?: unknown; userId?: unknown } | null | undefined,
) {
  if (!roster || !Array.isArray(roster.students) || !mentee || !isPositiveSafeId(mentee.id)) {
    return null;
  }
  if (mentee.studentProfileId !== undefined && mentee.studentProfileId !== null && mentee.studentProfileId !== mentee.id) {
    return null;
  }
  const hits = roster.students.filter(
    (s: any) => s && typeof s === "object" && s.studentProfileId === mentee.id,
  );
  if (hits.length !== 1) return null;
  const match = hits[0];
  if (!isValidRosterStudentAccount(match, roster.students)) {
    return null;
  }
  if (mentee.userId !== undefined && mentee.userId !== null && match.id !== mentee.userId) {
    return null;
  }
  return match;
}

function collectValidatedStudentStatuses(roster: DepartmentRoster): Map<number, { userId: number; status: unknown }> {
  const statuses = new Map<number, { userId: number; status: unknown }>();
  if (!Array.isArray(roster.students)) return statuses;
  for (const student of roster.students) {
    if (!isValidRosterStudentAccount(student, roster.students)) continue;
    statuses.set(student.studentProfileId, { userId: student.id, status: student.status });
  }
  return statuses;
}

export function hasResidentAccountStatusTransition(
  prevRoster: DepartmentRoster | null | undefined,
  nextRoster: DepartmentRoster | null | undefined,
): boolean {
  if (!prevRoster || !nextRoster) return false;
  const prev = collectValidatedStudentStatuses(prevRoster);
  const next = collectValidatedStudentStatuses(nextRoster);
  for (const [profileId, nextEntry] of next) {
    const prevEntry = prev.get(profileId);
    if (!prevEntry) {
      if (nextEntry.status === "approved") return true;
      continue;
    }
    if (
      (prevEntry.status === "approved" || nextEntry.status === "approved") &&
      (prevEntry.userId !== nextEntry.userId || prevEntry.status !== nextEntry.status)
    ) {
      return true;
    }
  }
  for (const [profileId, prevEntry] of prev) {
    if (!next.has(profileId) && prevEntry.status === "approved") {
      return true;
    }
  }
  return false;
}

function Spinner() {
  return (
    <div role="status" aria-label="Loading" className="flex h-40 items-center justify-center">
      <div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" />
    </div>
  );
}

function AccountButton({ id, name, status, onDeactivate, onReactivate }: AccountActions & { id: number; name: string; status?: string }) {
  return (
    <Button size="sm" variant="outline" onClick={() => status === "rejected" ? onReactivate(id, name) : onDeactivate(id, name)} className={`${touch} text-status-foreground border-forest hover:bg-status`}>
      <XCircle className="h-4 w-4 mr-1" /> {status === "rejected" ? "Reactivate" : "Deactivate"}
    </Button>
  );
}

function initialsOf(name: string | undefined) {
  return String(name ?? "").split(/\s+/).filter((part) => part && !/^(dr|prof|mr|mrs|ms)\.?$/i.test(part)).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

/** Phone account menu: its own button, never nested in a card's main button. */
function AccountMenu({ id, name, status, onDeactivate, onReactivate }: AccountActions & { id: number; name: string; status?: string }) {
  const reactivate = status === "rejected";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="fp-hod-menu-btn" aria-label={`Account actions for ${name}`}>
          <MoreHorizontal aria-hidden="true" size={20} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem className="min-h-11" onSelect={() => reactivate ? onReactivate(id, name) : onDeactivate(id, name)}>
          {reactivate ? "Reactivate" : "Deactivate"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function facultyStatusLabel(status?: string) {
  if (status === "approved") return "Active";
  if (status === "rejected") return "Inactive";
  return status ? status.charAt(0).toUpperCase() + status.slice(1) : "";
}

function CompletionRing({ value }: { value: number }) {
  const animatedValue = useDemoAnimatedValue(value);
  const safeValue = Math.max(0, Math.min(Math.round(animatedValue), 100));
  return (
    <div className="relative grid h-14 w-14 shrink-0 place-items-center rounded-full">
      <ProgressRing value={safeValue} strokeWidth={14.2857} />
      <div className="grid h-10 w-10 place-items-center relative rounded-full bg-white text-[11px] font-bold text-ink">{safeValue}%</div>
    </div>
  );
}

function ResidentProgress({ s }: { s: any }) {
  const { config } = useDepartment();
  return (
    <div className="flex items-center gap-3">
      {s.completion !== null && s.completion !== undefined && (
        <CompletionRing value={s.completion} />
      )}
      <div className="text-[11px] leading-5 text-helper">
        {!config?.enabledFeatures?.hideCaseLogs && <p>{config?.requiredCases !== null && config?.requiredCases !== undefined ? `${s.verified?.cases ?? 0}/${s.targets?.cases ?? 0} cases` : `${s.verified?.cases ?? 0} cases verified`}</p>}
        {!config?.enabledFeatures?.hideProcedureLogs && <p>{"procedureCredit" in s ? (s.procedureCredit ? `${s.procedureCredit.creditedTowardTotal}/${s.procedureCredit.requiredTotal} procedure credits · ${s.procedureCredit.remainingTotal} remaining` : "Procedure targets not configured") : config?.requiredProcedures !== null && config?.requiredProcedures !== undefined ? `${s.verified?.procedures ?? 0}/${s.targets?.procedures ?? 0} procedures` : `${s.verified?.procedures ?? 0} procedures verified`}</p>}
        {config?.enabledFeatures?.clinicalWorks && <p>{s.targets?.clinicalWork ? `${s.verified?.clinicalWork ?? 0}/${s.targets.clinicalWork} clinical work` : `${s.verified?.clinicalWork ?? 0} clinical work verified`}</p>}
        <p>{config?.requiredAcademic !== null && config?.requiredAcademic !== undefined ? `${s.verified?.academics ?? 0}/${s.targets?.academics ?? 0} academics` : `${s.verified?.academics ?? 0} academics verified`}</p>
      </div>
    </div>
  );
}

/** Resident accounts: summary, filters, joining date, progress and access. */
function ResidentAccounts({ roster, rosterLoading, rosterError, onRetryRoster, pendingCount, studentsError, onDeactivate, onReactivate }:
  RosterLoad & AccountActions & { pendingCount: number | null; studentsError: string | null }) {
  const [searchQuery, setSearchQuery] = React.useState("");
  const [filterBatch, setFilterBatch] = React.useState("all");
  const [filterStatus, setFilterStatus] = React.useState("all");

  const batches = React.useMemo(() => Array.from(new Set(roster?.students.map(s => s.batch).filter(Boolean))).sort(), [roster?.students]);
  const filteredStudents = React.useMemo(() => {
    return (roster?.students || []).filter((s) => {
      const matchesSearch = s.fullName?.toLowerCase().includes(searchQuery.toLowerCase()) || s.registrationNumber?.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesBatch = filterBatch === "all" || s.batch === filterBatch;
      const matchesStatus = filterStatus === "all" || s.status === filterStatus;
      return matchesSearch && matchesBatch && matchesStatus;
    });
  }, [roster?.students, searchQuery, filterBatch, filterStatus]);

  // AGENTS.md sec 7: nothing below may render until the roster has actually loaded,
  // or a failed or pending load would look like an empty department.
  if (rosterError) {
    return (
      <MochiFetchError compact title="Unable to load department roster" message={rosterError}
        onRetry={onRetryRoster} retrying={rosterLoading} scope="hod-roster" />
    );
  }
  if (rosterLoading || !roster) return <Spinner />;

  const withProgress = roster.students.filter((s) => s.completion !== null && s.completion !== undefined);

  return (
    <>
      <div className="mobile-stats-grid grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard label="Approved students" value={roster.students.filter((student) => student.status === "approved").length} />
        {withProgress.length > 0 && (
          <SummaryCard label="Average progress" value={`${Math.round(withProgress.reduce((sum, s) => sum + (s.completion || 0), 0) / withProgress.length)}%`} />
        )}
        <SummaryCard label="Faculty" value={roster.professors.length} />
        <SummaryCard label="Awaiting approval" value={pendingCount} error={studentsError} />
      </div>
      <Card data-tour="hod-student-roster">
        <CardHeader className="border-b border-line-soft flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <CardTitle className="text-lg flex items-center gap-2">
            <GraduationCap className="h-5 w-5 text-forest" />
            PG Residents ({filteredStudents.length})
          </CardTitle>
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative">
              <Search className="absolute left-2 top-3.5 h-4 w-4 text-helper md:top-2.5" />
              <Input
                aria-label="Search residents by name or registration number"
                placeholder="Search name or reg no..."
                className="pl-8 h-11 w-full sm:w-64 md:h-9"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <select aria-label="Filter by batch" className={filterSelect} value={filterBatch} onChange={(e) => setFilterBatch(e.target.value)}>
              <option value="all">All Batches</option>
              {batches.map(b => <option key={b as string} value={b as string}>{b}</option>)}
            </select>
            <select aria-label="Filter by status" className={filterSelect} value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
              <option value="all">All Status</option>
              <option value="approved">Approved</option>
              <option value="pending">Pending</option>
            </select>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {!roster.students.length ? (
            <p className="p-6 text-center text-sm text-helper">No students in this department.</p>
          ) : (
            <>
              <div className="space-y-3 p-3 md:hidden">
                {filteredStudents.map((s, index) => {
                  const validAccount = isValidRosterStudentAccount(s, roster.students);
                  return (
                  <div
                    key={validAccount ? s.id : `resident-mobile-${index}`}
                    className={`fp-card fp-hod-person-card rounded-xl border border-line-soft bg-white p-3.5 shadow-sm space-y-2.5 ${isDemoMode() ? "demo-stagger-item" : ""}`}
                    style={isDemoMode() ? { "--demo-stagger-index": index } as React.CSSProperties : undefined}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-ink truncate">{s.fullName}</p>
                        <p className="text-xs font-mono text-helper">{s.registrationNumber}{s.batch ? ` · Batch ${s.batch}` : ""}</p>
                        <p className="text-xs text-helper truncate">{s.email}</p>
                      </div>
                      <Badge variant={s.status === "approved" ? "default" : "secondary"} className="shrink-0 capitalize text-xs">{s.status}</Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-helper">
                      <span>Joined</span>
                      {validAccount ? (
                        <JoiningDateEditor studentId={s.id} value={s.dateOfJoining} onSaved={onRetryRoster} />
                      ) : (
                        <span className="text-xs text-ink whitespace-nowrap">{formatLogbookDate(s.dateOfJoining)}</span>
                      )}
                    </div>
                    <ResidentProgress s={s} />
                    {validAccount && (
                      <div className="flex justify-end pt-1 border-t border-line-soft/60">
                        <AccountButton id={s.id} name={s.fullName} status={s.status} onDeactivate={onDeactivate} onReactivate={onReactivate} />
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>
              <div className="hidden md:block">
                <Table>
                  <TableHeader className="bg-mist">
                    <TableRow>
                      <TableHead>Reg. No.</TableHead>
                      <TableHead>Full Name</TableHead>
                      <TableHead>Email</TableHead>
                      <TableHead>Batch</TableHead>
                      <TableHead>Joining date</TableHead>
                      <TableHead>Progress</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredStudents.map((s, index) => {
                      const validAccount = isValidRosterStudentAccount(s, roster.students);
                      return (
                      <TableRow key={validAccount ? s.id : `resident-desktop-${index}`} className={isDemoMode() ? "demo-stagger-item" : undefined} style={isDemoMode() ? { "--demo-stagger-index": index } as React.CSSProperties : undefined}>
                        <TableCell className="font-mono text-xs font-semibold">{s.registrationNumber}</TableCell>
                        <TableCell className="font-semibold">{s.fullName}</TableCell>
                        <TableCell className="text-xs text-helper">{s.email}</TableCell>
                        <TableCell>{s.batch ?? "—"}</TableCell>
                        <TableCell>
                          {validAccount ? (
                            <JoiningDateEditor studentId={s.id} value={s.dateOfJoining} onSaved={onRetryRoster} />
                          ) : (
                            <span className="text-xs text-ink whitespace-nowrap">{formatLogbookDate(s.dateOfJoining)}</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <ResidentProgress s={s} />
                        </TableCell>
                        <TableCell>
                          <Badge variant={s.status === "approved" ? "default" : "secondary"} className="capitalize text-xs">{s.status}</Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {validAccount && (
                            <div className="flex justify-end gap-2">
                              <AccountButton id={s.id} name={s.fullName} status={s.status} onDeactivate={onDeactivate} onReactivate={onReactivate} />
                            </div>
                          )}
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
    </>
  );
}

function FacultyList({ roster, rosterLoading, rosterError, onRetryRoster, onDeactivate, onReactivate }: RosterLoad & AccountActions) {
  const statusBadge = (status?: string) => status && (
    <Badge variant={status === "approved" ? "default" : "secondary"} className="shrink-0 capitalize text-xs">
      {status === "rejected" ? "Deactivated" : status}
    </Badge>
  );
  return (
    <Card className="min-w-0 max-md:border-0 max-md:bg-transparent max-md:shadow-none">
      <CardHeader className="border-b border-line-soft max-md:hidden">
        <CardTitle className="text-lg flex items-center gap-2">
          <Users className="h-5 w-5 text-forest" />
          Faculty{roster && !rosterError && !rosterLoading ? ` (${roster.professors.length})` : ""}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {rosterError ? (
          <div className="p-4">
            <MochiFetchError compact title="Unable to load department faculty" message={rosterError}
              onRetry={onRetryRoster} retrying={rosterLoading} scope="hod-roster-faculty" />
          </div>
        ) : rosterLoading || !roster ? (
          <p role="status" className="p-5 text-sm text-helper">Loading faculty…</p>
        ) : roster.professors.length === 0 ? (
          <p className="p-5 text-sm text-helper">No faculty in this department.</p>
        ) : (
          <>
            <ul className="fp-hod-flist md:hidden" aria-label="Department faculty">
              {roster.professors.map((faculty) => (
                <li key={faculty.id} className="fp-hod-fcard">
                  <div className="fp-fr-card-head">
                    <span className="fp-fr-avatar" aria-hidden="true">{initialsOf(faculty.fullName)}</span>
                    <span className="fp-fr-id">
                      <span className="fp-fr-name">{faculty.fullName}</span>
                      <span className="fp-fr-reg">{faculty.email}</span>
                      {faculty.status && <span className="fp-hod-status" data-status={faculty.status}>{facultyStatusLabel(faculty.status)}</span>}
                    </span>
                    <AccountMenu id={faculty.id} name={faculty.fullName} status={faculty.status} onDeactivate={onDeactivate} onReactivate={onReactivate} />
                  </div>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table>
                <TableHeader className="bg-mist">
                  <TableRow>
                    <TableHead>Full Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {roster.professors.map((faculty) => (
                    <TableRow key={faculty.id}>
                      <TableCell className="font-semibold">{faculty.fullName}</TableCell>
                      <TableCell className="text-xs text-helper">{faculty.email}</TableCell>
                      <TableCell>{statusBadge(faculty.status)}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          <AccountButton id={faculty.id} name={faculty.fullName} status={faculty.status} onDeactivate={onDeactivate} onReactivate={onReactivate} />
                        </div>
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
  );
}

function PendingSignUps({ pendingStudents, studentsError, studentsLoading, onRetryStudents, onApprove, onReject }: {
  pendingStudents: Registration[] | null;
  studentsError: string | null;
  studentsLoading: boolean;
  onRetryStudents: () => void;
  onApprove: (id: number) => void;
  onReject: (id: number) => void;
}) {
  return (
    <Card data-tour="hod-student-approvals" className="max-md:border-0 max-md:bg-transparent max-md:shadow-none">
      <CardHeader className="border-b border-line-soft max-md:hidden">
        <CardTitle className="text-xl">Pending Student Approvals</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {studentsError ? (
          <div className="p-4">
            <MochiFetchError compact title="Unable to load pending sign-ups" message={studentsError}
              onRetry={onRetryStudents} retrying={studentsLoading} scope="hod-pending" />
          </div>
        ) : pendingStudents === null ? (
          <p role="status" className="p-6 text-center text-sm text-helper">Loading pending sign-ups…</p>
        ) : pendingStudents.length === 0 ? (
          <>
            <p className="hidden p-6 text-center text-sm text-helper md:block">No pending student registrations.</p>
            <section className="fp-fr-summary md:hidden" aria-label="Pending sign-ups">
              <div className="fp-fr-summary-main"><p className="fp-fr-summary-text">No pending sign-ups</p></div>
            </section>
          </>
        ) : (
          <>
            <div className="fp-hod-plist md:hidden">
              <section className="fp-fr-summary" aria-label="Pending sign-ups">
                <div className="fp-fr-summary-main">
                  <p className="fp-fr-summary-text">{pendingStudents.length} waiting for approval</p>
                  <p className="fp-fr-summary-sub">New residents who registered for your department</p>
                </div>
              </section>
              <ul className="fp-hod-flist">
                {pendingStudents.map((student) => {
                  const registered = new Date(student.createdAt);
                  const registeredLabel = student.createdAt && !Number.isNaN(registered.getTime())
                    ? registered.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : null;
                  return (
                    <li key={student.id} className="fp-hod-fcard">
                      <div className="fp-fr-card-head">
                        <span className="fp-fr-avatar" aria-hidden="true">{initialsOf(student.fullName)}</span>
                        <span className="fp-fr-id">
                          <span className="fp-fr-name">{student.fullName}</span>
                          <span className="fp-fr-reg">{student.email}</span>
                          <span className="fp-fr-reg">{student.registrationNumber}{student.batch ? ` · Batch ${student.batch}` : ""}</span>
                          {registeredLabel && <span className="fp-fr-reg">Registered {registeredLabel}</span>}
                        </span>
                      </div>
                      <div className="fp-hod-pending-actions">
                        <button type="button" className="fp-hod-reject" onClick={() => onReject(student.id)}>Reject</button>
                        <button type="button" data-tour="hod-approve-student" className="fp-hod-approve" onClick={() => onApprove(student.id)}>Approve</button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Registration No.</TableHead>
                    <TableHead>Student</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Department / Batch</TableHead>
                    <TableHead>Joining date</TableHead>
                    <TableHead>KUHS ID</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pendingStudents.map((student) => (
                    <TableRow key={student.id}>
                      <TableCell className="font-bold">{student.registrationNumber}</TableCell>
                      <TableCell className="font-semibold">{student.fullName}</TableCell>
                      <TableCell>{student.email}</TableCell>
                      <TableCell><span className="font-medium">{student.department || student.specialty}</span><p className="text-xs text-helper">Batch {student.batch}</p></TableCell>
                      <TableCell>{formatLogbookDate(student.dateOfJoining)}</TableCell>
                      <TableCell className="font-mono text-xs">{student.kuhsId}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button data-tour="hod-approve-student" size="sm" onClick={() => onApprove(student.id)}>
                            <CheckCircle2 className="h-4 w-4 mr-2" /> Approve
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => onReject(student.id)} className="text-status-foreground border-status-border hover:bg-status">
                            <XCircle className="h-4 w-4 mr-2" /> Reject
                          </Button>
                        </div>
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
  );
}

// The app layout remounts the page on every route change, so this request has to outlive the component.
let focusFacultyNameOnArrival = false;

/** Residents sign themselves up; this panel only hands the HOD the address to send them. */
function AddResidentPanel({ onClose }: { onClose: () => void }) {
  const address = window.location.origin;
  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(address);
      toast.success("Address copied");
    } catch {
      toast.error("Could not copy the address. Select it and copy it by hand.");
    }
  };
  return (
    <Card id="hod-add-resident" role="region" aria-label="Add resident" className="border-line-soft bg-white shadow-sm">
      <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-line-soft p-4">
        <CardTitle className="text-base">Add resident</CardTitle>
        <Button type="button" size="icon" variant="ghost" aria-label="Close add resident" onClick={onClose} className="h-11 w-11">
          <X className="h-5 w-5" aria-hidden="true" />
        </Button>
      </CardHeader>
      <CardContent className="space-y-3 p-4">
        <p className="text-sm text-soft-ink">
          Residents create their own account. Send them this address; they choose “Register &amp; Pay” on the sign-in screen. Their sign-up then appears under Pending sign-ups for your approval.
        </p>
        <p className="select-all break-all rounded-lg border border-line-soft bg-mist px-3 py-2 font-mono text-sm text-ink">{address}</p>
        <Button type="button" onClick={() => void copyAddress()} className="min-h-11 w-full sm:w-auto">
          <Copy className="mr-2 h-4 w-4" aria-hidden="true" /> Copy address
        </Button>
      </CardContent>
    </Card>
  );
}

export function HodMembers({
  segment,
  roster,
  rosterLoading,
  rosterError,
  onRetryRoster,
  pendingStudents,
  studentsError,
  studentsLoading,
  onRetryStudents,
  onApprove,
  onReject,
  onDeactivate,
  onReactivate,
  canCreateFacultyAccount,
  profForm,
  onProfFormChange,
  creatingProf,
  onCreateProfessor,
}: RosterLoad & AccountActions & {
  segment: HodMembersSegment;
  pendingStudents: Registration[] | null;
  studentsError: string | null;
  studentsLoading: boolean;
  onRetryStudents: () => void;
  onApprove: (id: number) => void;
  onReject: (id: number) => void;
  canCreateFacultyAccount: boolean;
  profForm: { fullName: string; email: string };
  onProfFormChange: (form: { fullName: string; email: string }) => void;
  creatingProf: boolean;
  onCreateProfessor: (e: React.FormEvent) => void;
}) {
  const [, setLocation] = useLocation();
  const isMobile = useIsMobile();
  const [residentsView, setResidentsView] = React.useState<"progress" | "accounts">("progress");
  const [addResidentOpen, setAddResidentOpen] = React.useState(false);
  const [addFacultyOpen, setAddFacultyOpen] = React.useState(false);
  const { department } = useDepartment();
  const facultyNameRef = React.useRef<HTMLInputElement>(null);
  // False for the outgoing page during a route transition, which must not take the focus request.
  const openedOnFaculty = React.useRef(segment === "faculty");
  const pendingCount = pendingStudents && !studentsError ? pendingStudents.length : null;
  // Until the first load settles, the portal may still swap this view for its spinner.
  const pageSettled = !studentsLoading && (pendingStudents !== null || Boolean(studentsError));

  React.useEffect(() => {
    if (!focusFacultyNameOnArrival || !openedOnFaculty.current || !pageSettled) return;
    focusFacultyNameOnArrival = false;
    facultyNameRef.current?.focus();
  }, [pageSettled]);

  React.useEffect(() => {
    if (addFacultyOpen) facultyNameRef.current?.focus();
  }, [addFacultyOpen]);

  const addFaculty = () => {
    setAddResidentOpen(false);
    if (segment === "faculty") {
      facultyNameRef.current?.focus();
      return;
    }
    focusFacultyNameOnArrival = true;
    setLocation("/professors");
  };

  const readyRoster = rosterLoading || rosterError ? null : roster;
  const [rosterQueueSync, setRosterQueueSync] = React.useState<{
    roster: DepartmentRoster | null;
    version: number;
  }>({ roster: null, version: 0 });
  if (readyRoster && readyRoster !== rosterQueueSync.roster) {
    const transitioned =
      isMobile &&
      rosterQueueSync.roster !== null &&
      hasResidentAccountStatusTransition(rosterQueueSync.roster, readyRoster);
    setRosterQueueSync({
      roster: readyRoster,
      version: rosterQueueSync.version + (transitioned ? 1 : 0),
    });
  }
  const facultyCount = readyRoster?.professors.length;
  // Shown only when every professor carries a status; a missing status must not read as "0 active".
  const activeFacultyCount = readyRoster && readyRoster.professors.length > 0
    && readyRoster.professors.every((f) => typeof f.status === "string")
    ? readyRoster.professors.filter((f) => f.status === "approved").length
    : undefined;
  const addResidentButton = (
    <button type="button" className="fp-fr-summary-btn" aria-expanded={addResidentOpen}
      aria-controls={addResidentOpen ? "hod-add-resident" : undefined}
      onClick={() => setAddResidentOpen((open) => !open)}>
      <UserPlus className="h-4 w-4" aria-hidden="true" /> Add resident
    </button>
  );
  // Cards come from the mentee list (students.id); the roster carries users.id for account actions.
  // Match strictly by unique explicit studentProfileId -> matched roster user id, never falling back to registration/name/email.
  const renderResidentAction = (mentee: any) => {
    const match = resolveRosterStudentForMentee(readyRoster, mentee);
    if (!match || match.status !== "approved") return null;
    return <AccountMenu id={match.id} name={match.fullName ?? mentee.name} status={match.status} onDeactivate={onDeactivate} onReactivate={onReactivate} />;
  };
  const deactivatedResidents = readyRoster?.students.filter((s: any) => s.status === "rejected") ?? [];
  const segmentItems = [
    { id: "residents", label: "Residents", href: "/mentees" },
    { id: "faculty", label: "Faculty", href: "/professors" },
    { id: "pending", label: "Pending", href: "/student-access" },
  ];

  return (
    <div className="fp-hod-members space-y-4">
      <CanopyExtension ownsTitle>
        <div className="fp-pp-heading">
          <img className="fp-pp-mochi" src={`${import.meta.env.BASE_URL}fresh/mochi-clipboard.png`} alt=""
            onError={(event) => {
              const image = event.currentTarget;
              if (image.getAttribute("src") === "/mochi/clipboard.png") image.hidden = true;
              else image.src = "/mochi/clipboard.png";
            }} />
          <div className="min-w-0 flex-1">
            <h1 className="fp-greeting">Members</h1>
            <p className="fp-subtle">{department.name}</p>
          </div>
        </div>
      </CanopyExtension>
      <div className="hidden flex-wrap items-center justify-between gap-3 md:flex">
        <h2 className="text-xl font-semibold text-ink">Members</h2>
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="min-h-11" aria-expanded={addResidentOpen} aria-controls="hod-add-resident" onClick={() => setAddResidentOpen((open) => !open)}>
            <UserPlus className="mr-2 h-4 w-4" aria-hidden="true" /> Add resident
          </Button>
          {canCreateFacultyAccount && (
            <Button type="button" variant="outline" className="min-h-11" onClick={addFaculty}>
              <UserPlus className="mr-2 h-4 w-4" aria-hidden="true" /> Add faculty
            </Button>
          )}
        </div>
      </div>

      {!isMobile && addResidentOpen && <AddResidentPanel onClose={() => setAddResidentOpen(false)} />}

      <div className="hidden md:block">
        <RouteSegments
          label="Member sections"
          active={segment}
          segments={[
            segmentItems[0],
            segmentItems[1],
            { ...segmentItems[2], label: pendingCount === null ? "Pending sign-ups" : `Pending sign-ups (${pendingCount})` },
          ]}
        />
      </div>
      <nav aria-label="Member sections" className="fp-hod-seg md:hidden">
        {segmentItems.map((item) => (
          <Link key={item.id} href={item.href} aria-current={item.id === segment ? "page" : undefined}>
            {item.label}
            {item.id === "pending" && pendingCount !== null && <span className="fp-hod-seg-count">{pendingCount}</span>}
          </Link>
        ))}
      </nav>

      {isMobile && segment === "residents" && addResidentOpen && <AddResidentPanel onClose={() => setAddResidentOpen(false)} />}

      {segment === "residents" && (
        <>
          {!isMobile && (
            <div role="group" aria-label="Resident view" className="inline-flex gap-1 rounded-xl border border-line-soft bg-white p-1">
              {([["progress", "Progress"], ["accounts", "Accounts"]] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={residentsView === id}
                  onClick={() => setResidentsView(id)}
                  className={`min-h-11 rounded-lg px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    residentsView === id ? "bg-mist text-forest" : "text-helper hover:bg-mist"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {isMobile && rosterError && (
            <MochiFetchError compact title="Unable to load account actions" message={rosterError}
              onRetry={onRetryRoster} retrying={rosterLoading} scope="hod-roster" />
          )}
          {isMobile || residentsView === "progress" ? (
            <ProfessorPortal key={rosterQueueSync.version} activeTab="mentees" embedded residentsProps={{
              hideHeading: true,
              summaryAction: addResidentButton,
              renderCardAction: renderResidentAction,
            }} />
          ) : (
            <div className="space-y-6">
              <ResidentAccounts
                roster={roster}
                rosterLoading={rosterLoading}
                rosterError={rosterError}
                onRetryRoster={onRetryRoster}
                pendingCount={pendingCount}
                studentsError={studentsError}
                onDeactivate={onDeactivate}
                onReactivate={onReactivate}
              />
            </div>
          )}
          {isMobile && deactivatedResidents.length > 0 && (
            <section aria-label="Deactivated residents" className="space-y-3">
              <h2 className="fp-hod-sub-heading">Deactivated</h2>
              <ul className="fp-hod-flist">
                {deactivatedResidents.map((s: any, index: number) => {
                  const validAccount = isValidRosterStudentAccount(s, readyRoster?.students ?? []);
                  return (
                  <li key={validAccount ? s.id : `deactivated-${index}`} className="fp-hod-fcard">
                    <div className="fp-fr-card-head">
                      <span className="fp-fr-avatar" aria-hidden="true">{initialsOf(s.fullName)}</span>
                      <span className="fp-fr-id">
                        <span className="fp-fr-name">{s.fullName}</span>
                        <span className="fp-fr-reg">{s.registrationNumber}</span>
                        <span className="fp-hod-status" data-status="rejected">Inactive</span>
                      </span>
                      {validAccount && (
                        <AccountMenu id={s.id} name={s.fullName ?? ""} status={s.status} onDeactivate={onDeactivate} onReactivate={onReactivate} />
                      )}
                    </div>
                  </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}

      {segment === "faculty" && (
        <div className="space-y-4">
          <section className="fp-fr-summary md:hidden" aria-label="Faculty summary">
            <div className="fp-fr-summary-main">
              <p className="fp-fr-summary-text">{facultyCount === undefined ? "Faculty" : `${facultyCount} faculty`}</p>
              {activeFacultyCount !== undefined && (
                <div className="fp-fr-summary-pills"><span className="fp-fr-sum-pill">{activeFacultyCount} active</span></div>
              )}
            </div>
            {canCreateFacultyAccount && (
              <div className="fp-fr-summary-action">
                <button type="button" className="fp-fr-summary-btn" aria-expanded={addFacultyOpen} aria-controls="hod-add-faculty"
                  onClick={() => setAddFacultyOpen((open) => !open)}>
                  <UserPlus className="h-4 w-4" aria-hidden="true" /> Add faculty
                </button>
              </div>
            )}
          </section>
          {canCreateFacultyAccount && (
            <Card id="hod-add-faculty" data-tour="hod-add-faculty" className={addFacultyOpen ? "min-w-0" : "hidden min-w-0 md:block"}>
              <CardHeader className="border-b border-line-soft">
                <CardTitle className="text-xl">Add Faculty</CardTitle>
              </CardHeader>
              <CardContent className="p-5">
                <form onSubmit={onCreateProfessor} className="max-w-xl space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="prof-name">Full Name</Label>
                    <Input id="prof-name" ref={facultyNameRef} className="h-11 md:h-9" value={profForm.fullName} onChange={(e) => onProfFormChange({ ...profForm, fullName: e.target.value })} required />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="prof-email">Email Address</Label>
                    <Input id="prof-email" type="email" className="h-11 md:h-9" value={profForm.email} onChange={(e) => onProfFormChange({ ...profForm, email: e.target.value })} required />
                  </div>
                  <p className="text-sm text-soft-ink">{isDemoMode()
                    ? "Demo faculty appear in this department’s sample roster. No email is sent."
                    : "A secure temporary password will be generated and sent to the faculty member’s email. They can change it after signing in."}</p>
                  <Button type="submit" disabled={creatingProf} className="min-h-11 w-full">
                    <UserPlus className="h-4 w-4 mr-2" /> {creatingProf ? "Creating..." : "Create Faculty Account"}
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}
          <FacultyList
            roster={roster}
            rosterLoading={rosterLoading}
            rosterError={rosterError}
            onRetryRoster={onRetryRoster}
            onDeactivate={onDeactivate}
            onReactivate={onReactivate}
          />
        </div>
      )}

      {segment === "pending" && (
        <PendingSignUps
          pendingStudents={pendingStudents}
          studentsError={studentsError}
          studentsLoading={studentsLoading}
          onRetryStudents={onRetryStudents}
          onApprove={onApprove}
          onReject={onReject}
        />
      )}
    </div>
  );
}
