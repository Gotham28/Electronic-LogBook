import * as React from "react";
import { Link, useLocation } from "wouter";
import { ArrowLeft, ChevronRight, CopyPlus, Loader2, Plus, SlidersHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { PsychiatryLogbookPage } from "@/components/pages/PsychiatryWorkspace";
import { navigationForRole } from "@/components/layout/AppLayout";
import { useCurrentUser } from "@/hooks/use-current-user";
import { applyNavOrder, categoryPath, readStudentNavOrder } from "@/lib/academic-navigation";
import { apiGet } from "@/lib/apiClient";
import { useDepartment } from "@/lib/department-context";
import { attachCreateIntentScopeToHistory, buildCreateIntentHref, getCurrentLogCreateScope } from "@/lib/log-create-navigation";
import { studentLogTypes, type LogTypeItem } from "@/lib/log-types";
import { buildRelogDraft, queueRelog, relogTarget, type RelogValues } from "@/lib/quick-relog";
import { formatLogbookDate } from "@/lib/logbook-config";
import { MOBILE_ADD_LOG_EVENT } from "@/lib/mobile-ui";
import { isDemoMode } from "@/lib/session";
import { statusBadgeClasses } from "@/lib/status-styles";
import { CanopyExtension } from "@/components/layout/CanopyHeader";
import { LogbookMinimums, useLogbookMinimums, useMinimumsProgress } from "@/components/LogbookMinimums";
import { useIsMobile } from "@/hooks/use-mobile";
import { PeriodSwitch } from "@/components/PeriodSwitch";
import { isInPeriod, parseEntryDate, weekGroup, type LogPeriod } from "@/lib/log-periods";
import { entryGroupLabel, periodRangeLabel } from "@/lib/log-periods";
import { Drawer, DrawerClose, DrawerContent, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";

type EntryType = "case" | "procedure" | "clinical-work" | "conference" | "academic";
type StatusFilter = "all" | "pending" | "verified" | "rejected";

type Entry = {
  key: string;
  type: EntryType;
  date: string | null;
  sortTime: number;
  status: string;
  supervisorName: string | null;
  title: string;
  academicCategory?: string;
  /** The stored row, read only by buildRelogDraft's allowlist. */
  row: Record<string, unknown>;
};

const ENTRY_TYPES: readonly EntryType[] = ["case", "procedure", "clinical-work", "conference", "academic"];
const STATUS_FILTERS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "verified", label: "Verified" },
  { value: "rejected", label: "Returned for revision" },
];
const STATUS_LABELS: Record<string, string> = { pending: "Pending", verified: "Verified", rejected: "Returned for revision" };
const FALLBACK_TYPE_LABELS: Record<EntryType, string> = {
  case: "Case", procedure: "Procedure", "clinical-work": "Clinical work", conference: "Conference", academic: "Academic",
};
// Used for entries whose type no longer has an add action (an older record on a retired page).
const FALLBACK_TYPE_ROUTES: Record<EntryType, string> = {
  case: "/cases", procedure: "/procedures", "clinical-work": "/clinical-works", conference: "/conferences", academic: "/academics",
};
const TYPE_ART: Partial<Record<EntryType, string>> = {
  case: `${import.meta.env.BASE_URL}fresh/icon-case.png`,
  procedure: `${import.meta.env.BASE_URL}fresh/icon-procedure.png`,
  academic: `${import.meta.env.BASE_URL}fresh/icon-academic.png`,
};
const ENTRY_COLLECTIONS = ["caseLogs", "procedureLogs", "academicLogs", "clinicalWorkLogs", "conferenceLogs"] as const;
const statusChipVariant: Record<string, string> = {
  verified: "verified", pending: "pending", rejected: "returned", draft: "draft",
};
const dayWithYear = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });

function completeLogCollections(logs: Record<string, unknown>, demoMode: boolean) {
  return ENTRY_COLLECTIONS.every((key) => {
    const rows = logs[key];
    if (demoMode && key === "conferenceLogs" && rows === undefined) return true;
    return Array.isArray(rows) && rows.every((row) => row && typeof row.status === "string" && row.status.length > 0);
  });
}

