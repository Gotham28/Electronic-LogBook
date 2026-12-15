import { CompletionTargets } from "@/components/CompletionTargets";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { useDemoMotionEnabled } from "@/components/DemoMotion";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Award, BookOpen, CalendarDays, ChevronRight, ClipboardCheck, ClipboardList,
  FileText, GraduationCap, Stethoscope, X,
} from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { getCategoryAccent } from "@/lib/status-styles";
import {
  ChartContainer,
  ChartTooltip,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Cell,
} from "recharts";
import type {
  CatalogItem,
  DeptProcedure,
  LogFilter,
  MenteeProgress,
} from "./types";


const categoryVisuals = {
  "case-logs": { icon: ClipboardList, asset: "case" },
  "proc-logs": { icon: Stethoscope, asset: "procedure" },
  "clinical-works": { icon: ClipboardCheck },
  "acad-logs": { icon: BookOpen, asset: "academic" },
  postings: { icon: CalendarDays, asset: "posting" },
  thesis: { icon: GraduationCap, asset: "thesis" },
  certifications: { icon: Award, asset: "certificate" },
  awards: { icon: Award },
  assessments: { icon: ClipboardCheck, asset: "assessment" },
  attendance: { icon: CalendarDays },
};

export type LogbookCategory = { value: keyof typeof categoryVisuals; label: string };
type CategorySummary = {
  count: number;
  minimum?: { verified: number; required: number };
};
type CategorySummaries = Partial<Record<LogbookCategory["value"], CategorySummary>>;

