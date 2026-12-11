import * as React from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { useDepartment } from "@/lib/department-context";
import { apiGet, apiPost, apiDelete } from "@/lib/apiClient";
import { getCurrentUser, isDemoMode } from "@/lib/session";
import { useCurrentUser } from "@/hooks/use-current-user";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { HodDepartment } from "@/components/hod/HodDepartment";
import { HodHome } from "@/components/hod/HodHome";
import { HodMembers } from "@/components/hod/HodMembers";
import { HodReview } from "@/components/hod/HodReview";
import {
  hodViewForPath,
  type AnalyticsData,
  type DepartmentRoster,
  type QueueMentee,
  type Registration,
  type ReviewQueueState,
} from "@/lib/hod-views";

export function HODPortal() {
  const currentUser = useCurrentUser();
  const [location, setLocation] = useLocation();
  const { department, config, canCreateDepartmentAccounts } = useDepartment();
  const canCreateFacultyAccount = canCreateDepartmentAccounts === true || isDemoMode();
  const view = hodViewForPath(location);
  const [analyticsData, setAnalyticsData] = React.useState<AnalyticsData | null>(null);
  // null until a load succeeds, so an unknown count never shows as 0.
  const [pendingStudents, setPendingStudents] = React.useState<Registration[] | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [analyticsError, setAnalyticsError] = React.useState<string | null>(null);
  const [studentsError, setStudentsError] = React.useState<string | null>(null);

  const [roster, setRoster] = React.useState<DepartmentRoster | null>(null);
  const [rosterLoading, setRosterLoading] = React.useState(false);
  const [rosterError, setRosterError] = React.useState<string | null>(null);
  const rosterRequest = React.useRef(0);

  // Professor Form State
  const [profForm, setProfForm] = React.useState({ fullName: "", email: "" });
  const [creatingProf, setCreatingProf] = React.useState(false);

  // Review queue for Home only. AGENTS.md sec 7: a failed load is an error, never an empty queue.
  const [queue, setQueue] = React.useState<ReviewQueueState>({ status: "loading" });
  const queueRequest = React.useRef(0);
  const fetchQueue = React.useCallback(async () => {
    const request = ++queueRequest.current;
    setQueue({ status: "loading" });
    try {
      const user = getCurrentUser();
      if (!user?.id) throw new Error("Not logged in");
      const data = await apiGet<{ pendingReviews?: unknown[]; assignedMentees?: QueueMentee[] }>(`/api/professors/${user.id}/review-queue`);
      if (!Array.isArray(data?.pendingReviews) || !Array.isArray(data.assignedMentees)) throw new Error("Could not load your review queue");
      if (request === queueRequest.current) setQueue({ status: "ready", pendingCount: data.pendingReviews.length, mentees: data.assignedMentees });
    } catch (err: any) {
      if (request === queueRequest.current) setQueue({ status: "error", message: err.message || "Could not load your review queue" });
    }
  }, []);

  const fetchData = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    setAnalyticsError(null);
    try {
      const user = getCurrentUser();
      if (!user) {
        setError("Not logged in");
        return;
      }

      try {
        const students = await apiGet<Registration[]>("/api/admin/students/pending");
        setPendingStudents(students);
        setStudentsError(null);
      } catch (err) {
        console.warn("Could not fetch pending students", err);
        setStudentsError("Could not load pending students");
      }

      try {
        const data = await apiGet<AnalyticsData>(`/api/departments/${user.departmentId}/analytics`);
        setAnalyticsData(data);
      } catch (err) {
        setAnalyticsError("Could not load analytics");
      }
    } catch (err: any) {
      setError(err.message || "Failed to load dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchRoster = React.useCallback(async () => {
    const request = ++rosterRequest.current;
    setRosterLoading(true);
    setRosterError(null);
    try {
      const data = await apiGet<DepartmentRoster>("/api/admin/roster");
      if (request === rosterRequest.current) setRoster(data);
    } catch (err: any) {
      // AGENTS.md sec 7: this file has regressed on the fallback-numbers rule twice
      // already (SEC-10, the analytics panel; SEC-15, this roster tab). A toast alone
      // fades - the summary cards and tables must not fall back to "?? 0" /
      // "no students" while rosterError is set, or a failed load looks identical to a
      // real, empty department.
      if (request === rosterRequest.current) setRosterError(err.message || "Could not load the department roster");
    } finally {
      if (request === rosterRequest.current) setRosterLoading(false);
    }
  }, []);

  React.useEffect(() => {
    fetchData();
  }, [fetchData]);

  // HOD sign-in lands on Home.
  React.useEffect(() => {
    if (location === "/") setLocation("/roster", { replace: true });
  }, [location, setLocation]);

  React.useEffect(() => {
    if (view.tab === "home") void fetchQueue();
  }, [view.tab, fetchQueue]);

  // Keep the roster load scoped to the views that display it.
  React.useEffect(() => {
    if (view.tab === "members" && view.segment !== "pending" && !roster) void fetchRoster();
  }, [view.tab, view.segment, roster, fetchRoster]);

  const approveStudent = async (id: number) => {
    try {
      const result = await apiPost<{ emailAccepted: boolean }>(`/api/admin/students/${id}/approve`, {});
      toast.success("Student approved successfully");
      if (!result.emailAccepted) toast.warning("Student approval is complete, but the confirmation email could not be accepted by the email provider.");
      setPendingStudents((current) => current?.filter((s) => s.id !== id) ?? null);
      setRoster(null);
    } catch (err: any) {
      toast.error(err.message || "Failed to approve student");
    }
  };

  const rejectStudent = async (id: number) => {
    if (!window.confirm("Reject this student registration?")) return;
    try {
      await apiPost(`/api/admin/students/${id}/reject`, {});
      toast.success("Student registration rejected");
      setPendingStudents((current) => current?.filter((s) => s.id !== id) ?? null);
      setRoster(null);
    } catch (err: any) {
      toast.error(err.message || "Failed to reject student");
    }
  };

  const removeUser = async (id: number, name: string) => {
    if (!window.confirm(`Deactivate ${name}? Access will be revoked; logbooks and assignments will be retained.`)) return;
    try {
      await apiDelete(`/api/admin/users/${id}`);
      toast.success("Account deactivated; records retained");
      await fetchRoster();
    } catch (err: any) {
      toast.error(err.message || "Failed to remove user");
    }
  };

  const reactivateUser = async (id: number, name: string) => {
    if (!window.confirm(`Restore department access for ${name}?`)) return;
    try {
      await apiPost(`/api/admin/users/${id}/reactivate`, {});
      toast.success("Account reactivated");
      await fetchRoster();
    } catch (err: any) { toast.error(err.message || "Could not reactivate account"); }
  };

  const handleCreateProfessor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreateFacultyAccount) return;
    setCreatingProf(true);
    try {
      const result = await apiPost<{ emailAccepted: boolean; emailFailure?: { failure: string; providerStatus?: number } }>("/api/admin/professors", profForm);
      toast.success(isDemoMode() ? "Demo faculty member added" : "Faculty account created successfully");
      if (!isDemoMode() && !result.emailAccepted) {
        const detail = result.emailFailure?.failure === "missing_configuration" ? "Email service configuration is missing"
          : result.emailFailure?.failure === "provider_rejected" ? `Email provider rejected it${result.emailFailure.providerStatus ? ` (HTTP ${result.emailFailure.providerStatus})` : ""}`
            : "Email provider could not be reached";
        toast.warning(`Faculty account created. ${detail}; check the server log and Resend Events.`);
      }
      setProfForm({ fullName: "", email: "" });
      await fetchRoster();
    } catch (err: any) {
      toast.error(err.message || "Failed to create faculty account");
    } finally {
      setCreatingProf(false);
    }
  };

  if (loading && !analyticsData) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8"></div>
      </div>
    );
  }

  // AGENTS.md sec 7: a failed load must show a visible error, never an ordinary-looking
  // portal with silently missing data. error covers "not logged in" and any unexpected
  // failure outside the individually-scoped fetches above; when set, the portal
  // itself does not render at all.
  if (error) {
    return (
      <MochiFetchError
        title="Unable to load department dashboard"
        message={error}
        onRetry={fetchData}
        retrying={loading}
        scope="hod-portal"
      />
    );
  }

  return (
    <div className="mobile-portal space-y-6 pb-12">
      {/* The Department view shows its own analytics error in place. */}
      {analyticsError && view.tab !== "department" && (
        <MochiFetchError
          compact
          title="Department analytics unavailable"
          message={analyticsError}
          onRetry={fetchData}
          retrying={loading}
          scope="hod-analytics"
        />
      )}

      {view.tab === "home" && (
        <HodHome
          departmentName={department.name}
          userName={currentUser?.name}
          analyticsData={analyticsData}
          pendingStudents={pendingStudents}
          studentsError={studentsError}
          studentsLoading={loading}
          onRetryStudents={fetchData}
          queue={queue}
          onRetryQueue={fetchQueue}
          hideTargets={Boolean(config?.enabledFeatures?.hideTrainingTargets)}
        />
      )}

      {view.tab === "review" && (
        <HodReview
          segment={view.segment}
          attendanceEnabled={Boolean(config?.enabledFeatures?.dailyAttendance || config?.enabledFeatures?.yearlyAttendance)}
          hideAttendanceWhenOff={Boolean(config?.enabledFeatures?.simplifiedStaffMenus)}
        />
      )}

      {view.tab === "members" && (
        <HodMembers
          segment={view.segment}
          roster={roster}
          rosterLoading={rosterLoading}
          rosterError={rosterError}
          onRetryRoster={fetchRoster}
          pendingStudents={pendingStudents}
          studentsError={studentsError}
          studentsLoading={loading}
          onRetryStudents={fetchData}
          onApprove={approveStudent}
          onReject={rejectStudent}
          onDeactivate={removeUser}
          onReactivate={reactivateUser}
          canCreateFacultyAccount={canCreateFacultyAccount}
          profForm={profForm}
          onProfFormChange={setProfForm}
          creatingProf={creatingProf}
          onCreateProfessor={handleCreateProfessor}
        />
      )}

      {view.tab === "department" && (
        <HodDepartment
          analyticsData={analyticsData}
          analyticsError={analyticsError}
          loading={loading}
          onRetry={fetchData}
          hideProcedureLogs={Boolean(config?.enabledFeatures?.hideProcedureLogs)}
        />
      )}
    </div>
  );
}