function LogTypeArt({ src, icon: Icon }: { src?: string; icon?: LogTypeItem["icon"] }) {
  const [failed, setFailed] = React.useState(false);
  return (
    <span className="fp-logbook-art" aria-hidden="true">
      {src && !failed ? <img src={src} alt="" onError={() => setFailed(true)} /> :
        Icon ? <Icon className="size-7" /> : <ChevronRight size={22} />}
    </span>
  );
}
const chipClass =(selected: boolean) =>
  `min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold ${selected ? "border-forest bg-forest text-white" : "border-line-soft bg-white text-forest"}`;

function isEntryType(value: string): value is EntryType {
  return (ENTRY_TYPES as readonly string[]).includes(value);
}

/** The entry's own date (the start of a "from to" range), falling back to when it was saved. */
function sortTime(date: unknown, createdAt: unknown): number {
  const fromDate = typeof date === "string" ? new Date(date.split(" to ")[0]).getTime() : Number.NaN;
  if (!Number.isNaN(fromDate)) return fromDate;
  const fromCreated = typeof createdAt === "string" ? new Date(createdAt).getTime() : Number.NaN;
  return Number.isNaN(fromCreated) ? 0 : fromCreated;
}

function readFilter(name: string): string | null {
  return new URLSearchParams(window.location.search).get(name);
}

export function LogbookPage() {
  // The Psychiatry workspace keeps its entries in its own logbook, so its Logbook tab lists those.
  if (useDepartment().config?.enabledFeatures?.psychiatryWorkspace === true) return <PsychiatryLogbookPage />;
  return <StandardLogbookPage />;
}