export function LogbookCategoryCards({ categories, summaries, onSelect }: {
  categories: LogbookCategory[];
  summaries?: CategorySummaries;
  onSelect: (category: LogbookCategory["value"]) => void;
}) {
  return (
    <section className="fp-logbook-categories" aria-label="Logbook categories">
      <h3 className="fp-section-title">Categories</h3>
      <ul>
        {categories.map(({ value, label }) => {
          const visual = categoryVisuals[value];
          const Icon = visual.icon;
          const summary = summaries?.[value];
          const minimum = summary?.minimum;
          return (
            <li key={value}>
              <button type="button" className="fp-logbook-category fp-card" onClick={() => onSelect(value)}>
                <span className="fp-logbook-category-icon" aria-hidden="true">
                  <Icon size={23} />
                  {"asset" in visual && (
                    <img
                      src={`${import.meta.env.BASE_URL}fresh/icon-${visual.asset}.png`}
                      alt=""
                      onError={(event) => { event.currentTarget.hidden = true; }}
                    />
                  )}
                </span>
                <span className="fp-logbook-category-copy">
                  <strong>{label}</strong>
                  {summary && <span>{summary.count} logged</span>}
                  {minimum && (
                    <>
                      <span>{minimum.verified} / {minimum.required} verified toward minimums</span>
                      <span
                        className="fp-logbook-meter"
                        aria-hidden="true"
                        style={{ "--resident-completion": `${Math.min(100, minimum.verified / minimum.required * 100)}%` } as React.CSSProperties}
                      />
                    </>
                  )}
                </span>
                <ChevronRight className="fp-logbook-chevron" size={20} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function summarizeCategory(
  counts: { verified: number; pending: number },
  items: ProgressSectionItem[] = [],
): CategorySummary {
  const minimum = items.reduce((total, item) => {
    if (item.required === null || item.required <= 0) return total;
    return {
      required: total.required + item.required,
      verified: total.verified + Math.min(item.verified, item.required),
    };
  }, { required: 0, verified: 0 });
  return {
    count: counts.verified + counts.pending,
    minimum: minimum.required > 0 ? minimum : undefined,
  };
}

// ── FilterBanner ───────────────────────────────────────────────────────────────
// Renders the "Filtered by X — clear" control and the count-mismatch line
// for professor callers (never for HOD callers).

export function FilterBanner({
  label,
  onClear,
  progressCount,
  filteredCount,
  callerIsHod,
}: {
  label: string;
  onClear: () => void;
  progressCount?: { verified: number; pending: number } | undefined;
  filteredCount: number;
  callerIsHod: boolean;
}) {
  const totalInProgress = progressCount
    ? progressCount.verified + progressCount.pending
    : null;

  // Count-mismatch: only visible to professor callers, and only when the counts differ.
  const showMismatch =
    !callerIsHod &&
    totalInProgress !== null &&
    filteredCount < totalInProgress;

  return (
    <div className="fp-logbook-filter mb-3 rounded-lg border border-line-soft bg-mist px-4 py-2.5 flex items-center justify-between gap-3">
      <div>
        <span className="text-xs font-semibold text-forest">Filtered by: {label}</span>
        {showMismatch && (
          <p className="mt-0.5 text-[11px] text-helper">
            Showing {filteredCount} {filteredCount === 1 ? "entry" : "entries"} you supervised, of {totalInProgress} logged.
          </p>
        )}
      </div>
      <Button
        size="sm"
        variant="ghost"
        onClick={onClear}
        className="h-7 px-2 text-xs text-helper hover:text-ink gap-1 shrink-0"
      >
        <X className="h-3 w-3" /> Clear filter
      </Button>
    </div>
  );
}

// ── ProgressTabContent ─────────────────────────────────────────────────────────
// Renders the three chart sections plus summary tiles.
// Extracted to keep the main component readable.

export function ProgressTabContent({ studentId,
  progress,
  deptCaseCategories,
  deptProcedures,
  deptAcademics,
  deptClinicalCategories,
  features,
  showAllClinicalBars,
  setShowAllClinicalBars,
  showAllCaseBars,
  setShowAllCaseBars,
  showAllProcBars,
  setShowAllProcBars,
  showAllAcadBars,
  setShowAllAcadBars,
  onBarClick,
  mobileNavigation,
  usesLegacyProcedureTargets,
}: {
  studentId: number;
  progress: MenteeProgress;
  deptCaseCategories: CatalogItem[];
  deptProcedures: DeptProcedure[];
  deptAcademics: CatalogItem[];
  deptClinicalCategories: CatalogItem[];
  features: Record<string, boolean>;
  showAllClinicalBars: boolean;
  setShowAllClinicalBars: (v: boolean) => void;
  showAllCaseBars: boolean;
  setShowAllCaseBars: (v: boolean) => void;
  showAllProcBars: boolean;
  setShowAllProcBars: (v: boolean) => void;
  showAllAcadBars: boolean;
  setShowAllAcadBars: (v: boolean) => void;
  onBarClick: (filter: LogFilter) => void;
  mobileNavigation?: Pick<React.ComponentProps<typeof LogbookCategoryCards>, "categories" | "onSelect">;
  usesLegacyProcedureTargets: boolean;
}) {
  const [showRequirements, setShowRequirements] = React.useState(false);
  // Sections follow the department's own settings, so a department without case or
  // procedure logs (e.g. one that logs clinical work instead) never shows them.
  const showCases = !features.hideCaseLogs;
  const showProcedures = !features.hideProcedureLogs;
  const showClinical = !!features.clinicalWorks;
  const clinicalProgress = progress.clinicalWorks ?? [];

  // ── Check: student has no logs at all ────────────────────────────────────────
  const totalLogs =
    (showCases ? progress.caseCategories.reduce((s, c) => s + c.verified + c.pending, 0) : 0) +
    (showProcedures ? progress.procedures.reduce((s, p) => s + p.verified + p.pending, 0) : 0) +
    (showClinical ? clinicalProgress.reduce((s, c) => s + c.verified + c.pending, 0) : 0) +
    progress.academics.reduce((s, a) => s + a.verified + a.pending, 0);

  if (totalLogs === 0 && !mobileNavigation) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileText />
          </EmptyMedia>
          <EmptyTitle>No logs yet</EmptyTitle>
          <EmptyDescription>
            This student has not submitted any logs yet.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  // ── Join: case categories ─────────────────────────────────────────────────────
  // Catalog items with required === 0 are "not tracked" — do not render a bar.
  // Items from progress absent in catalog render with no target and label "Not in current catalog".
  type CaseBarItem = {
    key: string;
    label: string;
    verified: number;
    pending: number;
    required: number | null; // null = no catalog entry
    inCatalog: boolean;
    done: boolean;
  };

  const caseBarItems: CaseBarItem[] = [];
  // Catalog-ordered items first
  for (const cat of deptCaseCategories) {
    if (cat.required === 0) continue; // not tracked
    
    const matches = progress.caseCategories.filter(
      (c) => c.value?.trim().toLowerCase() === cat.value?.trim().toLowerCase()
    );
    const verified = matches.reduce((sum, m) => sum + (m.verified ?? 0), 0);
    const pending = matches.reduce((sum, m) => sum + (m.pending ?? 0), 0);

    caseBarItems.push({
      key: cat.value,
      label: cat.name,
      verified,
      pending,
      required: cat.required,
      inCatalog: true,
      done: verified >= cat.required,
    });
  }
  // Uncatalogued items (present in progress but absent from catalog, or value === null)
  for (const item of progress.caseCategories) {
    const key = item.value ?? "__null__";
    const alreadyIncluded = deptCaseCategories.some(
      (c) => c.value?.trim().toLowerCase() === item.value?.trim().toLowerCase() && c.required > 0
    );
    if (!alreadyIncluded) {
      caseBarItems.push({
        key,
        label: item.value === null ? "Uncategorised" : item.value,
        verified: item.verified,
        pending: item.pending,
        required: null,
        inCatalog: false,
        done: false,
      });
    }
  }

  // ── Join: procedures ──────────────────────────────────────────────────────────
  type ProcBarItem = {
    key: string;
    group: string;
    label: string;
    verified: number;
    pending: number;
    required: number | null;
    inCatalog: boolean;
    done: boolean;
    byCompetency: { level: string; verified: number; pending: number }[];
  };

  // Build a lookup for catalog procedures keyed by group+name
  const deptProcMap = new Map<string, DeptProcedure>();
  for (const p of deptProcedures) {
    deptProcMap.set(`${p.group}\0${p.name}`, p);
  }
  // Separate map restricted to required > 0 — used only by the uncatalogued fallback loop
  // so that a procedure with required === 0 is NOT treated as "already included"
  // when it has real logged counts (Fix 1b).
  const deptProcTrackedMap = new Map<string, DeptProcedure>();
  for (const p of deptProcedures) {
    if (p.required > 0) deptProcTrackedMap.set(`${p.group}\0${p.name}`, p);
  }

  const procBarItems: ProcBarItem[] = [];
  // Catalog-ordered items first (only those with required > 0)
  for (const dp of deptProcedures) {
    if (dp.required === 0) continue;
    const match = progress.procedures.find((p) => p.group === dp.group && p.name === dp.name);
    const verified = match?.verified ?? 0;
    const pending = match?.pending ?? 0;
    procBarItems.push({
      key: `${dp.group}\0${dp.name}`,
      group: dp.group,
      label: dp.name,
      verified,
      pending,
      required: dp.required,
      inCatalog: true,
      done: verified >= dp.required,
      byCompetency: match?.byCompetency ?? [],
    });
  }
  // Uncatalogued procedures — compare against deptProcTrackedMap (required > 0 only)
  // so a procedure whose catalog entry has required === 0 still appears as a bar.
  for (const item of progress.procedures) {
    const key = `${item.group}\0${item.name}`;
    if (!deptProcTrackedMap.has(key)) {
      procBarItems.push({
        key,
        group: item.group,
        label: item.name,
        verified: item.verified,
        pending: item.pending,
        required: null,
        inCatalog: false,
        done: false,
        byCompetency: item.byCompetency,
      });
    }
  }

  // ── Join: academics ───────────────────────────────────────────────────────────
  type AcadBarItem = {
    key: string;
    label: string;
    verified: number;
    pending: number;
    required: number | null;
    inCatalog: boolean;
    done: boolean;
  };

  const acadBarItems: AcadBarItem[] = [];
  for (const cat of deptAcademics) {
    if (cat.required === 0) continue;
    const match = progress.academics.find((a) => a.value === cat.value);
    const verified = match?.verified ?? 0;
    const pending = match?.pending ?? 0;
    acadBarItems.push({
      key: cat.value,
      label: cat.name,
      verified,
      pending,
      required: cat.required,
      inCatalog: true,
      done: verified >= cat.required,
    });
  }
  for (const item of progress.academics) {
    const alreadyIncluded = deptAcademics.some((a) => a.value === item.value && a.required > 0);
    if (!alreadyIncluded) {
      acadBarItems.push({
        key: item.value,
        label: deptAcademics.find((category) => category.value === item.value)?.name ?? item.value,
        verified: item.verified,
        pending: item.pending,
        required: null,
        inCatalog: deptAcademics.some((category) => category.value === item.value),
        done: false,
      });
    }
  }

  // ── Join: clinical work ───────────────────────────────────────────────────────
  // Categories with a minimum get a target bar. Logged categories without one still show,
  // as "No minimum set" (in the catalog) or "Not in current catalog" (removed since).
  const clinicalBarItems: ProgressSectionItem[] = [];
  for (const cat of deptClinicalCategories) {
    if (cat.required === 0 || cat.period !== "total") continue;
    const match = clinicalProgress.find((c) => c.value === cat.value);
    const verified = match?.verified ?? 0;
    clinicalBarItems.push({ key: cat.value, label: cat.name, verified, pending: match?.pending ?? 0,
      required: cat.required, inCatalog: true, done: verified >= cat.required });
  }
  for (const item of clinicalProgress) {
    if (clinicalBarItems.some((bar) => bar.key === item.value)) continue;
    const cat = deptClinicalCategories.find((c) => c.value === item.value);
    clinicalBarItems.push({ key: item.value, label: cat?.name ?? item.value, verified: item.verified, pending: item.pending,
      required: null, inCatalog: !!cat, done: false });
  }

  // ── Summary tile counts ───────────────────────────────────────────────────────
  const sumOf = (rows: { verified: number; pending: number }[]) => ({
    verified: rows.reduce((s, r) => s + r.verified, 0), pending: rows.reduce((s, r) => s + r.pending, 0) });
  const caseCounts = sumOf(progress.caseCategories);
  const procedureCounts = sumOf(progress.procedures);
  const clinicalCounts = sumOf(clinicalProgress);
  const academicCounts = sumOf(progress.academics);
  const tiles = [
    ...(showCases ? [{ key: "cases", label: "Cases Logged", ...caseCounts }] : []),
    ...(showProcedures ? [{ key: "procedures", label: "Procedures Logged", ...procedureCounts }] : []),
    ...(showClinical && (!mobileNavigation || progress.clinicalWorks) ? [{ key: "clinical-works", label: "Clinical Work Logged", ...clinicalCounts }] : []),
    { key: "academics", label: "Academic Activities", ...academicCounts },
  ];

  // ── Group procedures by group name ────────────────────────────────────────────
  const procGroups: Map<string, ProcBarItem[]> = new Map();
  for (const item of procBarItems) {
    if (!procGroups.has(item.group)) procGroups.set(item.group, []);
    procGroups.get(item.group)!.push(item);
  }

  return (
    <div className="space-y-6" data-requirements-collapsed={!!mobileNavigation && !showRequirements}>
      {/* Summary tiles */}
      <div data-tour="faculty-progress-summary" className={`fp-logbook-stats grid grid-cols-2 gap-2 sm:gap-4 ${tiles.length >= 3 ? "sm:grid-cols-3" : ""}`}>
        {tiles.map((tile) => {
          const accent = getCategoryAccent(tile.key);
          return (
            <div key={tile.label} className={`rounded-xl border border-line-soft ${accent.cardTint} bg-white p-3 text-center shadow-xs sm:p-4`}>
              <p className={`metric-value ${accent.text}`}>{tile.verified + tile.pending}</p>
              <p className="metric-label mt-1">{tile.label}</p>
              <p className="mt-1 text-[11px] text-helper">{tile.verified} verified · {tile.pending} pending</p>
            </div>
          );
        })}
      </div>

      {mobileNavigation && (
        <>
          <LogbookCategoryCards
            {...mobileNavigation}
            summaries={{
              "case-logs": summarizeCategory(caseCounts, caseBarItems),
              "proc-logs": summarizeCategory(procedureCounts, usesLegacyProcedureTargets ? procBarItems : undefined),
              "clinical-works": progress.clinicalWorks ? summarizeCategory(clinicalCounts, clinicalBarItems) : undefined,
              "acad-logs": summarizeCategory(academicCounts, acadBarItems),
            }}
          />
          <Button
            type="button"
            variant="outline"
            className="fp-logbook-requirements-toggle"
            aria-expanded={showRequirements}
            onClick={() => setShowRequirements(!showRequirements)}
          >
            {showRequirements ? "Hide requirement breakdown" : "Show requirement breakdown"}
          </Button>
        </>
      )}

      {/* ── Section 1: Case Categories ── */}
      {showCases && <div data-tour="faculty-progress-cases" className="fp-logbook-requirements space-y-3">
        <h3 className="text-sm font-semibold text-ink">Case Categories</h3>
        {caseBarItems.length === 0 ? (
          <p className="text-xs text-helper rounded-xl border border-dashed border-line-soft p-4 text-center">
            No case categories configured for this department.
          </p>
        ) : (
          <>
            <ProgressSection
              items={caseBarItems.slice(0, showAllCaseBars ? undefined : 8)}
              onItemClick={(item) =>
                onBarClick({
                  tab: "case-logs",
                  category: item.key === "__null__" ? null : item.key,
                  label: item.label,
                })
              }
            />
            {caseBarItems.length > 8 && (
              <div className="mt-1 flex justify-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowAllCaseBars(!showAllCaseBars)}
                  className="text-helper hover:text-ink"
                >
                  {showAllCaseBars ? "Show less" : `Show all ${caseBarItems.length} categories`}
                </Button>
              </div>
            )}
          </>
        )}
      </div>}

      {/* ── Section 2: Procedures (grouped) ── */}
      {showProcedures && <div data-tour="faculty-progress-procedures" className="fp-logbook-requirements space-y-3">
        <h3 className="text-sm font-semibold text-ink">Procedures</h3>
        <CompletionTargets studentId={studentId} revision={progress} legacy={<>
        {procBarItems.length === 0 ? (
          <p className="text-xs text-helper rounded-xl border border-dashed border-line-soft p-4 text-center">
            No procedures configured for this department.
          </p>
        ) : (
          <>
            {Array.from(procGroups.entries()).map(([group, items]) => (
              <div key={group} className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-forest">{group}</p>
                <ProgressSection
                  items={items.slice(0, showAllProcBars ? undefined : 8)}
                  onItemClick={(item) =>
                    onBarClick({
                      tab: "proc-logs",
                      group: item.group ?? group,
                      name: item.label,
                      label: item.label,
                    })
                  }
                />
              </div>
            ))}
            {procBarItems.length > 8 && (
              <div className="mt-1 flex justify-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowAllProcBars(!showAllProcBars)}
                  className="text-helper hover:text-ink"
                >
                  {showAllProcBars ? "Show less" : `Show all ${procBarItems.length} procedures`}
                </Button>
              </div>
            )}
          </>
        )}
        </>} />
      </div>}

      {/* ── Section 3: Clinical Work ── */}
      {showClinical && <div data-tour="faculty-progress-clinical" className="fp-logbook-requirements space-y-3">
        <h3 className="text-sm font-semibold text-ink">Clinical Work</h3>
        {clinicalBarItems.length === 0 ? (
          <p className="text-xs text-helper rounded-xl border border-dashed border-line-soft p-4 text-center">
            No clinical work minimums set and nothing logged yet.
          </p>
        ) : (
          <>
            <ProgressSection
              items={clinicalBarItems.slice(0, showAllClinicalBars ? undefined : 8)}
              onItemClick={(item) => onBarClick({ tab: "clinical-works", category: item.key, label: item.label })}
            />
            {clinicalBarItems.length > 8 && (
              <div className="mt-1 flex justify-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowAllClinicalBars(!showAllClinicalBars)}
                  className="text-helper hover:text-ink"
                >
                  {showAllClinicalBars ? "Show less" : `Show all ${clinicalBarItems.length} categories`}
                </Button>
              </div>
            )}
          </>
        )}
      </div>}

      {/* ── Section 4: Academic Activities ── */}
      <div data-tour="faculty-progress-academics" className="fp-logbook-requirements space-y-3">
        <h3 className="text-sm font-semibold text-ink">Academic Activities</h3>
        {acadBarItems.length === 0 ? (
          <p className="text-xs text-helper rounded-xl border border-dashed border-line-soft p-4 text-center">
            No academic activities configured for this department.
          </p>
        ) : (
          <>
            <ProgressSection
              items={acadBarItems.slice(0, showAllAcadBars ? undefined : 8)}
              onItemClick={(item) =>
                onBarClick({
                  tab: "acad-logs",
                  activityType: item.key,
                  label: item.label,
                })
              }
            />
            {acadBarItems.length > 8 && (
              <div className="mt-1 flex justify-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowAllAcadBars(!showAllAcadBars)}
                  className="text-helper hover:text-ink"
                >
                  {showAllAcadBars ? "Show less" : `Show all ${acadBarItems.length} activities`}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ── ProgressSection ────────────────────────────────────────────────────────────
// Replaces the old ProgressBar with a Recharts vertical stacked BarChart.
// Renders all items for a section sharing a single X-axis scale.

type ProgressSectionItem = {
  key: string;
  label: string;
  verified: number;
  pending: number;
  required: number | null;
  inCatalog: boolean;
  done: boolean;
  group?: string;
  byCompetency?: { level: string; verified: number; pending: number }[];
};

const progressChartConfig = {
  verified: { label: "Verified", color: "var(--chart-1)" },
  pending: { label: "Pending", color: "var(--chart-2)" },
  remaining: { label: "Remaining", color: "#e2e8f0" },
} satisfies ChartConfig;

function ProgressSection({
  items,
  onItemClick,
}: {
  items: ProgressSectionItem[];
  onItemClick: (item: any) => void;
}) {
  // A 600px-wide chart cannot fit a phone; show the same numbers as a tappable list.
  const isMobile = useIsMobile();
  const animateDemo = useDemoMotionEnabled();
  const pendingPatternId = React.useId();
  if (isMobile) return <ProgressList items={items} onItemClick={onItemClick} />;
  const chartData = items.map((item) => {
    const total = item.verified + item.pending;
    const remaining = item.required !== null ? Math.max(item.required - total, 0) : 0;
    return {
      ...item,
      name: item.label,
      verifiedVal: item.verified,
      pendingVal: item.pending,
      remainingVal: remaining,
    };
  });

  const chartHeight = Math.max(items.length * 45 + 30, 100);

  return (
    <div className="w-full overflow-x-auto">
      <div style={{ height: chartHeight, minWidth: "600px", width: "100%" }}>
        <ChartContainer config={progressChartConfig} className="h-full w-full">
          <BarChart
            data={chartData}
            layout="vertical"
            margin={{ top: 5, right: 20, left: 0, bottom: 5 }}
          >
            <defs>
              <pattern id={pendingPatternId} width="6" height="6" patternUnits="userSpaceOnUse">
                <rect width="6" height="6" fill="var(--tone-amber-soft)" />
                <path d="M0 6L6 0" stroke="var(--chart-2)" strokeWidth="1.5" />
              </pattern>
            </defs>
            <XAxis type="number" hide />
            <YAxis
              dataKey="name"
              type="category"
              axisLine={false}
              tickLine={false}
              tick={{ fontSize: 12, fill: "var(--gothos-muted)" }}
              width={160}
            />
            <ChartTooltip
              cursor={{ fill: "var(--gothos-mist)" }}
              content={({ active, payload }) => {
                if (!active || !payload || !payload.length) return null;
                const data = payload[0].payload;
                const isDone = data.done && data.required !== null;
                const vColor = isDone ? "bg-emerald-600" : "bg-emerald-500";
                const pColor = "bg-amber-500";

                return (
                  <div className="min-w-[200px] rounded-xl border border-line-soft bg-white p-3 shadow-lg z-50">
                    <p className="mb-2.5 text-sm font-bold text-ink">{data.name}</p>
                    <div className="space-y-1.5 text-xs text-soft-ink">
                      <div className="flex items-center justify-between gap-4">
                        <span className="flex items-center gap-1.5">
                          <span className={`h-2.5 w-2.5 rounded-sm ${vColor}`}></span>Verified:
                        </span>
                        <span className="font-semibold text-ink">{data.verifiedVal}</span>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <span className="flex items-center gap-1.5">
                          <span className={`h-2.5 w-2.5 rounded-sm ${pColor}`}></span>Pending:
                        </span>
                        <span className="font-semibold text-ink">{data.pendingVal}</span>
                      </div>
                      {data.required !== null ? (
                        <>
                          <div className="flex items-center justify-between gap-4">
                            <span className="flex items-center gap-1.5">
                              <span className="h-2.5 w-2.5 rounded-sm bg-slate-200 border border-slate-300"></span>Remaining:
                            </span>
                            <span className="font-semibold text-ink">{data.remainingVal}</span>
                          </div>
                          <div className="mt-2.5 flex items-center justify-between gap-4 border-t border-line-soft pt-2.5 text-sm font-bold text-ink">
                            <span>Target:</span>
                            <span>{data.required}</span>
                          </div>
                        </>
                      ) : (
                        <div className="mt-2 border-t border-line-soft pt-2 text-[10px] italic text-helper">
                          {data.inCatalog ? "No minimum set" : "Not in current catalog"}
                        </div>
                      )}
                      {data.byCompetency && data.byCompetency.length > 0 && (
                        <div className="mt-2.5 border-t border-line-soft pt-2.5">
                          <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-helper">
                            By Competency
                          </p>
                          <div className="space-y-1.5">
                            {data.byCompetency.map((comp: any) => (
                              <div key={comp.level} className="flex items-center justify-between gap-4 text-[11px]">
                                <span className="max-w-[140px] truncate text-soft-ink">{comp.level}</span>
                                <span className="whitespace-nowrap font-semibold text-ink">
                                  {comp.verified}V · {comp.pending}P
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              }}
            />
            <Bar
              dataKey="verifiedVal"
              stackId="a"
              isAnimationActive={animateDemo}
              animationDuration={650}
              onClick={(_, index) => onItemClick(items[index])}
            >
              {chartData.map((entry, index) => {
                const isDone = entry.done && entry.required !== null;
                return (
                  <Cell
                    key={`cell-ver-${index}`}
                    fill={isDone ? "#059669" : "#10b981"}
                    className="cursor-pointer"
                  />
                );
              })}
            </Bar>
            <Bar
              dataKey="pendingVal"
              stackId="a"
              isAnimationActive={animateDemo}
              animationDuration={650}
              onClick={(_, index) => onItemClick(items[index])}
            >
              {chartData.map((entry) => (
                <Cell key={entry.key} fill={`url(#${pendingPatternId})`} className="cursor-pointer" />
              ))}
            </Bar>
            <Bar
              dataKey="remainingVal"
              stackId="a"
              fill="#e2e8f0"
              stroke="#cbd5e1"
              strokeWidth={1}
              radius={[0, 4, 4, 0]}
              isAnimationActive={animateDemo}
              animationDuration={650}
              onClick={(_, index) => onItemClick(items[index])}
              className="cursor-pointer"
            />
          </BarChart>
        </ChartContainer>
      </div>
    </div>
  );
}

function ProgressList({
  items,
  onItemClick,
}: {
  items: ProgressSectionItem[];
  onItemClick: (item: any) => void;
}) {
  const animateDemo = useDemoMotionEnabled();
  return (
    <ul className="space-y-2">
      {items.map((item) => {
        const scale = item.required ?? Math.max(item.verified + item.pending, 1);
        const verifiedPct = Math.min((item.verified / scale) * 100, 100);
        const pendingPct = Math.min((item.pending / scale) * 100, 100 - verifiedPct);
        return (
          <li key={item.key}>
            <button type="button" onClick={() => onItemClick(item)} className="fp-logbook-requirement w-full rounded-xl border border-line-soft bg-white p-3 text-left transition-colors active:bg-mist">
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0 text-sm font-medium leading-snug text-ink">{item.label}</span>
                <span className="shrink-0 text-xs font-semibold text-ink">
                  {item.required !== null ? `${item.verified} / ${item.required}` : `${item.verified} verified`}
                </span>
              </div>
              <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-sage" aria-hidden>
                <div className={`bg-forest ${animateDemo ? "demo-progress-fill" : ""}`} style={{ width: `${verifiedPct}%` }} />
                <div className={`bg-ochre ${animateDemo ? "demo-progress-fill" : ""}`} style={{ width: `${pendingPct}%` }} />
              </div>
              <p className="mt-1.5 text-[11px] text-helper">
                {item.pending} pending
                {item.required === null && ` · ${item.inCatalog ? "No minimum set" : "Not in current catalog"}`}
                {item.byCompetency && item.byCompetency.length > 0 && ` · ${item.byCompetency.map((c) => `${c.level}: ${c.verified}V ${c.pending}P`).join(", ")}`}
              </p>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
