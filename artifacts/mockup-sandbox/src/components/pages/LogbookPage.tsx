import * as React from "react";
import { Link } from "wouter";
import { ChevronRight, Loader2, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { navigationForRole } from "@/components/layout/AppLayout";
import { useCurrentUser } from "@/hooks/use-current-user";
import { applyNavOrder, categoryPath, readStudentNavOrder } from "@/lib/academic-navigation";
import { apiGet } from "@/lib/apiClient";
import { useDepartment } from "@/lib/department-context";
import { studentLogTypes, type LogTypeItem } from "@/lib/log-types";
import { formatLogbookDate } from "@/lib/logbook-config";
import { MOBILE_ADD_LOG_EVENT } from "@/lib/mobile-ui";
import { isDemoMode } from "@/lib/session";
import { statusBadgeClasses } from "@/lib/status-styles";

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
  const user = useCurrentUser();
  const { department, config, academicLogbook, academics, clinicalWorkCategories, clinicalWorkSubtypes, label, labels } = useDepartment();
  const demoMode = isDemoMode();
  const [logs, setLogs] = React.useState<any>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [typeFilter, setTypeFilter] = React.useState<EntryType | "all">(() => {
    const value = readFilter("type");
    return value && isEntryType(value) ? value : "all";
  });
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>(() => {
    const value = readFilter("status");
    return STATUS_FILTERS.find((item) => item.value === value)?.value ?? "all";
  });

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
    const chips = new Map<EntryType, { label: string; href: string }>();
    for (const item of logTypes) {
      if (!isEntryType(item.action) || chips.has(item.action)) continue;
      chips.set(item.action, item.action === "academic"
        ? { label: academicLogbook?.title ?? "Academic", href: "/academics" }
        : { label: item.label, href: item.href });
    }
    return chips;
  }, [logTypes, academicLogbook]);

  const entries = React.useMemo<Entry[]>(() => {
    if (!logs) return [];
    const features = config?.enabledFeatures ?? {};
    const names = new Map([...clinicalWorkCategories, ...clinicalWorkSubtypes].map((item) => [item.value, item.name]));
    const build = (type: EntryType, rows: any[] | undefined, title: (row: any) => string): Entry[] =>
      (rows ?? []).map((row) => ({
        key: `${type}-${row.id}`,
        type,
        date: row.date ?? row.createdAt ?? null,
        sortTime: sortTime(row.date, row.createdAt),
        status: row.status,
        supervisorName: row.supervisorName ?? null,
        title: title(row),
        academicCategory: type === "academic" ? row.activityType : undefined,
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
        <Loader2 className="h-8 w-8 animate-spin text-forest" />
        <p className="text-sm text-helper">Loading your logbook data...</p>
      </div>
    );
  }
  if (error || !logs) {
    return (
      <MochiFetchError
        title="Unable to load your logbook"
        message={error ?? "No logbook data was returned."}
        onRetry={load}
        retrying={loading}
        scope="logbook"
      />
    );
  }

  const visible = entries.filter((entry) =>
    (typeFilter === "all" || entry.type === typeFilter) && (statusFilter === "all" || entry.status === statusFilter));
  // Open the entry's own page. An academic entry opens its category page when the department has one.
  const hrefFor = (entry: Entry) => {
    if (entry.type === "academic") {
      const category = academicLogbook?.navigationCategories?.find((item) => !!entry.academicCategory && item.sectionValues.includes(entry.academicCategory));
      return category ? categoryPath(category.id) : "/academics";
    }
    return typeChips.get(entry.type)?.href ?? FALLBACK_TYPE_ROUTES[entry.type];
  };
  const otherRecords = logTypes.filter((item, index) =>
    !isEntryType(item.action) && logTypes.findIndex((other) => other.href === item.href) === index);

  return (
    <div className="space-y-5 pb-6">
      <header className="hidden md:block">
        <p className="page-eyebrow">Your records</p>
        <h1 className="mt-1 text-2xl font-semibold text-ink">Logbook</h1>
      </header>

      <div className="space-y-2">
        <div role="group" aria-label="Filter by type" className="flex gap-2 overflow-x-auto pb-1">
          <button type="button" aria-pressed={typeFilter === "all"} className={chipClass(typeFilter === "all")} onClick={() => setTypeFilter("all")}>All types</button>
          {[...typeChips].map(([type, chip]) => (
            <button key={type} type="button" aria-pressed={typeFilter === type} className={chipClass(typeFilter === type)} onClick={() => setTypeFilter(type)}>{chip.label}</button>
          ))}
        </div>
        <div role="group" aria-label="Filter by status" className="flex gap-2 overflow-x-auto pb-1">
          {STATUS_FILTERS.map((item) => (
            <button key={item.value} type="button" aria-pressed={statusFilter === item.value} className={chipClass(statusFilter === item.value)} onClick={() => setStatusFilter(item.value)}>{item.label}</button>
          ))}
        </div>
      </div>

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
          {visible.map((entry) => (
            <li key={entry.key}>
              <Link href={hrefFor(entry)} className="flex min-h-11 items-center gap-3 rounded-2xl border border-card-edge bg-card p-4 hover:bg-mist">
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex flex-wrap items-center gap-x-2 text-xs text-helper">
                    <span className="font-semibold text-forest">{typeChips.get(entry.type)?.label ?? FALLBACK_TYPE_LABELS[entry.type]}</span>
                    <span>{formatLogbookDate(entry.date)}</span>
                  </span>
                  <span className="block break-words text-sm font-semibold text-ink">{entry.title}</span>
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge className={statusBadgeClasses(entry.status)}>{STATUS_LABELS[entry.status] ?? entry.status}</Badge>
                    {entry.supervisorName && <span className="text-xs text-helper">{entry.supervisorName}</span>}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-helper" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}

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
