import * as React from "react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import {
  CheckCircle2,
  XCircle,
  CalendarDays,
  Clock,
} from "lucide-react";
import { formatLogbookDate, todayForInput } from "@/lib/logbook-config";
import { apiGet, apiPost } from "@/lib/apiClient";
import { DEMO_DEPARTMENT_CHANGED_EVENT } from "@/lib/demoDepartments";
import { DEMO_SESSION_CHANGED_EVENT } from "@/lib/demoSession";
import { getCurrentUser, getToken, SESSION_CLEARED_EVENT, SESSION_USER_CHANGED_EVENT } from "@/lib/session";
import { MobileRecordCard, MobileRecordError } from "./MobileRecordCard";

function subscribeToSession(onChange: () => void) {
  const events = [SESSION_USER_CHANGED_EVENT, SESSION_CLEARED_EVENT, DEMO_SESSION_CHANGED_EVENT, DEMO_DEPARTMENT_CHANGED_EVENT];
  events.forEach((event) => window.addEventListener(event, onChange));
  return () => {
    events.forEach((event) => window.removeEventListener(event, onChange));
  };
}

function getAttendanceSession() {
  const user = getCurrentUser();
  return JSON.stringify([getToken(), user?.id, user?.role, user?.departmentId, user?.collegeId]);
}

function useAttendanceRoster<T>(
  allStudents: any[],
  loadRows: ((signal: AbortSignal, fallbackStudents: any[]) => Promise<T[]>) | null,
) {
  const session = React.useSyncExternalStore(subscribeToSession, getAttendanceSession, () => null);
  const [roster, setRoster] = React.useState({ allStudents, session });
  if (allStudents !== roster.allStudents) setRoster({ allStudents, session });
  // The parent roster may still belong to the previous account during a session change.
  const fallbackStudents = roster.session === session ? roster.allStudents : undefined;

  const [version, setVersion] = React.useState(0);
  const request = React.useMemo(
    () => ({ loadRows, session, version, fallbackStudents }),
    [loadRows, session, version, fallbackStudents],
  );
  const [result, setResult] = React.useState<{
    request: typeof request;
    rows: T[] | null;
  } | null>(null);

  React.useEffect(() => {
    if (!request.loadRows) return;
    const controller = new AbortController();
    const { signal } = controller;
    request.loadRows(signal, request.fallbackStudents ?? []).then(
      (rows) => {
        if (!signal.aborted && getAttendanceSession() === request.session) setResult({ request, rows });
      },
      () => {
        if (!signal.aborted && getAttendanceSession() === request.session) setResult({ request, rows: null });
      },
    );
    return () => controller.abort();
  }, [request]);

  const current = result?.request === request ? result : null;
  const updateRows = (update: (rows: T[]) => T[]) => {
    setResult((previous) => {
      if (previous?.request !== request || !previous.rows) return previous;
      return { request, rows: update(previous.rows) };
    });
  };

  return {
    studentRows: current?.rows ?? [],
    loading: loadRows !== null && current === null,
    loadFailed: current?.rows === null,
    canSave: Boolean(current?.rows?.length),
    isCurrentSession: () => getAttendanceSession() === session,
    setStudentRows: updateRows,
    refresh: () => setVersion((previous) => previous + 1),
  };
}

type DailyAttendanceStatus = "present" | "absent" | "half_day" | "leave";

type DailyAttendanceRow = {
  studentId: number;
  name: string;
  rollNumber: string;
  status: DailyAttendanceStatus;
  clockIn: string;
  clockOut: string;
};

function renderAttendanceBadge(status: string) {
  if (status === "present") {
    return (
      <Badge className="border-status-border bg-status text-[10px] font-semibold text-status-foreground">
        <CheckCircle2 className="mr-1 h-3 w-3" /> Present
      </Badge>
    );
  }
  if (status === "absent") {
    return (
      <Badge className="border-status-border bg-status text-[10px] font-semibold text-status-foreground">
        <XCircle className="mr-1 h-3 w-3" /> Absent
      </Badge>
    );
  }
  if (status === "half_day") {
    return (
      <Badge className="border-status-border bg-status text-[10px] font-semibold text-status-foreground">
        <Clock className="mr-1 h-3 w-3" /> Half Day
      </Badge>
    );
  }
  if (status === "leave") {
    return (
      <Badge className="border-line-soft bg-sage text-[10px] font-semibold text-ink">
        <CalendarDays className="mr-1 h-3 w-3" /> Leave
      </Badge>
    );
  }
  return null;
}

