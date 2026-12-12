import { isInPeriod, parseEntryDate } from "@/lib/log-periods";
import { CanopyExtension } from "@/components/layout/CanopyHeader";

type DatedLog = { date?: unknown; status?: string };

export function HomeHero({ name, caseLogs, procedureLogs, academicLogs, clinicalWorkLogs, hideCases, hideProcedures, showClinicalWork }: {
  name?: string;
  caseLogs?: unknown;
  procedureLogs?: unknown;
  academicLogs?: unknown;
  clinicalWorkLogs?: unknown;
  hideCases: boolean;
  hideProcedures: boolean;
  showClinicalWork: boolean;
}) {
  const now = new Date();
  const countFor = (rows: unknown) => {
    if (!Array.isArray(rows)) return null;
    return (rows as DatedLog[]).filter((row) => {
      const date = parseEntryDate(row.date);
      return row.status !== "rejected" && date !== null && isInPeriod(date, "week", now);
    }).length;
  };
  const pluralize = (count: number | null, singular: string, plural: string) => `${count} ${count === 1 ? singular : plural}`;
  const countItems: Array<readonly [number | null, string] | null> = [
    !hideCases ? [countFor(caseLogs), "cases"] as const : null,
    !hideProcedures ? [countFor(procedureLogs), "procedures"] as const : null,
    showClinicalWork ? [countFor(clinicalWorkLogs), "clinical work"] as const : null,
    [countFor(academicLogs), "academic"] as const,
  ];
  const counts = countItems.filter((item): item is readonly [number | null, string] => item !== null);
  const unavailable = counts.some(([count]) => count === null);
  const hasEntries = counts.some(([count]) => count !== null && count > 0);
  const displayName = name?.trim() || "Resident";
  const hour = now.getHours();
  const greeting = hour < 12 ? "Good morning," : hour < 17 ? "Good afternoon," : "Good evening,";

  return (
    <>
    <CanopyExtension ownsTitle>{null}</CanopyExtension>
    <section className="text-left text-white" aria-label="Resident home">
      <p className="text-sm font-medium text-white/75">{greeting}</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight text-white!">{displayName}</h1>
      <p className="mt-2 text-sm text-white/80">
        {unavailable ? "This week's entries are unavailable." : !hasEntries ? "No entries yet this week" : <>{counts.filter(([count]) => count !== null).map(([count, label]) => label === "cases" ? pluralize(count, "case", "cases") : label === "procedures" ? pluralize(count, "procedure", "procedures") : label === "clinical work" ? pluralize(count, "clinical work", "clinical work") : `${count} ${label}`).join(" · ")} this week</>}
      </p>
    </section>
    </>
  );
}
