import * as React from "react";
import { useLocation } from "wouter";
import { useIsMobile } from "@/hooks/use-mobile";
import { CheckCircle2, Copy, GraduationCap, Search, UserPlus, Users, X, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ProgressRing } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { HodFeatureIcon } from "@/components/DepartmentSettings";
import { ProfessorPortal } from "@/components/ProfessorPortal";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { useDemoAnimatedValue } from "@/components/DemoMotion";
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
                {filteredStudents.map((s, index) => (
                  <div
                    key={s.id}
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
                      <JoiningDateEditor studentId={s.id} value={s.dateOfJoining} onSaved={onRetryRoster} />
                    </div>
                    <ResidentProgress s={s} />
                    <div className="flex justify-end pt-1 border-t border-line-soft/60">
                      <AccountButton id={s.id} name={s.fullName} status={s.status} onDeactivate={onDeactivate} onReactivate={onReactivate} />
                    </div>
                  </div>
                ))}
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
                    {filteredStudents.map((s, index) => (
                      <TableRow key={s.id} className={isDemoMode() ? "demo-stagger-item" : undefined} style={isDemoMode() ? { "--demo-stagger-index": index } as React.CSSProperties : undefined}>
                        <TableCell className="font-mono text-xs font-semibold">{s.registrationNumber}</TableCell>
                        <TableCell className="font-semibold">{s.fullName}</TableCell>
                        <TableCell className="text-xs text-helper">{s.email}</TableCell>
                        <TableCell>{s.batch ?? "—"}</TableCell>
                        <TableCell>
                          <JoiningDateEditor studentId={s.id} value={s.dateOfJoining} onSaved={onRetryRoster} />
                        </TableCell>
                        <TableCell>
                          <ResidentProgress s={s} />
                        </TableCell>
                        <TableCell>
                          <Badge variant={s.status === "approved" ? "default" : "secondary"} className="capitalize text-xs">{s.status}</Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-2">
                            <AccountButton id={s.id} name={s.fullName} status={s.status} onDeactivate={onDeactivate} onReactivate={onReactivate} />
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
    <Card className="min-w-0">
      <CardHeader className="border-b border-line-soft">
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
            <ul className="space-y-3 p-3 md:hidden" aria-label="Department faculty">
              {roster.professors.map((faculty) => (
                <li key={faculty.id} className="fp-card fp-hod-person-card rounded-xl border border-line-soft bg-white p-3.5 shadow-sm space-y-2.5">
                  <div className="flex items-center gap-3">
                    <span className="fp-hod-avatar" aria-hidden="true"><GraduationCap className="h-5 w-5" /></span>
                    <div className="min-w-0 flex-1 break-words">
                      <p className="font-semibold text-ink">{faculty.fullName}</p>
                      <p className="text-xs text-helper">{faculty.email}</p>
                    </div>
                    {statusBadge(faculty.status)}
                  </div>
                  <div className="flex justify-end pt-1 border-t border-line-soft/60">
                    <AccountButton id={faculty.id} name={faculty.fullName} status={faculty.status} onDeactivate={onDeactivate} onReactivate={onReactivate} />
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
    <Card data-tour="hod-student-approvals">
      <CardHeader className="border-b border-line-soft">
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
          <p className="p-6 text-center text-sm text-helper">No pending student registrations.</p>
        ) : (
          <>
            <div className="space-y-3 p-3 md:hidden">
              {pendingStudents.map((student) => (
                <div key={student.id} className="rounded-xl border border-line-soft bg-white p-3.5 shadow-sm space-y-2.5">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">{student.fullName}</p>
                    <p className="text-xs font-bold text-forest">{student.registrationNumber}</p>
                    <p className="text-xs text-helper truncate">{student.email}</p>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs text-helper">
                    <div>
                      <span className="font-medium text-ink">{student.department || student.specialty}</span>
                      <p>Batch {student.batch}</p>
                    </div>
                    <div>
                      <p>Joined {formatLogbookDate(student.dateOfJoining)}</p>
                      {student.kuhsId && <p className="font-mono">{student.kuhsId}</p>}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-line-soft/60">
                    <Button data-tour="hod-approve-student" size="sm" className="min-h-[44px]" onClick={() => onApprove(student.id)}>
                      <CheckCircle2 className="h-4 w-4 mr-1.5" /> Approve
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => onReject(student.id)} className="min-h-[44px] text-status-foreground border-status-border hover:bg-status">
                      <XCircle className="h-4 w-4 mr-1.5" /> Reject
                    </Button>
                  </div>
                </div>
              ))}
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
  const residentCount = readyRoster?.students.length;
  const facultyCount = readyRoster?.professors.length;
  const completions = readyRoster?.students.flatMap(({ completion }) =>
    typeof completion === "number" && Number.isFinite(completion) ? [completion] : []);
  const residentAverage = completions?.length
    ? Math.round(completions.reduce((total, completion) => total + completion, 0) / completions.length)
    : undefined;

  return (
    <div className="fp-hod-members space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="fp-greeting md:hidden">Members</h2>
        <h2 className="hidden text-xl font-semibold text-ink md:block">Members</h2>
        <p className="fp-hod-subtitle w-full md:hidden">{department.name}</p>
        <div className="hidden flex-wrap gap-2 md:flex">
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

      <RouteSegments
        label="Member sections"
        active={segment}
        segments={[
          { id: "residents", label: "Residents", href: "/mentees" },
          { id: "faculty", label: "Faculty", href: "/professors" },
          { id: "pending", label: pendingCount === null ? "Pending sign-ups" : `Pending sign-ups (${pendingCount})`, href: "/student-access" },
        ]}
      />

      {segment !== "pending" && (
        <section className="fp-feature fp-hod-feature md:hidden" aria-label={segment === "residents" ? "Residents" : "Faculty"}>
          <div>
            <h3 className="fp-hod-feature-title">
              {segment === "residents"
                ? residentCount === undefined ? "Residents" : residentCount === 1 ? "1 resident" : residentCount + " residents"
                : facultyCount === undefined ? "Faculty" : facultyCount + " faculty"}
            </h3>
            {segment === "residents" ? (
              <button type="button" className="fp-btn fp-hod-primary mt-3 gap-2 px-4"
                aria-expanded={addResidentOpen} aria-controls={addResidentOpen ? "hod-add-resident" : undefined}
                onClick={() => setAddResidentOpen((open) => !open)}>
                <UserPlus className="h-4 w-4" aria-hidden="true" /> Add resident
              </button>
            ) : canCreateFacultyAccount && (
              <button type="button" className="fp-btn fp-hod-primary mt-3 gap-2 px-4"
                aria-expanded={addFacultyOpen} aria-controls="hod-add-faculty"
                onClick={() => setAddFacultyOpen((open) => !open)}>
                <UserPlus className="h-4 w-4" aria-hidden="true" /> Add faculty
              </button>
            )}
          </div>
          <HodFeatureIcon src={segment === "residents" ? `${import.meta.env.BASE_URL}fresh/icon-residents.png` : `${import.meta.env.BASE_URL}mochi/clipboard.png`}><Users /></HodFeatureIcon>
          {segment === "residents" && residentAverage !== undefined && (
            <div className="fp-hod-members-average">
              <span>Average progress</span>
              <div className="fp-progress" style={{ "--fp-progress": residentAverage + "%" } as React.CSSProperties} aria-hidden="true" />
              <strong>{residentAverage}%</strong>
            </div>
          )}
        </section>
      )}

      {isMobile && segment === "residents" && addResidentOpen && <AddResidentPanel onClose={() => setAddResidentOpen(false)} />}

      {segment === "residents" && (
        <>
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
          {residentsView === "progress" ? (
            <ProfessorPortal activeTab="mentees" embedded />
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
        </>
      )}

      {segment === "faculty" && (
        <div className="space-y-4">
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