function StandardLogbookPage() {
  const user = useCurrentUser();
  const departmentData = useDepartment();
  const { department, config, academicLogbook, academics, clinicalWorkCategories, clinicalWorkSubtypes, label, labels } = departmentData;
  const demoMode = isDemoMode();
  const mobile = useIsMobile();
  const [, setLocation] = useLocation();
  // Without the faculty list a re-log leaves the reviewer for the resident to pick.
  const [facultyIds, setFacultyIds] = React.useState<number[]>([]);
  const [logs, setLogs] = React.useState<Record<string, any> | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [period, setPeriod] = React.useState<LogPeriod>(() => readFilter("status") || readFilter("type") ? "all" : "week");
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [typeFilter, setTypeFilter] = React.useState<EntryType | "all">(() => {
    const value = readFilter("type");
    return value && isEntryType(value) ? value : "all";
  });
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>(() => {
    const value = readFilter("status");
    return STATUS_FILTERS.find((item) => item.value === value)?.value ?? "all";
  });
  const clearFilters = () => { setTypeFilter("all"); setStatusFilter("all"); };
  const incomplete = mobile && !!logs && !completeLogCollections(logs, demoMode);
  const { state: minimums, retry: retryMinimums } = useLogbookMinimums(
    user?.studentProfileId ?? undefined, mobile && !!logs && !loading && !error && !incomplete, demoMode,
  );
  const progress = useMinimumsProgress(minimums, logs ?? {});
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const focusHeading = React.useRef(false);
  React.useEffect(() => {
    if (focusHeading.current) headingRef.current?.focus();
    focusHeading.current = false;
  }, [typeFilter]);
  const openType = (type: EntryType | "all") => {
    focusHeading.current = true;
    setTypeFilter(type);
  };

  const load = React.useCallback(async () => {
    if (!user?.studentProfileId) {
      setError("No student profile ID found. Please log in as a student.");
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      setLogs(await apiGet(`/api/students/${user.studentProfileId}/logs`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load your logbook");
    } finally {
      setLoading(false);
    }
  }, [user?.studentProfileId]);

  React.useEffect(() => { void load(); }, [load]);

  React.useEffect(() => {
    if (!user?.departmentId) return;
    let active = true;
    apiGet<Array<{ id: number }>>(`/api/departments/${user.departmentId}/professors`)
      .then((people) => { if (active) setFacultyIds(people.map((person) => person.id)); })
      .catch(() => { if (active) setFacultyIds([]); });
    return () => { active = false; };
  }, [user?.departmentId]);

  // The same registry input the mobile (+) sheet is built from.
  const logTypes = React.useMemo<LogTypeItem[]>(() => {
    if (!config) return [];
    const items = navigationForRole("Student", undefined, false, config, demoMode, academicLogbook, department, label, labels)
      .map((item) => (item.href === "/academics" && academicLogbook ? { ...item, title: academicLogbook.title } : item));
    const order = readStudentNavOrder(config.enabledFeatures);
    return studentLogTypes({
      config,
      navigation: order.length ? applyNavOrder(items, order) : items,
      demoMode,
      academicLogbook,
      academics,
      clinicalWorkCategoriesCount: clinicalWorkCategories.length,
    });
  }, [config, demoMode, academicLogbook, department, label, labels, academics, clinicalWorkCategories.length]);

  const typeChips = React.useMemo(() => {
    const chips = new Map<EntryType, { label: string; href: string; icon: LogTypeItem["icon"] }>();
    for (const item of logTypes) {
      if (!isEntryType(item.action) || chips.has(item.action)) continue;
      chips.set(item.action, item.action === "academic"
        ? { label: academicLogbook?.title ?? "Academic", href: "/academics", icon: item.icon }
        : { label: item.label, href: item.href, icon: item.icon });
    }
    return chips;
  }, [logTypes, academicLogbook]);

  const entries = React.useMemo<Entry[]>(() => {
    if (!logs) return [];
    const features = config?.enabledFeatures ?? {};
    const names = new Map([...clinicalWorkCategories, ...clinicalWorkSubtypes].map((item) => [item.value, item.name]));
    const build = (type: EntryType, rows: any[] | undefined, title: (row: any) => string): Entry[] =>
      (Array.isArray(rows) ? rows : []).filter((row) => row && typeof row === "object").map((row) => ({
        key: `${type}-${row.id}`,
        type,
        date: row.date ?? row.createdAt ?? null,
        sortTime: sortTime(row.date, row.createdAt),
        status: row.status,
        supervisorName: row.supervisorName ?? null,
        title: title(row),
        academicCategory: type === "academic" ? row.activityType : undefined,
        row,
      }));
    return [
      ...(features.hideCaseLogs ? [] : build("case", logs.caseLogs, (row) => row.diagnosisProvisional || row.diagnosisFinal || row.diagnosis || "Case log")),
      ...(features.hideProcedureLogs ? [] : build("procedure", logs.procedureLogs, (row) => row.procedureName || "Procedure log")),
      ...build("clinical-work", logs.clinicalWorkLogs, (row) =>
        [names.get(row.category) ?? row.category, row.subType ? names.get(row.subType) ?? row.subType : null].filter(Boolean).join(" — ")),
      ...build("academic", logs.academicLogs, (row) => row.topic || "Academic log"),
      ...build("conference", logs.conferenceLogs, (row) => row.conferenceName || "Conference log"),
    ].sort((a, b) => b.sortTime - a.sortTime);
  }, [logs, config, clinicalWorkCategories, clinicalWorkSubtypes]);

  if (loading) {
    return (
      <div role="status" className="flex min-h-[50vh] flex-col items-center justify-center space-y-4">
        <Loader2 className="h-8 w-8 animate-spin text-forest max-md:motion-reduce:animate-none" />
        <p className="text-sm text-helper">Loading your logbook data...</p>
      </div>
    );
  }
  if (error || !logs || incomplete) {
    return (
      <MochiFetchError
        title="Unable to load your logbook"
        message={error ?? (incomplete ? "Incomplete logbook data was returned." : "No logbook data was returned.")}
        onRetry={load}
        retrying={loading}
        scope="logbook"
      />
    );
  }

  const now = new Date();
  const visible = entries.filter((entry) =>
    (typeFilter === "all" || entry.type === typeFilter) && (statusFilter === "all" || entry.status === statusFilter));
  const mobileVisible = visible.filter((entry) => isInPeriod(parseEntryDate(entry.row.date), period, now));
  // Open the entry's own page. An academic entry opens its category page when the department has one.
  const hrefFor = (entry: Entry) => {
    if (entry.type === "academic") {
      const category = academicLogbook?.navigationCategories?.find((item) => !!entry.academicCategory && item.sectionValues.includes(entry.academicCategory));
      return category ? categoryPath(category.id) : "/academics";
    }
    return typeChips.get(entry.type)?.href ?? FALLBACK_TYPE_ROUTES[entry.type];
  };
  // The form this entry can be logged again on, or null when there is nothing safe to carry over.
  const relogFor = (entry: Entry) => {
    if (entry.type === "case" && config?.enabledFeatures?.psychiatryWorkspace) return null;
    const draft = buildRelogDraft(entry.type, entry.row, { ...departmentData, facultyIds });
    if (!draft) return null;
    const option = relogTarget(entry.type, draft.values, logTypes, academicLogbook);
    return option ? { type: entry.type, values: draft.values, option } : null;
  };
  const logAnother = ({ type, values, option }: { type: EntryType; values: RelogValues; option: LogTypeItem }) => {
    const scope = getCurrentLogCreateScope();
    if (!scope) return;
    queueRelog(type, values, scope);
    setLocation(buildCreateIntentHref(option.href, option.action));
    attachCreateIntentScopeToHistory(option.action, scope);
  };
  const otherRecords = logTypes.filter((item, index) =>
    !isEntryType(item.action) && logTypes.findIndex((other) => other.href === item.href) === index);
  const counts = entries.reduce<Record<string, number>>((acc, entry) => {
    const entryDate = parseEntryDate(entry.row.date);
    if (entry.status === "rejected" || !entryDate || !isInPeriod(entryDate, period, now)) return acc;
    acc[entry.type] = (acc[entry.type] ?? 0) + 1;
    return acc;
  }, {});
  const tileTypes = new Set<EntryType>([...typeChips.keys(), ...entries.map((entry) => entry.type)]);
  const typeTitle = typeFilter === "all" ? "Logbook" : typeChips.get(typeFilter)?.label ?? FALLBACK_TYPE_LABELS[typeFilter];
  const dayGroups = new Map<number | null, { label: string; entries: Entry[] }>();
  for (const entry of mobileVisible) {
    const date = parseEntryDate(entry.row.date);
    const key = date?.getTime() ?? null;
    const group = dayGroups.get(key);
    if (group) group.entries.push(entry);
    else dayGroups.set(key, {
      label: date && period === "all" ? dayWithYear.format(date) : entryGroupLabel(date, "week", now),
      entries: [entry],
    });
  }
  const activeFilterCount = Number(typeFilter !== "all") + Number(statusFilter !== "all");
  const noEntriesPeriod = period === "week" ? "this week" : period === "month" ? "this month" : "this year";
  const renderFilterChips = () => <>
    <div role="group" aria-label="Filter by type" className="flex gap-2 overflow-x-auto pb-1">
      <button type="button" aria-pressed={typeFilter === "all"} className={chipClass(typeFilter === "all")} onClick={() => setTypeFilter("all")}>All types</button>
      {[...typeChips].map(([type, chip]) => <button key={type} type="button" aria-pressed={typeFilter === type} className={chipClass(typeFilter === type)} onClick={() => setTypeFilter(type)}>{chip.label}</button>)}
    </div>
    <div role="group" aria-label="Filter by status" className="flex gap-2 overflow-x-auto pb-1">
      {STATUS_FILTERS.map((item) => <button key={item.value} type="button" aria-pressed={statusFilter === item.value} className={chipClass(statusFilter === item.value)} onClick={() => setStatusFilter(item.value)}>{item.label}</button>)}
    </div>
  </>;

  return (
    <div className="fp-logbook fp-logbook-page space-y-5 pb-6">
      <CanopyExtension ownsTitle>
        <div className="fp-logbook-canopy">
          <div className="fp-logbook-heading">
            {typeFilter !== "all" && <button type="button" className="fp-icon-btn" aria-label="Back to log types" onClick={() => openType("all")}>
              <ArrowLeft size={20} aria-hidden="true" />
            </button>}
            {typeFilter === "all" && <img className="fp-logbook-mochi" src={`${import.meta.env.BASE_URL}fresh/mochi-clipboard.png`} alt=""
              onError={(event) => {
                const image = event.currentTarget;
                if (image.getAttribute("src") === "/mochi/clipboard.png") image.hidden = true;
                else image.src = "/mochi/clipboard.png";
              }} />}
            <div className="min-w-0 flex-1">
              <h1 ref={headingRef} tabIndex={-1} className="fp-greeting">{typeTitle}</h1>
              {typeFilter === "all" && <p className="fp-subtle">{department.name}</p>}
            </div>
            <button type="button" onClick={() => setFilterOpen(true)} aria-haspopup="dialog" className="fp-icon-btn relative"
              aria-label={activeFilterCount ? `Filter entries, ${activeFilterCount} active` : "Filter entries"}>
              <SlidersHorizontal size={18} aria-hidden="true" />
              {activeFilterCount > 0 && <span className="fp-logbook-filter-count" aria-hidden="true">{activeFilterCount}</span>}
            </button>
          </div>
          <PeriodSwitch value={period} onChange={setPeriod} />
          <p className="fp-logbook-range" aria-live="polite">{periodRangeLabel(period, now)}</p>
        </div>
      </CanopyExtension>
      <header className="hidden md:block">
        <p className="page-eyebrow">Your records</p>
        <h1 className="mt-1 text-2xl font-semibold text-ink">Logbook</h1>
      </header>

      <div className="hidden space-y-2 md:block">{renderFilterChips()}</div>

      <Drawer open={filterOpen} onOpenChange={setFilterOpen}>
        <DrawerContent className="max-h-[85vh] rounded-t-[24px] border-line-soft bg-[#F6F4EE]">
          <DrawerHeader className="text-left"><DrawerTitle>Filter entries</DrawerTitle></DrawerHeader>
          <div className="space-y-4 overflow-y-auto px-4">{renderFilterChips()}</div>
          <DrawerFooter className="grid grid-cols-2">
            <button type="button" onClick={clearFilters} className="min-h-11 rounded-xl border border-line-soft bg-white font-semibold text-forest">Clear</button>
            <DrawerClose asChild><Button type="button" className="min-h-11">Show entries</Button></DrawerClose>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>

      <div className="hidden md:block">
      {entries.length === 0 ? (
        <Card className="border-card-edge bg-card">
          <CardContent className="flex flex-col items-center gap-4 p-10 text-center">
            <h2 className="text-base font-semibold text-ink">No entries yet</h2>
            <Button className="min-h-11" onClick={() => window.dispatchEvent(new Event(MOBILE_ADD_LOG_EVENT))}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Add to your logbook
            </Button>
          </CardContent>
        </Card>
      ) : visible.length === 0 ? (
        <p role="status" className="rounded-xl bg-mist p-4 text-sm text-forest">No entries match these filters.</p>
      ) : (
        <ul className="space-y-2">
          {visible.map((entry, index) => {
            const relog = relogFor(entry);
            const group = weekGroup(parseEntryDate(entry.row.date), now);
            const previousGroup = index ? weekGroup(parseEntryDate(visible[index - 1].row.date), now) : null;
            return (
              <React.Fragment key={entry.key}>{group !== previousGroup && <li className="hidden max-md:block px-1 pt-2 text-xs font-semibold text-helper">{{ this: "This week", last: "Last week", earlier: "Earlier" }[group]}</li>}<li className="flex items-stretch gap-2">
                <Link href={hrefFor(entry)} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-2xl border border-card-edge bg-card p-4 hover:bg-mist max-md:rounded-[20px] max-md:bg-white max-md:shadow-sm">
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="flex flex-wrap items-center gap-x-2 text-xs text-helper">
                      <span className="font-semibold text-forest">{typeChips.get(entry.type)?.label ?? FALLBACK_TYPE_LABELS[entry.type]}</span>
                      <span>{formatLogbookDate(entry.date)}</span>
                    </span>
                    <span className="block break-words text-sm font-semibold text-ink">{entry.title}</span>
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge className={`${statusBadgeClasses(entry.status)} ${entry.status === "verified" ? "max-md:bg-mint! max-md:text-deep! max-md:border-mint!" : entry.status === "pending" ? "max-md:bg-canopy-terracotta/20! max-md:text-ink! max-md:border-canopy-terracotta!" : entry.status === "rejected" ? "" : "max-md:bg-mist! max-md:text-soft-ink! max-md:border-line-soft!"}`}>{STATUS_LABELS[entry.status] ?? entry.status}</Badge>
                      {entry.supervisorName && <span className="text-xs text-helper">{entry.supervisorName}</span>}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-helper" aria-hidden="true" />
                </Link>
                {relog && (
                  <button type="button" onClick={() => logAnother(relog)} className="flex w-20 shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border border-line-soft bg-white px-1.5 py-2 text-center text-xs font-semibold leading-tight text-forest hover:bg-mist">
                    <CopyPlus className="h-4 w-4" aria-hidden="true" />
                    Log another like this
                  </button>
                )}
              </li></React.Fragment>
            );
          })}
        </ul>
      )}
      </div>

      <div className="fp-logbook-mobile md:hidden">
        {typeFilter === "all" && (
          <ul className="fp-logbook-tiles" role="list" aria-label="Log types">
            {[...tileTypes].map((type) => {
              const chip = typeChips.get(type);
              const route = chip?.href ?? FALLBACK_TYPE_ROUTES[type];
              const minimum = progress.kind === "ready" ? progress.byRoute.get(route) : undefined;
              const complete = minimum ? Math.min(100, minimum.verified / minimum.required * 100) : 0;
              return (
                <li key={type}>
                  <button type="button" className="fp-tile fp-logbook-tile" onClick={() => openType(type)}>
                    <LogTypeArt src={TYPE_ART[type]} icon={chip?.icon} />
                    <span className="fp-logbook-tile-details">
                      <strong>{chip?.label ?? FALLBACK_TYPE_LABELS[type]}</strong>
                      <span>{counts[type] ?? 0} logged</span>
                      {minimum ? <>
                        <span>{minimum.verified} / {minimum.required} verified toward minimum</span>
                        <span className="fp-progress" aria-hidden="true"
                          style={{ "--fp-progress": `${complete}%` } as React.CSSProperties} />
                      </> : progress.kind === "ready" && <span>No minimum configured</span>}
                    </span>
                    <ChevronRight size={20} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <LogbookMinimums progress={progress} title={typeTitle} onRetry={retryMinimums}
          route={typeFilter === "all" ? undefined : typeChips.get(typeFilter)?.href ?? FALLBACK_TYPE_ROUTES[typeFilter]} />

        {(typeFilter !== "all" || statusFilter !== "all" || tileTypes.size === 0) && (
          <section className="fp-logbook-entries" aria-label="Logbook entries">
            <h2 className="fp-section-title">Entries</h2>
            {dayGroups.size === 0 ? (
              <div role="status" className="fp-card fp-logbook-notice">
                <p>{activeFilterCount && statusFilter !== "all" ? "No entries match these filters." :
                  period === "all" ? "No entries yet." : `No entries ${noEntriesPeriod}.`}</p>
                {period !== "all" && <button type="button" onClick={() => setPeriod("all")} className="fp-btn fp-logbook-all-time">
                  Show all time
                </button>}
              </div>
            ) : [...dayGroups].map(([key, day]) => (
              <section key={key ?? "undated"} className="fp-logbook-day" aria-label={day.label}>
                <h3>{day.label}</h3>
                <ul className="fp-card fp-logbook-day-list" role="list">
                  {day.entries.map((entry) => {
                    const relog = relogFor(entry);
                    const chip = typeChips.get(entry.type);
                    return (
                      <li key={entry.key}>
                        <Link href={hrefFor(entry)} className="fp-logbook-entry">
                          <LogTypeArt src={TYPE_ART[entry.type]} icon={chip?.icon} />
                          <span className="fp-logbook-entry-copy">
                            <strong>{entry.title}</strong>
                            <span>{[chip?.label ?? FALLBACK_TYPE_LABELS[entry.type], entry.date ? formatLogbookDate(entry.date) : null, entry.supervisorName].filter(Boolean).join(" · ")}</span>
                            <span className={`fp-chip fp-chip--${statusChipVariant[entry.status] ?? "draft"}`}>
                              {STATUS_LABELS[entry.status] ?? (entry.status === "draft" ? "Draft" : entry.status)}
                            </span>
                          </span>
                          <ChevronRight size={16} aria-hidden="true" />
                        </Link>
                        {relog && <button type="button" onClick={() => logAnother(relog)} className="fp-logbook-relog">
                          <CopyPlus size={16} aria-hidden="true" />Log another like this
                        </button>}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </section>
        )}
      </div>

      {otherRecords.length > 0 && (
        <section aria-labelledby="logbook-other-records" className="space-y-2">
          <h2 id="logbook-other-records" className="text-sm font-semibold text-ink">Other records</h2>
          <ul className="grid gap-2 sm:grid-cols-2">
            {otherRecords.map((item) => (
              <li key={item.id}>
                <Link href={item.href} className="flex min-h-12 items-center gap-3 rounded-xl border border-line-soft bg-white px-3 text-sm font-medium text-ink hover:bg-mist">
                  <item.icon className="h-5 w-5 shrink-0 text-forest" aria-hidden="true" />
                  {/* The milestones page registers two add actions; the page link carries the page name only. */}
                  <span className="min-w-0 flex-1 break-words">{item.href === "/milestones" ? item.label.replace(/ — (Thesis|Certification)$/, "") : item.label}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-helper" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
