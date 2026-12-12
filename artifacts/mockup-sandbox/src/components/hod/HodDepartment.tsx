import * as React from "react";
import { ArrowLeft } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DepartmentSettings } from "@/components/DepartmentSettings";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { DemoCount, useDemoMotionEnabled } from "@/components/DemoMotion";
import { isDemoMode } from "@/lib/session";
import type { AnalyticsData } from "@/lib/hod-views";

export function SummaryCard({ label, value, error }: { label: string; value: string | number | null; error?: string | null }) {
  return (
    <Card className={`border-line-soft border-t-2 border-t-teal bg-white ${isDemoMode() ? "demo-lift-card" : ""}`}>
      <CardContent className="p-5">
        <p className="text-[10px] font-bold uppercase tracking-[.14em] text-helper">{label}</p>
        {error ? <p className="mt-2 text-sm font-medium text-terracotta">{error}</p>
          : value === null ? <p role="status" className="mt-2 text-sm text-helper">Loading…</p>
          : <p className="mt-2 text-3xl font-semibold text-ink">{typeof value === "number" && isDemoMode() ? <DemoCount value={value} /> : value}</p>}
      </CardContent>
    </Card>
  );
}

function DemoLogStatsChart({ logStats }: { logStats: AnalyticsData["logStats"] }) {
  const animateChart = useDemoMotionEnabled();
  const rows = [
    { name: "Verified", value: logStats.verified, color: "var(--chart-1)" },
    { name: "Pending", value: logStats.pending, color: "var(--chart-2)" },
    { name: "Returned", value: logStats.rejected, color: "var(--destructive)" },
  ];
  return (
    <Card data-tour="hod-log-activity" className="border-line-soft bg-white shadow-sm">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Department log activity</CardTitle>
        <p className="text-sm text-soft-ink">Sample records across the active department.</p>
      </CardHeader>
      <CardContent>
        <div className="h-52 w-full" role="img" aria-label="Sample department log activity by review status">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
              <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: "var(--gothos-muted)" }} />
              <Tooltip formatter={(value) => [value, "Entries"]} cursor={{ fill: "var(--gothos-mist)" }} />
              <Bar dataKey="value" radius={[7, 7, 0, 0]} isAnimationActive={animateChart} animationDuration={650}>
                {rows.map((row) => <Cell key={row.name} fill={row.color} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}

export function HodDepartment({ analyticsData, analyticsError, loading, onRetry, hideProcedureLogs }: {
  analyticsData: AnalyticsData | null;
  analyticsError: string | null;
  loading: boolean;
  onRetry: () => void;
  hideProcedureLogs: boolean;
}) {
  const isMobile = useIsMobile();
  const [showAnalytics, setShowAnalytics] = React.useState(false);
  const analyticsHeading = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => {
    if (isMobile && showAnalytics) analyticsHeading.current?.focus();
  }, [isMobile, showAnalytics]);

  const analytics = analyticsError ? (
    <MochiFetchError compact title="Department analytics unavailable" message={analyticsError}
      onRetry={onRetry} retrying={loading} scope="hod-analytics" />
  ) : !analyticsData ? (
    <p role="status" className="rounded-xl border border-line-soft bg-white p-6 text-center text-sm text-helper">Loading department analytics…</p>
  ) : (
    <>
      <div className="mobile-stats-grid grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <SummaryCard label="Residents" value={analyticsData.totalStudents} />
        {analyticsData.totalStudents > 0 && <SummaryCard label="Average progress" value={`${analyticsData.avgCompletion}%`} />}
        <SummaryCard label="Verified entries" value={analyticsData.logStats.verified} />
        <SummaryCard label="Pending entries" value={analyticsData.logStats.pending} />
        <SummaryCard label="Returned entries" value={analyticsData.logStats.rejected} />
      </div>
      {!hideProcedureLogs && (
        <Card className="border-line-soft bg-white shadow-sm">
          <CardHeader className="border-b border-line-soft p-4">
            <CardTitle className="text-base">Top procedures</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {analyticsData.topProcedures.length === 0 ? (
              <p className="p-4 text-sm text-helper">No procedures recorded yet.</p>
            ) : (
              <ul className="divide-y divide-line-soft">
                {analyticsData.topProcedures.map((procedure) => (
                  <li key={procedure.name} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                    <span className="min-w-0 break-words text-ink">{procedure.name}</span>
                    <span className="shrink-0 font-semibold text-ink">{procedure.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
      {isDemoMode() && <DemoLogStatsChart logStats={analyticsData.logStats} />}
    </>
  );
  const analyticsOpen = isMobile && showAnalytics;
  return (
    <div className="space-y-6">
      {analyticsOpen ? (
        <div className="fp-hod-department space-y-4">
          <button type="button" className="fp-btn fp-btn--ghost gap-2 px-4" aria-label="Back to Department sections" onClick={() => setShowAnalytics(false)}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Department
          </button>
          <h2 ref={analyticsHeading} tabIndex={-1} className="fp-greeting">Department analytics</h2>
          {analytics}
        </div>
      ) : (!isMobile || analyticsError) && analytics}
      <DepartmentSettings analyticsOpen={analyticsOpen} onShowAnalytics={() => setShowAnalytics(true)}
        residentCount={analyticsError ? undefined : analyticsData?.totalStudents} />
    </div>
  );
}
