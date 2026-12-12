import { ProgressRing } from "@/components/ui/progress";
import { ArogyaCharacter } from "@/components/arogya/ArogyaCharacter";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import * as React from "react";
import { Link } from "wouter";
import {
  ArrowRight,
  Award,
  CalendarDays,
  CheckCircle2,
  Clock,
  FilePenLine,
  FileText,
  GraduationCap,
  Stethoscope,
  Loader2,
  RotateCcw,
  Target,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { DemoCount, DemoProgress, useDemoAnimatedValue } from "@/components/DemoMotion";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { formatLogbookDate } from "@/lib/logbook-config";
import { apiGet, apiPost } from "@/lib/apiClient";
import { isDemoMode } from "@/lib/session";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useIsMobile } from "@/hooks/use-mobile";
import { useDepartment } from "@/lib/department-context";
import { openArogya } from "@/lib/arogya-context";
import { MOBILE_ADD_LOG_EVENT, MOBILE_EDIT_DRAFT_EVENT } from "@/lib/mobile-ui";
import { getCategoryAccent, statusBadgeClasses } from "@/lib/status-styles";
import { CanopyExtension } from "@/components/layout/CanopyHeader";
import { HomeHero } from "@/components/home/HomeHero";
import { MochiCoachCard } from "@/components/home/MochiCoachCard";
import { overallCompletion, visibleCompletionCategories } from "@/lib/overall-completion";
import { parseEntryDate } from "@/lib/log-periods";
import { gapsFromTargets } from "@/lib/logbook-minimums";
import { useOutbox } from "@/lib/offline/outbox";

const PsychiatryHomeSection = React.lazy(() => import("@/components/pages/PsychiatryWorkspace").then((module) => ({ default: module.PsychiatryHomeSection })));

type ProgressGap = { label: string; verified: number; target: number };
type ProgressGapsState = { userId: number; gaps: ProgressGap[] } | { userId: number; error: string };