export function FacultyYearlyAttendanceSection({ allStudents }: { allStudents: any[] }) {
  const [saving, setSaving] = React.useState(false);

  const loadYearlyAttendance = React.useCallback(async (signal: AbortSignal, fallbackStudents: any[]) => {
    const resp = await apiGet<{ students: any[] }>("/api/professors/yearly-attendance", { signal });
    if (!Array.isArray(resp?.students)) throw new Error("Invalid yearly attendance roster");

    if (resp.students.length > 0) {
      return resp.students.map((s) => ({
        studentId: s.studentId,
        name: s.name,
        rollNumber: s.rollNumber || "—",
        year1: s.year1?.percentage != null ? String(s.year1.percentage) : "",
        year2: s.year2?.percentage != null ? String(s.year2.percentage) : "",
        year3: s.year3?.percentage != null ? String(s.year3.percentage) : "",
        y1Verifier: s.year1?.verifierName || null,
        y2Verifier: s.year2?.verifierName || null,
        y3Verifier: s.year3?.verifierName || null,
      }));
    }
    return fallbackStudents.map((s) => ({
      studentId: s.id,
      name: s.name,
      rollNumber: s.registrationNumber || "—",
      year1: "",
      year2: "",
      year3: "",
      y1Verifier: null,
      y2Verifier: null,
      y3Verifier: null,
    }));
  }, []);

  const { studentRows, loading, loadFailed, canSave, isCurrentSession, setStudentRows, refresh } =
    useAttendanceRoster(allStudents, loadYearlyAttendance);

  const updateYearPercentage = (studentId: number, year: "year1" | "year2" | "year3", val: string) => {
    setStudentRows((prev) =>
      prev.map((r) => (r.studentId === studentId ? { ...r, [year]: val } : r))
    );
  };

  const handleSaveAll = async () => {
    if (!canSave || saving || !isCurrentSession()) return;
    setSaving(true);
    try {
      const records: any[] = [];
      for (const row of studentRows) {
        if (row.year1 !== "") {
          records.push({ studentId: row.studentId, year: 1, percentage: parseFloat(row.year1) });
        }
        if (row.year2 !== "") {
          records.push({ studentId: row.studentId, year: 2, percentage: parseFloat(row.year2) });
        }
        if (row.year3 !== "") {
          records.push({ studentId: row.studentId, year: 3, percentage: parseFloat(row.year3) });
        }
      }

      await apiPost("/api/professors/yearly-attendance", { records });
      toast.success("Yearly attendance percentages saved successfully");
      if (isCurrentSession()) refresh();
    } catch (err: any) {
      toast.error(err?.message || "Failed to save yearly attendance");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="border-line-soft shadow-sm bg-white">
      <CardHeader className="border-b border-line-soft pb-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <CardTitle className="text-lg font-bold text-ink flex items-center gap-2">
              <CalendarDays className="h-5 w-5 text-forest" />
              Yearly Attendance Marking
            </CardTitle>
            <p className="text-xs text-helper mt-1">
              Log and update annual attendance percentages for all postgraduate trainees across training years.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={refresh} disabled={loading || saving} className="text-xs h-9">
              Refresh
            </Button>
            <Button
              size="sm"
              onClick={handleSaveAll}
              disabled={!canSave || saving}
              className="bg-forest hover:bg-deep text-white font-semibold text-xs h-9 px-4 gap-1.5"
            >
              <CheckCircle2 className="h-4 w-4" />
              {saving ? "Saving..." : "Save All Attendance"}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="py-12 flex justify-center items-center">
            <div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" />
          </div>
        ) : loadFailed ? (
          <MobileRecordError message="Could not load yearly attendance. Select Refresh to try again." />
        ) : studentRows.length === 0 ? (
          <div className="py-12 text-center text-sm text-helper">
            No students found in department.
          </div>
        ) : (
          <>
          <div className="space-y-3 p-3 md:hidden">
            {studentRows.map((r) => {
              const recordedCount = [r.year1, r.year2, r.year3].filter((y) => y !== "").length;
              return (
                <MobileRecordCard
                  key={r.studentId}
                  title={r.name}
                  subtitle={<span className="font-mono">{r.rollNumber}</span>}
                  badge={recordedCount > 0 ? (
                    <Badge className="border-status-border bg-status text-[11px] font-semibold text-status-foreground">
                      <CheckCircle2 className="mr-1 h-3 w-3" /> {recordedCount}/3 Years Saved
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-[11px] text-helper">
                      Not entered
                    </Badge>
                  )}
                >
                  <div className="space-y-2">
                    {([["year1", 1, "e.g. 85"], ["year2", 2, "e.g. 90"], ["year3", 3, "e.g. 92"]] as const).map(([key, year, example]) => (
                      <label key={key} className="flex items-center gap-2 text-xs font-semibold text-ink">
                        <span className="w-32 shrink-0">Year {year} Attendance (%)</span>
                        <Input
                          type="number"
                          min="0"
                          max="100"
                          step="0.1"
                          value={r[key]}
                          onChange={(e) => updateYearPercentage(r.studentId, key, e.target.value)}
                          placeholder={example}
                          className="min-h-[44px] text-xs"
                        />
                      </label>
                    ))}
                  </div>
                </MobileRecordCard>
              );
            })}
          </div>
          <div className="hidden overflow-x-auto md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs font-semibold">Trainee</TableHead>
                  <TableHead className="text-xs font-semibold">Roll Number</TableHead>
                  <TableHead className="text-xs font-semibold">Year 1 Attendance (%)</TableHead>
                  <TableHead className="text-xs font-semibold">Year 2 Attendance (%)</TableHead>
                  <TableHead className="text-xs font-semibold">Year 3 Attendance (%)</TableHead>
                  <TableHead className="text-xs font-semibold">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {studentRows.map((r) => {
                  const recordedCount = [r.year1, r.year2, r.year3].filter((y) => y !== "").length;
                  return (
                    <TableRow key={r.studentId} className="hover:bg-mist">
                      <TableCell className="text-xs font-bold text-ink py-3">
                        {r.name}
                      </TableCell>
                      <TableCell className="text-xs text-soft-ink py-3 font-mono">
                        {r.rollNumber}
                      </TableCell>
                      <TableCell className="py-2.5">
                        <div className="flex items-center gap-1.5 max-w-[130px]">
                          <Input
                            type="number"
                            min="0"
                            max="100"
                            step="0.1"
                            value={r.year1}
                            onChange={(e) => updateYearPercentage(r.studentId, "year1", e.target.value)}
                            placeholder="e.g. 85"
                            className="text-xs h-8"
                          />
                          <span className="text-xs font-semibold text-helper">%</span>
                        </div>
                      </TableCell>
                      <TableCell className="py-2.5">
                        <div className="flex items-center gap-1.5 max-w-[130px]">
                          <Input
                            type="number"
                            min="0"
                            max="100"
                            step="0.1"
                            value={r.year2}
                            onChange={(e) => updateYearPercentage(r.studentId, "year2", e.target.value)}
                            placeholder="e.g. 90"
                            className="text-xs h-8"
                          />
                          <span className="text-xs font-semibold text-helper">%</span>
                        </div>
                      </TableCell>
                      <TableCell className="py-2.5">
                        <div className="flex items-center gap-1.5 max-w-[130px]">
                          <Input
                            type="number"
                            min="0"
                            max="100"
                            step="0.1"
                            value={r.year3}
                            onChange={(e) => updateYearPercentage(r.studentId, "year3", e.target.value)}
                            placeholder="e.g. 92"
                            className="text-xs h-8"
                          />
                          <span className="text-xs font-semibold text-helper">%</span>
                        </div>
                      </TableCell>
                      <TableCell className="py-3">
                        {recordedCount > 0 ? (
                          <Badge className="border-status-border bg-status text-[11px] font-semibold text-status-foreground">
                            <CheckCircle2 className="mr-1 h-3 w-3" /> {recordedCount}/3 Years Saved
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-[11px] text-helper">
                            Not entered
                          </Badge>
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
  );
}

export function FacultyDailyAttendanceSection({ allStudents }: { allStudents: any[] }) {
  const [selectedDate, setSelectedDate] = React.useState(todayForInput);
  const [saving, setSaving] = React.useState(false);

  const loadAttendanceForDate = React.useCallback(async (
    signal: AbortSignal,
    fallbackStudents: any[],
  ): Promise<DailyAttendanceRow[]> => {
    const resp = await apiGet<{ date: string; students: any[] }>(
      `/api/professors/attendance?date=${selectedDate}`, { signal },
    );
    if (resp?.date !== selectedDate || !Array.isArray(resp.students)) {
      throw new Error("Invalid daily attendance roster");
    }

    if (resp.students.length > 0) {
      return resp.students.map((s) => ({
        studentId: s.studentId,
        name: s.name,
        rollNumber: s.rollNumber || s.registrationNumber || "—",
        status: s.status || "present",
        clockIn: s.clockIn || "",
        clockOut: s.clockOut || "",
      }));
    }
    return fallbackStudents.map((s) => ({
      studentId: s.id,
      name: s.name,
      rollNumber: s.registrationNumber || "—",
      status: "present",
      clockIn: "",
      clockOut: "",
    }));
  }, [selectedDate]);

  const { studentRows, loading, loadFailed, canSave, isCurrentSession, setStudentRows, refresh } =
    useAttendanceRoster(allStudents, selectedDate ? loadAttendanceForDate : null);

  const updateStatus = (studentId: number, status: DailyAttendanceStatus) => {
    setStudentRows((prev) =>
      prev.map((r) => (r.studentId === studentId ? { ...r, status } : r))
    );
  };

  const markAll = (status: "present" | "absent") => {
    setStudentRows((prev) => prev.map((r) => ({ ...r, status })));
    toast.info(`Marked all students as ${status}`);
  };

  const handleSave = async () => {
    if (!canSave || saving || !isCurrentSession()) return;
    setSaving(true);
    try {
      await apiPost("/api/professors/attendance", {
        date: selectedDate,
        records: studentRows.map((r) => ({
          studentId: r.studentId,
          status: r.status,
          clockIn: r.clockIn || undefined,
          clockOut: r.clockOut || undefined,
        })),
      });
      toast.success(`Attendance saved for ${formatLogbookDate(selectedDate)}`);
    } catch (err: any) {
      toast.error(err?.message || "Failed to save attendance");
    } finally {
      setSaving(false);
    }
  };

  const shiftDate = (deltaDays: number) => {
    const d = new Date(selectedDate);
    d.setDate(d.getDate() + deltaDays);
    setSelectedDate(d.toISOString().slice(0, 10));
  };

  const presentCount = studentRows.filter((r) => r.status === "present").length;
  const absentCount = studentRows.filter((r) => r.status === "absent").length;
  const halfDayCount = studentRows.filter((r) => r.status === "half_day").length;
  const leaveCount = studentRows.filter((r) => r.status === "leave").length;

  return (
    <Card className="border-line-soft shadow-sm bg-white">
      <CardHeader className="border-b border-line-soft pb-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <CardTitle className="text-lg font-bold text-ink flex items-center gap-2">
              <CalendarDays className="h-5 w-5 text-forest" />
              Daily Attendance Marking
            </CardTitle>
            <p className="text-xs text-helper mt-1">
              Mark and verify the daily attendance of postgraduate trainees in your department.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 md:flex-nowrap">
            <Button size="sm" variant="outline" onClick={() => shiftDate(-1)} disabled={!selectedDate} className="text-xs h-8">
              &larr; Prev Day
            </Button>
            <Input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="text-xs h-8 w-36 font-medium"
            />
            <Button size="sm" variant="outline" onClick={() => shiftDate(1)} disabled={!selectedDate} className="text-xs h-8">
              Next Day &rarr;
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setSelectedDate(todayForInput())} className="text-xs h-8">
              Today
            </Button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-line-soft">
          {selectedDate && !loading && !loadFailed && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="text-xs bg-mist">
                Total: {studentRows.length}
              </Badge>
              <Badge className="bg-status text-status-foreground border-status-border text-xs">
                Present: {presentCount}
              </Badge>
              <Badge className="bg-status text-status-foreground border-status-border text-xs">
                Absent: {absentCount}
              </Badge>
              <Badge className="bg-status text-status-foreground border-status-border text-xs">
                Half Day: {halfDayCount}
              </Badge>
              <Badge className="bg-sage text-ink border-line-soft text-xs">
                Leave: {leaveCount}
              </Badge>
            </div>
          )}
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => markAll("present")} disabled={!canSave || saving} className="text-xs h-8 border-status-border text-status-foreground hover:bg-status">
              Mark All Present
            </Button>
            <Button
              size="sm"
              onClick={handleSave}
              disabled={!canSave || saving}
              className="text-xs h-8 bg-forest hover:bg-deep text-white font-semibold"
            >
              {saving ? "Saving..." : "Save Attendance"}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="py-16 flex justify-center items-center">
            <div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" />
          </div>
        ) : loadFailed ? (
          <MobileRecordError
            message="Could not load daily attendance."
            action={<Button size="sm" variant="outline" onClick={refresh}>Retry</Button>}
          />
        ) : !selectedDate ? (
          <p className="p-8 text-center text-helper text-sm">Select a date to load attendance.</p>
        ) : studentRows.length === 0 ? (
          <div className="p-8 text-center text-helper text-sm">
            No students found in your department roster.
          </div>
        ) : (
          <>
          <div className="space-y-3 p-3 md:hidden">
            {studentRows.map((row) => (
              <MobileRecordCard
                key={row.studentId}
                title={row.name}
                subtitle={<span className="font-mono">{row.rollNumber}</span>}
              >
                <div className="grid grid-cols-2 gap-2">
                  {([
                    ["present", "Present", "bg-forest hover:bg-deep text-white"],
                    ["absent", "Absent", "bg-destructive hover:bg-deep text-white"],
                    ["half_day", "Half Day", "bg-forest hover:bg-deep text-white"],
                    ["leave", "Leave", "bg-deep hover:bg-deep text-white"],
                  ] as const).map(([status, text, selectedClass]) => (
                    <Button
                      key={status}
                      type="button"
                      variant={row.status === status ? "default" : "outline"}
                      aria-pressed={row.status === status}
                      onClick={() => updateStatus(row.studentId, status)}
                      className={`min-h-[44px] text-xs font-semibold ${
                        row.status === status ? selectedClass : "border-line-soft text-soft-ink"
                      }`}
                    >
                      {text}
                    </Button>
                  ))}
                </div>
              </MobileRecordCard>
            ))}
          </div>
          <div className="hidden md:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs font-semibold">Student</TableHead>
                <TableHead className="text-xs font-semibold">Roll / Reg No</TableHead>
                <TableHead className="text-xs font-semibold">Status Selection</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {studentRows.map((row) => (
                <TableRow key={row.studentId}>
                  <TableCell className="py-3 font-medium text-ink text-xs">
                    {row.name}
                  </TableCell>
                  <TableCell className="py-3 text-xs text-soft-ink font-mono">
                    {row.rollNumber}
                  </TableCell>
                  <TableCell className="py-3">
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={row.status === "present" ? "default" : "outline"}
                        onClick={() => updateStatus(row.studentId, "present")}
                        className={`h-7 px-2.5 text-xs font-semibold ${
                          row.status === "present"
                            ? "bg-forest hover:bg-deep text-white"
                            : "border-line-soft text-soft-ink hover:bg-status hover:text-status-foreground"
                        }`}
                      >
                        Present
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={row.status === "absent" ? "default" : "outline"}
                        onClick={() => updateStatus(row.studentId, "absent")}
                        className={`h-7 px-2.5 text-xs font-semibold ${
                          row.status === "absent"
                            ? "bg-destructive hover:bg-deep text-white"
                            : "border-line-soft text-soft-ink hover:bg-status hover:text-status-foreground"
                        }`}
                      >
                        Absent
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={row.status === "half_day" ? "default" : "outline"}
                        onClick={() => updateStatus(row.studentId, "half_day")}
                        className={`h-7 px-2.5 text-xs font-semibold ${
                          row.status === "half_day"
                            ? "bg-forest hover:bg-deep text-white"
                            : "border-line-soft text-soft-ink hover:bg-status hover:text-status-foreground"
                        }`}
                      >
                        Half Day
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={row.status === "leave" ? "default" : "outline"}
                        onClick={() => updateStatus(row.studentId, "leave")}
                        className={`h-7 px-2.5 text-xs font-semibold ${
                          row.status === "leave"
                            ? "bg-deep hover:bg-deep text-white"
                            : "border-line-soft text-soft-ink hover:bg-sage"
                        }`}
                      >
                        Leave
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

export function StudentModalAttendanceTab({ mentee }: { mentee: any }) {
  const [records, setRecords] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let active = true;
    if (!mentee?.id) return;
    setLoading(true);
    apiGet<{ data: any[] } | any[]>(`/api/students/${mentee.id}/attendance`)
      .then((resp) => {
        if (!active) return;
        const list = Array.isArray(resp) ? resp : (resp?.data || []);
        setRecords(list);
      })
      .catch((err) => console.error("Error loading mentee attendance:", err))
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [mentee?.id]);

  if (loading) {
    return (
      <div className="py-8 flex justify-center items-center">
        <div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" />
      </div>
    );
  }

  if (records.length === 0) {
    return (
      <p className="text-sm text-helper py-6 text-center">
        No attendance records found for this student.
      </p>
    );
  }

  const presentCount = records.filter((r) => r.status === "present").length;
  const absentCount = records.filter((r) => r.status === "absent").length;
  const halfCount = records.filter((r) => r.status === "half_day").length;
  const leaveCount = records.filter((r) => r.status === "leave").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-line-soft">
        <Badge variant="outline" className="text-xs bg-mist">Total Logged: {records.length}</Badge>
        <Badge className="bg-status text-status-foreground border-status-border text-xs">Present: {presentCount}</Badge>
        <Badge className="bg-status text-status-foreground border-status-border text-xs">Absent: {absentCount}</Badge>
        <Badge className="bg-status text-status-foreground border-status-border text-xs">Half Day: {halfCount}</Badge>
        <Badge className="bg-sage text-ink border-line-soft text-xs">Leave: {leaveCount}</Badge>
      </div>

      <div className="space-y-3 md:hidden">
        {records.map((r: any) => (
          <MobileRecordCard
            key={r.id}
            title={formatLogbookDate(r.date)}
            badge={renderAttendanceBadge(r.status)}
            fields={[
              ["Timings", r.clockIn || r.clockOut ? `${r.clockIn || "—"} to ${r.clockOut || "—"}` : "Full Day"],
              ["Verified By", r.verifierName || "Faculty"],
            ]}
          />
        ))}
      </div>
      <div className="hidden md:block">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="text-xs font-semibold">Date</TableHead>
            <TableHead className="text-xs font-semibold">Status</TableHead>
            <TableHead className="text-xs font-semibold">Timings</TableHead>
            <TableHead className="text-xs font-semibold">Verified By</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {records.map((r: any) => (
            <TableRow key={r.id}>
              <TableCell className="py-2.5 text-xs font-medium text-ink">
                {formatLogbookDate(r.date)}
              </TableCell>
              <TableCell className="py-2.5">
                {renderAttendanceBadge(r.status)}
              </TableCell>
              <TableCell className="py-2.5 text-xs text-soft-ink">
                {r.clockIn || r.clockOut ? `${r.clockIn || "—"} to ${r.clockOut || "—"}` : "Full Day"}
              </TableCell>
              <TableCell className="py-2.5 text-xs text-soft-ink">
                {r.verifierName || "Faculty"}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      </div>
    </div>
  );
}
