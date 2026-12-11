import * as React from "react";
import { CheckCircle2, Clock, Users, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { isoToIstDateTimeInput, istDateTimeInputToIso } from "@/lib/maintenanceTime";
import { apiPost } from "@/lib/apiClient";
import { isDemoMode } from "@/lib/session";
import { useCurrentUser } from "@/hooks/use-current-user";

type WeeklyDigestResponse =
  | { status: "ready"; weekStart: string; generatedAt: string; summary: string }
  | { status: "pending"; weekStart: string };

type DigestCardState = {
  userId: number;
  departmentId: number;
  requestedWeek: string;
} & (WeeklyDigestResponse | { status: "loading" | "error" });

function digestWeek(now: Date) {
  const localDay = isoToIstDateTimeInput(now).slice(0, 10);
  const monday = new Date(localDay + "T00:00:00Z");
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const weekStart = monday.toISOString().slice(0, 10);
  monday.setUTCDate(monday.getUTCDate() + 7);
  const nextMonday = monday.toISOString().slice(0, 10);
  const nextWeek = istDateTimeInputToIso(nextMonday + "T00:00");
  return { weekStart, refreshAt: nextWeek ? Date.parse(nextWeek) : null };
}

function isValidWeeklyDigest(data: unknown): data is WeeklyDigestResponse {
  if (!data || typeof data !== "object" || !("status" in data) ||
      !("weekStart" in data) || typeof data.weekStart !== "string") return false;
  if (data.status === "ready") {
    return (
      "generatedAt" in data &&
      typeof data.generatedAt === "string" &&
      "summary" in data &&
      typeof data.summary === "string" &&
      !Number.isNaN(new Date(data.generatedAt).getTime())
    );
  }
  return data.status === "pending";
}

type ParsedWeeklyDigestSummary = {
  approvedResidents: number;
  verifiedLogs: number;
  pendingLogs: number;
  rejectedLogs: number;
  nextStep: string;
};

function parseWeeklyDigestSummary(summary: string): ParsedWeeklyDigestSummary | null {
  const match = /^Approved residents: (\d+)\. Logs: (\d+) verified, (\d+) pending, (\d+) rejected\.\s*(.+)$/.exec(summary.trim());
  if (!match) return null;

  const [approvedResidents, verifiedLogs, pendingLogs, rejectedLogs] = match.slice(1, 5).map(Number);
  if (![approvedResidents, verifiedLogs, pendingLogs, rejectedLogs].every(Number.isSafeInteger)) return null;

  return { approvedResidents, verifiedLogs, pendingLogs, rejectedLogs, nextStep: match[5] };
}

function WeeklyDigestSummary({ summary }: { summary: string }) {
  const parsed = parseWeeklyDigestSummary(summary);

  if (!parsed) {
    return (
      <div className="space-y-3">
        <p className="rounded-xl border border-line-soft bg-white px-4 py-3 text-sm leading-relaxed text-ink">
          {summary}
        </p>
      </div>
    );
  }

  const metrics = [
    { label: "Approved residents", value: parsed.approvedResidents, icon: Users, color: "text-forest", surface: "bg-forest/5", border: "border-forest/15" },
    { label: "Verified logs", value: parsed.verifiedLogs, icon: CheckCircle2, color: "text-emerald-700", surface: "bg-emerald-50", border: "border-emerald-100" },
    { label: "Pending logs", value: parsed.pendingLogs, icon: Clock, color: "text-amber-700", surface: "bg-amber-50", border: "border-amber-100" },
    { label: "Rejected logs", value: parsed.rejectedLogs, icon: XCircle, color: "text-rose-700", surface: "bg-rose-50", border: "border-rose-100" },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {metrics.map(({ label, value, icon: Icon, color, surface, border }) => (
          <div key={label} className={"rounded-xl border " + border + " " + surface + " p-3"}>
            <div className={"flex items-center gap-2 text-xs font-medium " + color}>
              <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </div>
            <p className={"mt-2 text-2xl font-semibold leading-none " + color}>{value}</p>
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-line-soft bg-white px-4 py-3">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-forest">Suggested focus</p>
        <p className="mt-1 text-sm leading-relaxed text-ink">{parsed.nextStep}</p>
      </div>
    </div>
  );
}

function formatDigestSnapshotDate(generatedAt: string): string {
  try {
    const date = new Date(generatedAt);
    if (Number.isNaN(date.getTime())) return generatedAt;
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  } catch {
    return generatedAt;
  }
}

/** Mochi's weekly department digest. Active only while mounted, which is the HOD Home view. */
export function WeeklyDigest() {
  const currentUser = useCurrentUser();
  const [digestState, setDigestState] = React.useState<DigestCardState | null>(null);
  const [digestRetry, setDigestRetry] = React.useState(0);
  const digestUserId = currentUser?.id;
  const digestDepartmentId = currentUser?.departmentId;
  const digestActive =
    !isDemoMode() &&
    currentUser?.role === "hod" &&
    typeof digestUserId === "number" &&
    typeof digestDepartmentId === "number" &&
    digestDepartmentId > 0;

  const retryWeeklyDigest = React.useCallback(() => {
    setDigestRetry((count) => count + 1);
  }, []);

  React.useEffect(() => {
    if (!digestActive) return;
    let timer: number;
    let requestedWeek: string | undefined;
    let currentRequest: AbortController | undefined;

    const refreshDigest = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== "visible") return;

      const { weekStart, refreshAt } = digestWeek(new Date());
      if (refreshAt !== null) {
        timer = window.setTimeout(refreshDigest, Math.max(0, refreshAt - Date.now()));
      }
      if (requestedWeek === weekStart) return;

      currentRequest?.abort();
      const request = new AbortController();
      currentRequest = request;
      requestedWeek = weekStart;
      const scope = { userId: digestUserId, departmentId: digestDepartmentId, requestedWeek: weekStart };
      setDigestState({ ...scope, status: "loading" });
      apiPost<unknown>("/api/arogya/department-report/weekly", {}, { signal: request.signal })
        .then((data) => {
          if (request.signal.aborted) return;
          if (isValidWeeklyDigest(data) && data.weekStart === weekStart) {
            setDigestState({ ...data, ...scope });
            return;
          }
          requestedWeek = undefined;
          setDigestState({ ...scope, status: "error" });
        })
        .catch(() => {
          if (!request.signal.aborted) setDigestState({ ...scope, status: "error" });
        });
    };
    refreshDigest();
    window.addEventListener("focus", refreshDigest);
    document.addEventListener("visibilitychange", refreshDigest);
    return () => {
      currentRequest?.abort();
      window.clearTimeout(timer);
      window.removeEventListener("focus", refreshDigest);
      document.removeEventListener("visibilitychange", refreshDigest);
    };
  }, [digestActive, digestUserId, digestDepartmentId, digestRetry]);

  if (!digestActive) return null;

  const currentDigestWeek = digestWeek(new Date()).weekStart;
  const activeDigest: DigestCardState =
    digestState?.userId === digestUserId && digestState.departmentId === digestDepartmentId &&
    digestState.requestedWeek === currentDigestWeek
      ? digestState
      : { userId: digestUserId, departmentId: digestDepartmentId, requestedWeek: currentDigestWeek, status: "loading" };

  return (
    <Card className="overflow-hidden border-line-soft bg-white shadow-sm">
      <div aria-hidden="true" className="h-1 bg-forest" />
      <CardHeader className="flex flex-col justify-between gap-3 pb-3 sm:flex-row sm:items-start">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-base font-semibold">Department weekly digest</CardTitle>
            <Badge variant="secondary">Mochi</Badge>
          </div>
          <p className="mt-1 text-sm text-helper">A weekly snapshot and suggested focus for your department.</p>
        </div>
        {activeDigest.status === "ready" && (
          <span className="shrink-0 rounded-full bg-forest/5 px-3 py-1 text-xs text-helper">
            Updated {formatDigestSnapshotDate(activeDigest.generatedAt)}
          </span>
        )}
      </CardHeader>
      <CardContent className="pt-0">
        {activeDigest.status === "loading" && (
          <div role="status" className="rounded-xl border border-line-soft bg-white px-4 py-3 text-sm text-helper">
            Preparing the weekly snapshot...
          </div>
        )}
        {activeDigest.status === "pending" && (
          <div className="flex flex-col gap-3 rounded-xl border border-line-soft bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-soft-ink">Mochi is preparing this week's snapshot.</p>
            <Button size="sm" variant="outline" className="min-h-[44px] md:min-h-8" onClick={retryWeeklyDigest}>Check again</Button>
          </div>
        )}
        {activeDigest.status === "error" && (
          <div role="alert" className="flex flex-col gap-3 rounded-xl border border-status-border bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm font-medium text-status-foreground">This week's Mochi digest is unavailable.</p>
            <Button size="sm" variant="outline" className="min-h-[44px] md:min-h-8" onClick={retryWeeklyDigest}>Try again</Button>
          </div>
        )}
        {activeDigest.status === "ready" && (
          <WeeklyDigestSummary summary={activeDigest.summary} />
        )}
      </CardContent>
    </Card>
  );
}