export function Dashboard({ mobileView = "home" }: { mobileView?: "home" | "progress" } = {}) {
  const { config: departmentConfig, clinicalWorkCategories, clinicalWorkSubtypes, label } = useDepartment();
  const deptConfig = departmentConfig;
  const features = deptConfig?.enabledFeatures ?? {};
  const showPsychiatryHome = mobileView === "home" && features.psychiatryWorkspace === true;
  const showFreshPsychiatryHome = useIsMobile() && showPsychiatryHome;
  const user = useCurrentUser();
  const [logs, setLogs] = React.useState<any>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [progressGapsState, setProgressGapsState] = React.useState<ProgressGapsState | null>(null);
  const [progressRetry, setProgressRetry] = React.useState(0);
  const [isTargetsExpanded, setIsTargetsExpanded] = React.useState(false);
  const fetchDashboardData = React.useCallback(async () => {
    if (!user?.studentProfileId) {
      setError("No student profile ID found. Please log in as a student.");
      setIsLoading(false);
      return;
    }
    try {
      setIsLoading(true);
      setError(null);
      const logsData = await apiGet(`/api/students/${user.studentProfileId}/logs`);
      const completion = isDemoMode() ? {enrolled:false} : await apiGet("/api/completion/students/"+user.studentProfileId);
      if(typeof completion?.enrolled!=="boolean")throw new Error("Could not confirm procedure targets.");
      setLogs({...logsData,completion});
    } catch (err: any) {
      setError(err.message || "Failed to load dashboard data");
    } finally {
      setIsLoading(false);
    }
  }, [user?.studentProfileId]);

  React.useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  React.useEffect(() => {
    const userId = user?.id;
    setProgressGapsState(null);
    if (!userId) return;

    let active = true;
    void apiGet<{ gaps: ProgressGap[] }>("/api/arogya/progress-gaps").then(({ gaps }) => {
      if (!Array.isArray(gaps)) throw new Error("Invalid progress response");
      if (active) setProgressGapsState({ userId, gaps });
    }).catch(() => {
      if (active) setProgressGapsState({ userId, error: "Progress targets could not be loaded." });
    });
    return () => { active = false; };
  }, [user?.id, progressRetry, departmentConfig]);

  const psychiatryHero = showFreshPsychiatryHome ? (
    <HomeHero name={user?.name} hideCases hideProcedures showClinicalWork={false} showWeeklyCounts={false} />
  ) : undefined;

  function renderDashboard(content?: React.ReactNode, hero = psychiatryHero, renderMobileSummary?: (entries: SummaryEntry[]) => React.ReactNode) {
    return (
      <div className={`mobile-dashboard mobile-dashboard-${mobileView} section-spacing pb-12`}>
        {heading}
        {hero && <CanopyExtension>{hero}</CanopyExtension>}
        {showPsychiatryHome && (
          <React.Suspense fallback={<>
            {renderMobileSummary?.([])}
            <p role="status" className="text-sm text-helper">Loading your Psychiatry logbook…</p>
          </>}>
            <PsychiatryHomeSection mobile={showFreshPsychiatryHome} renderMobileSummary={renderMobileSummary} />
          </React.Suspense>
        )}
        {content}
      </div>
    );
  }

  const heading = (
      <div className={`mobile-dashboard-heading md:hidden print:hidden ${showFreshPsychiatryHome || (mobileView === "home" && logs && !showPsychiatryHome) ? "hidden" : ""}`}>
        <p className="mobile-dashboard-context text-sm font-medium text-helper">{mobileView === "progress" ? "Your logbook" : "Welcome back"}</p>
        <div className="mt-1 flex items-start justify-between gap-3">
          <h1 className="min-w-0 text-2xl font-semibold tracking-tight text-ink">{mobileView === "progress" ? "Your progress" : user?.name?.split(" ")[0] || "Resident"}</h1>
          <div className="flex shrink-0 items-center gap-2">
            <Button asChild variant="ghost" size="sm" className="text-forest"><Link href={mobileView === "progress" ? "/" : "/profile"}>{mobileView === "progress" ? "Home" : "My profile"}<ArrowRight className="h-4 w-4" /></Link></Button>
            {!isDemoMode() && (
              <Button
                type="button"
                variant="outline"
                size="icon"
                data-dashboard-mochi
                aria-label="Open Mochi assistant"
                aria-haspopup="dialog"
                className="size-11 shrink-0 rounded-full bg-white"
                onClick={() => openArogya()}
              >
                <ArogyaCharacter state="resting" initialState="resting" size={28} closeUp decorative />
              </Button>
            )}
          </div>
        </div>
        {mobileView === "home" && <Button className="mobile-dashboard-add mt-4 w-full justify-between rounded-xl" onClick={() => window.dispatchEvent(new Event(MOBILE_ADD_LOG_EVENT))}>Add to your logbook<ArrowRight className="h-4 w-4" /></Button>}
      </div>
  );

  if (isLoading) {
    if (showPsychiatryHome) return renderDashboard();
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center space-y-4">
        <Loader2 className="h-8 w-8 animate-spin text-forest" />
        <p className="text-sm text-helper">Loading your logbook data...</p>
      </div>
    );
  }

  if (error) {
    const dashboardError = (
      <MochiFetchError
        title={showPsychiatryHome ? "Unable to load dashboard data" : "Unable to load your logbook"}
        message={error}
        onRetry={fetchDashboardData}
        retrying={isLoading}
        scope="dashboard"
      />
    );
    return showPsychiatryHome ? renderDashboard(dashboardError) : dashboardError;
  }

  if (!logs) return showPsychiatryHome ? renderDashboard() : null;

  const categoryIcons = { cases: FileText, procedures: Stethoscope, "clinical-works": Stethoscope, academics: GraduationCap };
  const categories = visibleCompletionCategories(logs, deptConfig, clinicalWorkCategories).map((item) => ({ ...item, icon: categoryIcons[item.key as keyof typeof categoryIcons] }));
  const primaryLogHref = !features.hideCaseLogs ? "/cases" : features.clinicalWorks ? "/clinical-works" : "/academics";
  const clinicalNames = new Map([...clinicalWorkCategories, ...clinicalWorkSubtypes].map((item) => [item.value, item.name]));

  const configured = categories.filter((item) => item.hasTarget && item.required > 0);
  const completion = overallCompletion(categories, !!logs.completion?.enrolled, logs.completion?.configured);

  const hideUhid = isDemoMode();
  const mappedCaseLogs = (logs.caseLogs || []).map((l: any) => ({
    number: l.id, date: l.date, type: "Case", title: l.diagnosisProvisional || "Case Log", patientUhid: l.patientUhid, status: l.status, timestamp: new Date(l.createdAt).getTime(), createdAt: l.createdAt, supervisorName: l.supervisorName, href: "/cases"
  }));
  const mappedProcLogs = (logs.procedureLogs || []).map((l: any) => ({
    number: l.id, date: l.date, type: "Procedure", title: l.procedureName || "Procedure Log", patientUhid: l.patientUhid, status: l.status, timestamp: new Date(l.createdAt).getTime(), createdAt: l.createdAt, supervisorName: l.supervisorName, href: "/procedures"
  }));
  const mappedAcadLogs = (logs.academicLogs || []).map((l: any) => ({
    number: l.id, date: l.date, type: "Academic", title: l.topic || "Academic Log", patientUhid: undefined, status: l.status, timestamp: new Date(l.createdAt).getTime(), createdAt: l.createdAt, supervisorName: l.supervisorName, href: "/academics"
  }));

  const mappedClinicalLogs = (features.clinicalWorks ? logs.clinicalWorkLogs || [] : []).map((l: any) => ({
    number: l.id, date: l.date, type: "Clinical work",
    title: [clinicalNames.get(l.category) ?? l.category, l.subType ? clinicalNames.get(l.subType) ?? l.subType : null].filter(Boolean).join(" — "),
    patientUhid: l.caseNumber, status: l.status, timestamp: new Date(l.createdAt).getTime(), createdAt: l.createdAt, supervisorName: l.supervisorName, href: "/clinical-works"
  }));

  const recent = [...(features.hideCaseLogs ? [] : mappedCaseLogs), ...(features.hideProcedureLogs ? [] : mappedProcLogs), ...mappedClinicalLogs, ...mappedAcadLogs]
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 5);

  // Home summary: every type the Logbook lists, newest first, from the same loaded data.
  const mappedConferenceLogs = (logs.conferenceLogs || []).map((l: any) => ({
    number: l.id, date: l.date, type: "Conference", title: l.conferenceName || "Conference Log", patientUhid: undefined, status: l.status, timestamp: new Date(l.createdAt).getTime(), createdAt: l.createdAt, supervisorName: l.supervisorName, href: "/conferences"
  }));
  const summaryEntries: SummaryEntry[] = [...(features.hideCaseLogs ? [] : mappedCaseLogs), ...(features.hideProcedureLogs ? [] : mappedProcLogs), ...mappedClinicalLogs, ...mappedAcadLogs, ...mappedConferenceLogs]
    .sort((a, b) => b.timestamp - a.timestamp);

  const overallRemaining = categories.reduce((sum, item) => sum + Math.max(item.required - item.verified, 0), 0);
  const pendingCount = [...(features.hideCaseLogs ? [] : logs.caseLogs || []), ...(features.hideProcedureLogs ? [] : logs.procedureLogs || []),
    ...(features.clinicalWorks ? logs.clinicalWorkLogs || [] : []), ...(logs.academicLogs || [])]
    .filter((entry: any) => entry.status === "pending").length;
  const rejectedCount = [...(features.hideCaseLogs ? [] : logs.caseLogs || []), ...(features.hideProcedureLogs ? [] : logs.procedureLogs || []),
    ...(features.clinicalWorks ? logs.clinicalWorkLogs || [] : []), ...(logs.academicLogs || [])]
    .filter((entry: any) => entry.status === "rejected").length;
  const progressLabel = completion !== null ? (completion >= 75 ? "On track" : completion >= 40 ? "Needs attention" : "Getting started") : "Getting started";

  const hasAnyNumericTargets = configured.length > 0;
  const progressGaps = progressGapsState?.userId === user?.id ? progressGapsState : null;
  const legacyGaps = progressGaps && "gaps" in progressGaps ? progressGaps.gaps : [];
  let targetGaps: ProgressGap[] = [];
  let targetGapsError = false;
  if (logs.completion?.enrolled && logs.completion.configured && logs.completion.targets) {
    try { targetGaps = gapsFromTargets(logs.completion.targets); } catch { targetGapsError = true; }
  }
  const allGaps: ProgressGap[] = logs.completion?.enrolled ? [...legacyGaps.filter(g => !g.label.includes(":") && g.label !== "Procedures"), ...targetGaps] : legacyGaps;
  const displayedProgressGaps = targetGapsError ? { userId: user?.id ?? 0, error: "Progress targets could not be loaded." } : progressGaps;
  const hasSubCategories = allGaps.some((g) => g.label.includes(":"));
  const categoryGaps = hasSubCategories ? allGaps.filter((g) => !g.label.includes(":")) : [];
  const procedureGaps = hasSubCategories ? allGaps.filter((g) => g.label.includes(":")) : allGaps;

  const homeHero = mobileView === "home" && !showPsychiatryHome ? (
    <HomeHero
      name={user?.name}
      completion={completion}
      caseLogs={logs.caseLogs}
      procedureLogs={logs.procedureLogs}
      academicLogs={logs.academicLogs}
      clinicalWorkLogs={logs.clinicalWorkLogs}
      hideCases={!!features.hideCaseLogs}
      hideProcedures={!!features.hideProcedureLogs}
      showClinicalWork={!!features.clinicalWorks}
    />
  ) : psychiatryHero;

  const renderHomeSummary = (sectionEntries: SummaryEntry[] = []) => (
    <HomeSummary
      completion={showFreshPsychiatryHome ? null : completion}
      targets={configured}
      entries={summaryEntries}
      sectionEntries={sectionEntries}
      rejectedCount={rejectedCount}
      gaps={!displayedProgressGaps ? null : "error" in displayedProgressGaps ? displayedProgressGaps : { gaps: allGaps }}
      onRetryGaps={() => setProgressRetry((v) => v + 1)}
    />
  );

  return renderDashboard(
    <>
      {mobileView === "home" && !showFreshPsychiatryHome && renderHomeSummary()}
      {rejectedCount > 0 && (
        <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-terracotta-border bg-terracotta-soft p-4 text-ink shadow-sm animate-float-up ${mobileView === "home" ? "max-md:hidden" : ""}`}>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-terracotta text-white">
              <RotateCcw className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-terracotta">
                {rejectedCount} {rejectedCount === 1 ? "entry requires" : "entries require"} revision
              </p>
              <p className="text-xs text-soft-ink">
                Faculty requested changes on your submitted logs. Review the feedback and resubmit them.
              </p>
            </div>
          </div>
          <Button asChild size="sm" variant="outline" className="border-terracotta-border bg-white text-terracotta hover:bg-terracotta-soft shrink-0 font-semibold text-xs">
            <Link href={primaryLogHref}>Review &amp; resubmit <ArrowRight className="ml-1 h-3.5 w-3.5" /></Link>
          </Button>
        </div>
      )}
      {!configured.length && !showFreshPsychiatryHome && <p className="rounded-xl bg-mist p-4 text-sm text-forest">Your HOD has not configured completion targets yet.</p>}
      <Card data-mobile-section="identity" className="max-md:hidden overflow-hidden border-card-edge bg-card layer-2 animate-float-up">
        <div className="h-1.5 hero-rule" />
        <CardContent className="p-4 sm:p-6 md:p-8">
          <div className="grid items-stretch gap-7 xl:grid-cols-[.8fr_1.2fr]">
            <div data-tour="dashboard-welcome" className="flex flex-col justify-center rounded-[24px] border border-line-soft bg-sage p-6 text-ink md:p-9">
              <p className="text-[10px] font-bold uppercase tracking-[.2em] text-forest">{logs.profile?.department || "Department Unassigned"}</p>
              <h1 className="mt-3 text-3xl font-semibold leading-tight tracking-tight text-ink md:text-4xl">Welcome back, {user?.name?.split(" ")[0] || "Student"}</h1>
              <p className="mt-4 max-w-lg text-sm leading-6 text-soft-ink">Your clinical record, academic work, and verification status are summarised here.</p>
              <div className="mt-8 flex items-center gap-3 text-xs font-medium text-ink">
                <div className="h-px w-10 bg-forest/40" />
                <span>Batch {logs.profile?.joiningYear || "—"}</span>
              </div>
            </div>
            <Card className="min-w-0 border-line-soft bg-white layer-1">
              <CardContent className="p-0">
                <div className="flex items-center gap-4 border-b border-line-soft p-5 md:p-6">
                  <div className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-forest text-lg font-bold text-white shadow-[0_14px_30px_color-mix(in_srgb,var(--gothos-forest)_20%,transparent)]">
                    {(user?.name || "Student").split(" ").map((part: string) => part[0]).join("").slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[.16em] text-forest">Resident profile</p>
                    <p className="mt-1 truncate text-xl font-semibold text-ink">{user?.name || "Student"}</p>
                  </div>
                </div>
                <div className="grid gap-px bg-sage sm:grid-cols-2">
                  <ProfileField label="Registration number" value={logs.profile?.registrationNumber || "—"} />
                  <ProfileField label="Department" value={logs.profile?.department || "Unassigned"} />
                  <ProfileField label="Date of joining" value={formatLogbookDate(logs.profile?.dateOfJoining || "—")} />

                </div>
              </CardContent>
            </Card>
          </div>
        </CardContent>
      </Card>

      <Card data-tour="dashboard-progress" className="overflow-hidden border-card-edge bg-card layer-2 max-md:hidden">
        <CardContent className="p-4 sm:p-6 md:p-8">
          <div className="grid gap-8 lg:grid-cols-[1fr_.9fr] lg:items-center">
            <div className="mobile-progress-overview flex flex-col items-start gap-5 sm:flex-row sm:items-center sm:gap-6">
              {hasAnyNumericTargets && completion !== null && <ProgressDonut value={completion} />}
              <div>
                <p className="page-eyebrow">Dashboard insights</p>
                {hasAnyNumericTargets ? (
                  <h2 className="mt-1 text-xl font-semibold text-ink sm:text-2xl">You need <DemoCount value={overallRemaining} /> more entries to complete the core targets.</h2>
                ) : (
                  <h2 className="mt-1 text-xl font-semibold text-ink sm:text-2xl">Keep logging your work.</h2>
                )}
                <p className="mt-2 max-w-2xl text-sm leading-6 text-soft-ink">{pendingCount > 0 ? <><DemoCount value={pendingCount} /> {pendingCount === 1 ? "entry is" : "entries are"} waiting for faculty verification.</> : "All submitted entries have been reviewed."}</p>
                {hasAnyNumericTargets && (
                  <Badge
                    variant={completion !== null && completion >= 75 ? "verified" : completion !== null && completion >= 40 ? "pending" : "info"}
                    className="mt-4 rounded-full px-3 py-1"
                  >
                    {progressLabel}
                  </Badge>
                )}
              </div>
            </div>
            {hasAnyNumericTargets && (
              <div className="mobile-progress-breakdown space-y-4 rounded-[22px] border border-line-soft bg-white/80 p-5">
                {configured.map((item) => {
                  const percent = item.required > 0 ? Math.min(Math.round(item.verified / item.required * 100), 100) : 0;
                  const accent = getCategoryAccent(item.href.slice(1));
                  return (
                    <div key={item.label}>
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <span className="font-semibold text-ink">{item.label}</span>
                        <span className={`font-bold ${accent.text}`}><DemoCount value={percent} suffix="%" /></span>
                      </div>
                      <DemoProgress value={percent} className={`h-2 ${accent.barTrack}`} indicatorClassName={accent.barIndicator} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <div data-tour="dashboard-categories" className={`grid gap-4 sm:grid-cols-2 xl:grid-cols-3 ${mobileView === "home" ? "max-md:hidden" : ""}`}>
        {categories.map((item) => {
          const Icon = item.icon;
          const percent = item.required > 0 ? Math.min(Math.round(item.verified / item.required * 100), 100) : 0;
          const remaining = Math.max(item.required - item.verified, 0);
          const accent = getCategoryAccent(item.href.slice(1));
          return (
            <Link key={item.label} href={item.href}>
              <Card data-tour={`dashboard-${item.href.slice(1)}`} className={`mobile-category-card h-full cursor-pointer border-card-edge ${accent.cardTint} shadow-[0_18px_48px_color-mix(in_srgb,var(--gothos-forest)_5%,transparent)] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_24px_70px_color-mix(in_srgb,var(--gothos-forest)_8%,transparent)] ${isDemoMode() ? "demo-lift-card" : ""}`}>
                <CardContent className="p-5">
                  <div className="flex items-start justify-between gap-4">
                    <div className={`flex h-11 w-11 items-center justify-center rounded-2xl ${accent.iconBg} shadow-sm`}><Icon className="h-5 w-5" /></div>
                    {item.hasTarget ? (
                      <CircularProgress value={percent} strokeClassName={accent.ringStroke} />
                    ) : (
                      <div className={`grid h-14 w-14 place-items-center rounded-full ${accent.barTrack} shadow-inner`}>
                        <div className="grid h-10 w-10 place-items-center rounded-full bg-white text-xs font-bold text-ink"><DemoCount value={item.logged} /></div>
                      </div>
                    )}
                    <div className="sr-only">
                      <div className="text-4xl font-semibold leading-none text-ink">{item.logged}</div>
                    </div>
                  </div>
                  <p className="mt-4 text-sm font-semibold text-ink">{item.label}</p>
                  {item.hasTarget ? (
                    <>
                      <p className="mt-1 text-[11px] text-helper"><DemoCount value={item.label==="Procedure target credit"?item.verified:item.logged} /> of <DemoCount value={item.required} /> required</p>
                      <DemoProgress value={percent} className={`mt-4 h-2 ${accent.barTrack}`} indicatorClassName={accent.barIndicator} />
                      <div className="mt-3 flex items-center justify-between text-[11px] text-helper">
                        <span><DemoCount value={remaining} /> remaining</span>
                        <span className={`font-semibold ${accent.text}`}><DemoCount value={percent} suffix="%" /></span>
                      </div>
                    </>
                  ) : (
                    <p className="mt-1 text-[11px] text-helper"><DemoCount value={item.logged} /> logged</p>
                  )}
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>

      <Card data-tour="dashboard-recent" className={`border-card-edge bg-card ${mobileView === "home" ? "max-md:hidden" : ""}`}>
          <CardHeader className="flex flex-row items-center justify-between border-b border-card-edge">
            <div>
              <p className="page-eyebrow">Student activity</p>
              <CardTitle className="mt-1 text-xl">Recent entries</CardTitle>
            </div>
            <Button variant="ghost" size="sm" asChild><Link href={primaryLogHref}>View logs <ArrowRight className="h-4 w-4" /></Link></Button>
          </CardHeader>
          <CardContent className="p-0">
            {recent.length === 0 ? (
              <div className="flex flex-col items-center justify-center p-12 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-mist text-forest">
                  <FileText className="h-6 w-6" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-ink">No entries yet</h3>
                <p className="mt-2 max-w-sm text-sm leading-6 text-helper">Your logbook is empty. Add your first entry and the dashboard will begin to fill in immediately.</p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                  {!features.hideCaseLogs && <Button asChild><Link href="/cases">Log first case</Link></Button>}
                  {features.clinicalWorks && <Button asChild><Link href="/clinical-works">Log clinical work</Link></Button>}
                  {!features.hideProcedureLogs && <Button asChild variant="outline"><Link href="/procedures">Open procedure list</Link></Button>}
                </div>
              </div>
            ) : (
              <Table>
                <TableHeader><TableRow><TableHead>#</TableHead><TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Entry</TableHead>{!hideUhid && <TableHead>{label("caseLog.caseId")}</TableHead>}<TableHead>Status</TableHead><TableHead className="text-right">Action</TableHead></TableRow></TableHeader>
                <TableBody>
                  {recent.map((item, index) => (
                    <TableRow key={`${item.type}-${item.number}`} className={isDemoMode() ? "demo-stagger-item" : undefined} style={isDemoMode() ? { "--demo-stagger-index": index } as React.CSSProperties : undefined}>
                      <TableCell className="font-bold">{index + 1}</TableCell>
                      <TableCell>{formatLogbookDate(item.date)}</TableCell>
                      <TableCell><Badge variant="outline" className={getCategoryAccent(item.href.slice(1)).badge}>{item.type}</Badge></TableCell>
                      <TableCell className="max-w-xs font-semibold">{item.title}</TableCell>
                      {!hideUhid && <TableCell className="text-xs font-semibold text-forest">{item.patientUhid}</TableCell>}
                      <TableCell><Status value={item.status} /></TableCell>
                      <TableCell className="text-right">
                        {item.status === "rejected" ? (
                          <Button asChild size="sm" variant="outline" className="border-terracotta-border text-terracotta bg-terracotta-soft hover:bg-terracotta-soft/80 text-xs font-semibold h-7 px-2.5">
                            <Link href={item.href}>
                              <RotateCcw className="h-3 w-3 mr-1" /> Resubmit
                            </Link>
                          </Button>
                        ) : (
                          <Button asChild size="sm" variant="ghost" className="text-forest hover:text-forest hover:bg-mist text-xs h-7 px-2">
                            <Link href={item.href}>
                              View
                            </Link>
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

      <Card data-tour="dashboard-bottom" className={`border-card-edge bg-card ${mobileView === "home" ? "max-md:hidden" : ""}`}>
        <CardContent className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <CalendarDays className="h-5 w-5 text-forest" />
            <div><p className="text-sm font-bold">Next quarterly assessment</p><p className="text-xs text-helper italic">Assessment tracking coming soon</p></div>
          </div>
          <Button asChild variant="outline" size="sm" disabled className="opacity-50 cursor-not-allowed">
            <span><Award className="h-4 w-4 mr-2 inline" /> View assessments</span>
          </Button>
        </CardContent>
      </Card>

      {displayedProgressGaps && ("error" in displayedProgressGaps || displayedProgressGaps.gaps.length > 0) && (
        <Card className={`overflow-hidden border-slate-200/80 bg-white/95 shadow-sm layer-1 animate-float-up ${mobileView === "home" ? "max-md:hidden" : ""}`}>
          <CardHeader className="flex flex-col items-stretch gap-3 border-b border-slate-100/90 bg-slate-50/60 px-4 py-3.5 sm:px-6 md:flex-row md:items-center md:justify-between md:gap-4">
            <div className="flex min-w-0 flex-1 items-start gap-3 md:items-center">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-teal-100/60 bg-teal-50 text-teal-700 shadow-sm">
                <Target className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <CardTitle className="text-sm font-semibold text-slate-900">
                    Training targets to work on
                  </CardTitle>
                  {displayedProgressGaps && "gaps" in displayedProgressGaps && displayedProgressGaps.gaps.length > 0 && (
                    <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200/80">
                  {displayedProgressGaps.gaps.length} {displayedProgressGaps.gaps.length === 1 ? "deficit" : "deficits"}
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-slate-500">
                  Focus areas where verified entries are below departmental requirements
                </p>
              </div>
            </div>
            {"gaps" in displayedProgressGaps && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-11 w-full shrink-0 gap-1.5 border-teal-200 bg-white text-xs font-semibold text-teal-800 shadow-sm hover:bg-teal-50 hover:text-teal-900 md:h-8 md:w-auto"
                onClick={() => {
                  void apiPost("/api/arogya/usage", { eventType: "nudge_click" }).catch(() => {});
                  openArogya("What are my current training targets and progress deficits?");
                }}
              >
                <Target className="h-3.5 w-3.5 text-teal-600" />
                Ask Mochi about this
              </Button>
            )}
          </CardHeader>
          <CardContent className="p-4 sm:p-6">
            {"error" in displayedProgressGaps ? (
              <MochiFetchError
                compact
                title="Unable to load shortfall breakdown"
                message={displayedProgressGaps.error}
                onRetry={() => setProgressRetry((v) => v + 1)}
                secondaryAction={{
                  label: "Ask Mochi about this",
                  onClick: () => openArogya("What are my current training targets and progress deficits?"),
                }}
                scope="dashboard-gaps"
              />
            ) : (
              <div className="space-y-4">
                {/* Core Category Targets (e.g. Cases, Procedures, Academics) */}
                {categoryGaps.length > 0 && (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {categoryGaps.map((gap, index) => {
                      const pct = Math.min(100, Math.round((gap.verified / gap.target) * 100));
                      return (
                        <div key={`${gap.label}-${index}`} className="flex flex-col justify-between rounded-xl border border-slate-100 bg-slate-50/70 p-3.5 transition-colors hover:bg-slate-50">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-800 truncate">{gap.label}</span>
                            <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-medium bg-white text-slate-700 border border-slate-200">
                              {gap.verified} / {gap.target}
                            </Badge>
                          </div>
                          <div className="mt-2.5 flex items-center gap-2">
                            <Progress value={pct} className="h-1.5 flex-1 bg-slate-200" />
                            <span className="text-[10px] font-medium text-slate-500 w-7 text-right">{pct}%</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Specific Procedure Requirements */}
                {procedureGaps.length > 0 && (
                  <div className="space-y-2.5">
                    {categoryGaps.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
                          Specific Procedure Requirements ({procedureGaps.length})
                        </span>
                        {procedureGaps.length > 3 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 text-xs text-teal-700 hover:text-teal-800 p-0 hover:bg-transparent font-medium"
                            onClick={() => setIsTargetsExpanded(!isTargetsExpanded)}
                          >
                            {isTargetsExpanded ? (
                              <span className="flex items-center gap-1">Show fewer <ChevronUp className="h-3.5 w-3.5" /></span>
                            ) : (
                              <span className="flex items-center gap-1">View all {procedureGaps.length} requirements <ChevronDown className="h-3.5 w-3.5" /></span>
                            )}
                          </Button>
                        )}
                      </div>
                    )}

                    <div className={`space-y-2 ${isTargetsExpanded ? "max-h-64 overflow-y-auto pr-1" : ""}`}>
                      {(isTargetsExpanded ? procedureGaps : procedureGaps.slice(0, categoryGaps.length > 0 ? 3 : 5)).map((gap, index) => {
                        const pct = Math.min(100, Math.round((gap.verified / gap.target) * 100));
                        const parts = gap.label.split(":");
                        const group = parts.length > 1 ? parts[0].trim() : null;
                        const name = parts.length > 1 ? parts.slice(1).join(":").trim() : gap.label;

                        return (
                          <div key={`${gap.label}-${index}`} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-slate-100 bg-white p-2.5 px-3.5 text-xs hover:border-slate-200 hover:bg-slate-50/40 transition-colors">
                            <div className="min-w-0 flex-1">
                              {group && (
                                <span className="inline-block text-[10px] font-semibold text-teal-800 bg-teal-50 border border-teal-100/70 px-1.5 py-0.5 rounded-md mr-2">
                                  {group}
                                </span>
                              )}
                              <span className="font-medium text-slate-800 truncate" title={gap.label}>{name}</span>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              <div className="w-24 hidden sm:block">
                                <Progress value={pct} className="h-1.5 bg-slate-100" />
                              </div>
                              <span className="text-slate-600 font-mono text-[11px] min-w-16 text-right">
                                {gap.verified} of {gap.target}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {!isTargetsExpanded && procedureGaps.length > (categoryGaps.length > 0 ? 3 : 5) && (
                      <div className="text-center pt-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="min-h-11 max-w-full gap-1 whitespace-normal text-xs font-medium text-slate-500 hover:bg-slate-50 hover:text-teal-700 md:min-h-7"
                          onClick={() => setIsTargetsExpanded(true)}
                        >
                          + {procedureGaps.length - (categoryGaps.length > 0 ? 3 : 5)} more procedure requirements <ChevronDown className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </>,
    homeHero,
    showFreshPsychiatryHome ? renderHomeSummary : undefined,
  );
}

export type SummaryEntry = { number: number; date: string; type: string; title: string; status: string; timestamp: number; supervisorName?: string; href: string };
type SummaryTarget = { label: string; logged: number; verified: number; required: number; href: string };

const homeEntryIcons: Record<string, { asset?: string; fallback: typeof FileText }> = {
  Case: { asset: "icon-case", fallback: FileText },
  Procedure: { asset: "icon-procedure", fallback: Stethoscope },
  Academic: { asset: "icon-academic", fallback: GraduationCap },
  "Clinical work": { fallback: Stethoscope },
  Conference: { fallback: Award },
};

function HomeRowIcon({ asset, fallback: Icon }: { asset?: string; fallback: typeof FileText }) {
  return (
    <span className="fp-home-row-icon" aria-hidden="true">
      {asset && <img src={`${import.meta.env.BASE_URL}fresh/${asset}.png`} alt="" onError={({ currentTarget }) => { currentTarget.hidden = true; }} />}
      <Icon />
    </span>
  );
}

function HomeSummary({ completion, targets, entries, sectionEntries, rejectedCount, gaps, onRetryGaps }: {
  completion: number | null;
  targets: SummaryTarget[];
  entries: SummaryEntry[];
  sectionEntries: SummaryEntry[];
  rejectedCount: number;
  gaps: { gaps: ProgressGap[] } | { error: string } | null;
  onRetryGaps: () => void;
}) {
  const outbox = useOutbox();
  const shortCaseIds = new Set(sectionEntries.filter((entry) => entry.type === "Short case").map((entry) => entry.number));
  const queueEntries = entries.filter((entry) => entry.type !== "Case" || !shortCaseIds.has(entry.number));
  const returnedEntries = queueEntries.filter((entry) => entry.status === "rejected");
  const returned = returnedEntries.slice(0, 3);
  const drafts = outbox.enabled ? outbox.records : [];
  const fixesCount = returnedEntries.length + drafts.length;
  const sectionReturned = sectionEntries.filter((entry) => entry.status === "rejected");
  const sectionPending = sectionEntries.filter((entry) => entry.status === "pending");
  const pending = queueEntries.filter((entry) => entry.status === "pending");
  const latest = entries.slice(0, 5);
  const row = "flex min-h-11 items-center justify-between gap-3 rounded-xl border border-line-soft bg-white px-3 py-2 hover:bg-mist max-md:rounded-[20px] max-md:bg-white max-md:shadow-sm";
  const entryRow = (entry: SummaryEntry, href: string, className?: string) => (
    <li key={`${entry.type}-${entry.number}`} className={className}>
      <Link href={href} className={row}>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-ink">{entry.title}</span>
          <span className="block text-xs text-helper">{entry.type} · {formatLogbookDate(entry.date)}</span>
        </span>
        <Status value={entry.status} />
      </Link>
    </li>
  );

  return (
    <section aria-label="Summary" className="flex flex-col gap-4">
      <div className="max-md:order-0 md:hidden"><MochiCoachCard completion={completion} gaps={gaps} onRetry={onRetryGaps} /></div>
      {fixesCount + sectionReturned.length > 0 && <div className="fp-home-group md:hidden">
        <div className="fp-home-group-heading">
          <h2 className="fp-section-title">Fix these first</h2>
          <span className="fp-home-count">{fixesCount + sectionReturned.length}</span>
        </div>
        <ul className="fp-card fp-home-list">
          {[...sectionReturned, ...returned].map((entry) => <li key={`returned-${entry.href}-${entry.type}-${entry.number}`}>
            <Link href={entry.href} className="fp-home-row">
              <HomeRowIcon asset="icon-returned" fallback={FilePenLine} />
              <span className="fp-home-row-copy"><span className="fp-home-row-title">{entry.title}</span><span className="fp-home-row-detail">{entry.type}{entry.date && ` · ${formatLogbookDate(entry.date)}`}</span></span>
              <span className="fp-home-row-status fp-chip--returned">Revision</span>
            </Link>
          </li>)}
          {drafts.map((draft) => {
            const stateLabel = draft.status === "unreadable" ? "Can't be read" : draft.status === "failed" ? "Not sent" : "Waiting to send";
            const title = draft.summary?.label ?? "Saved draft";
            const content = <>
              <HomeRowIcon asset="icon-new-entry" fallback={Clock} />
              <span className="fp-home-row-copy"><span className="fp-home-row-title">{title}</span><span className="fp-home-row-detail">{draft.kind === "case" ? "Case" : "Procedure"} · {stateLabel}</span></span>
              <span className="fp-home-row-status fp-chip--draft">Draft</span>
            </>;
            return <li key={`draft-${draft.id}`}>
              {draft.status === "failed" ? <button type="button" className="fp-home-row" onClick={() => window.dispatchEvent(new CustomEvent(MOBILE_EDIT_DRAFT_EVENT, { detail: { kind: draft.kind, id: draft.id } }))}>{content}</button> : <div className="fp-home-row">{content}</div>}
            </li>;
          })}
        </ul>
        {returnedEntries.length > 3 && <Link href="/logbook?status=rejected" className="fp-home-link">View all {returnedEntries.length} returned</Link>}
      </div>}
      {pending.length + sectionPending.length > 0 && <div className="fp-home-group md:hidden">
        <div className="fp-home-group-heading">
          <h2 className="fp-section-title">Waiting on faculty</h2>
          <span className="fp-home-count">{pending.length + sectionPending.length}</span>
        </div>
        <ul className="fp-card fp-home-list">
          {[...sectionPending, ...pending.slice(0, 3)].map((entry) => {
            const date = parseEntryDate(entry.date);
            return <li key={`pending-${entry.href}-${entry.type}-${entry.number}`}>
              <Link href={entry.href} className="fp-home-row">
                <HomeRowIcon {...(homeEntryIcons[entry.type] ?? { fallback: FileText })} />
                <span className="fp-home-row-copy">
                  <span className="fp-home-row-title">{entry.title}</span>
                  <span className="fp-home-row-detail">{entry.supervisorName?.trim() || entry.type}</span>
                </span>
                {date && <span className="fp-home-row-date">Dated {formatLogbookDate(date)}</span>}
                <span className="sr-only">Pending</span>
              </Link>
            </li>;
          })}
        </ul>
        {pending.length > 3 && <Link href="/logbook?status=pending" className="fp-home-link">View all {pending.length} pending</Link>}
      </div>}
      {targets.length > 0 && (
        <ul aria-label="Progress against targets" className="order-0 grid grid-cols-2 gap-3 sm:grid-cols-4 max-md:hidden">
          {targets.map((target) => {
            // Procedure target credit counts credited work, as its category card does.
            const credit = target.label === "Procedure target credit";
            const count = credit ? target.verified : target.logged;
            const percent = Math.min(Math.round(count / target.required * 100), 100);
            return (
              <li key={target.label}>
                <Link href={target.href} className="flex h-full min-h-11 flex-col items-center gap-2 rounded-2xl border border-card-edge bg-card p-3 text-center">
                  <CircularProgress value={percent} strokeClassName={getCategoryAccent(target.href.slice(1)).ringStroke} />
                  <span className="text-xs font-semibold text-ink">{target.label}</span>
                  <span className="text-[11px] text-helper">{count} of {target.required} {credit ? "credited" : "logged"}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {returned.length > 0 && (
        <div className="order-1 space-y-2 max-md:hidden">
          <div className="flex items-center justify-between"><h2 className="text-sm font-semibold text-ink">Returned for revision</h2>{rejectedCount > returned.length && <Link href="/logbook?status=rejected" className="min-h-11 flex items-center text-sm font-semibold text-forest md:hidden">View all {rejectedCount}</Link>}</div>
          <ul className="space-y-2">{returned.map((entry) => entryRow(entry, "/logbook?status=rejected"))}</ul>
        </div>
      )}

      <div className={`order-3 space-y-2 max-md:hidden`}>
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">Recent activity</h2>
          <Link href="/logbook" className="flex min-h-11 items-center gap-1 text-sm font-semibold text-forest"><span className="md:hidden">View all</span><span className="hidden md:inline">Open Logbook</span><ArrowRight className="h-4 w-4" /></Link>
        </div>
        {latest.length === 0 ? (
          <p className="rounded-xl bg-mist p-3 text-sm text-forest">No entries yet</p>
        ) : (
          <ul className="space-y-2">{latest.map((entry) => entryRow(entry, "/logbook", returned.includes(entry) ? "max-md:hidden" : undefined))}</ul>
        )}
      </div>

      <div className="order-2 space-y-2 max-md:hidden">
        <h2 className="text-sm font-semibold text-ink">What's due</h2>
        {!gaps ? (
          <p role="status" className="text-sm text-helper">Loading your targets…</p>
        ) : "error" in gaps ? (
          <MochiFetchError compact title="Unable to load shortfall breakdown" message={gaps.error} onRetry={onRetryGaps} scope="dashboard-due" />
        ) : gaps.gaps.length === 0 ? (
          <p className="rounded-xl bg-mist p-3 text-sm text-forest">Nothing due right now</p>
        ) : (
          <>
            <ul className="space-y-2">
              {gaps.gaps.slice(0, 3).map((gap, index) => (
                <li key={`${gap.label}-${index}`} className="flex items-center justify-between gap-3 rounded-xl border border-line-soft bg-white px-3 py-2">
                  <span className="min-w-0 break-words text-sm text-ink">{gap.label}</span>
                  <span className="shrink-0 text-xs font-semibold text-forest">{gap.verified} of {gap.target}</span>
                </li>
              ))}
            </ul>
            {gaps.gaps.length > 3 && <p className="text-xs text-helper">{gaps.gaps.length - 3} more in your training targets.</p>}
          </>
        )}
      </div>
    </section>
  );
}

function ProfileField({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0 bg-white px-5 py-4 md:px-6"><p className="text-[9px] font-bold uppercase tracking-[.15em] text-forest">{label}</p><p className="mt-1 truncate text-sm font-semibold text-ink">{value}</p></div>;
}

function Status({ value }: { value: string }) {
  if (value === "verified") return <Badge className={`${statusBadgeClasses("verified")} max-md:!border-[#A9D3B4] max-md:!bg-[#A9D3B4] max-md:!text-[#123D2B]`}><CheckCircle2 className="mr-1 h-3 w-3" /> Verified</Badge>;
  if (value === "rejected") return <Badge className={statusBadgeClasses("rejected")}>Revision</Badge>;
  return <Badge className={`${statusBadgeClasses("pending")} max-md:!border-[#E9B18C] max-md:!bg-[#FBE9DD] max-md:!text-[#8E4C20]`}>Pending</Badge>;
}

function CircularProgress({ value, strokeClassName }: { value: number; strokeClassName?: string }) {
  const animatedValue = useDemoAnimatedValue(value);
  const safeValue = Math.max(0, Math.min(Math.round(animatedValue), 100));
  return (
    <div className="relative grid h-14 w-14 place-items-center rounded-full">
      <ProgressRing value={safeValue} strokeWidth={14.2857} strokeClassName={strokeClassName} />
      <div className="grid h-10 w-10 place-items-center relative rounded-full bg-white text-[11px] font-bold text-ink">{safeValue}%</div>
    </div>
  );
}

function ProgressDonut({ value }: { value: number }) {
  const animatedValue = useDemoAnimatedValue(value);
  const safeValue = Math.max(0, Math.min(Math.round(animatedValue), 100));
  return (
    <div className="mobile-progress-donut relative grid h-32 w-32 shrink-0 place-items-center rounded-full p-3 shadow-[0_18px_45px_color-mix(in_srgb,var(--gothos-forest)_12%,transparent)]" aria-label={`Overall progress ${safeValue}%`}>
      <ProgressRing value={safeValue} strokeWidth={9.375} />
      <div className="grid h-full w-full place-items-center relative rounded-full bg-white text-center shadow-inner">
        <div><p className="text-2xl font-semibold text-ink">{safeValue}%</p><p className="text-[8px] font-bold uppercase tracking-[.14em] text-helper">Complete</p></div>
      </div>
    </div>
  );
}
