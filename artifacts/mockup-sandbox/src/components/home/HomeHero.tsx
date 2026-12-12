import { isInPeriod, parseEntryDate } from "@/lib/log-periods";
import { CanopyExtension } from "@/components/layout/CanopyHeader";
import { ProgressArc } from "@/components/home/ProgressArc";

type DatedLog = { date?: unknown; status?: string };

export function HomeHero({ name, completion, caseLogs, procedureLogs, academicLogs, clinicalWorkLogs, hideCases, hideProcedures, showClinicalWork, showWeeklyCounts = true }: {
  name?: string;
  completion?: number | null;
  caseLogs?: unknown;
  procedureLogs?: unknown;
  academicLogs?: unknown;
  clinicalWorkLogs?: unknown;
  hideCases: boolean;
  hideProcedures: boolean;
  showClinicalWork: boolean;
  showWeeklyCounts?: boolean;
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
  const firstName = name?.trim().split(/\s+/)[0] || "Resident";

  return (
    <>
    <CanopyExtension ownsTitle>{null}</CanopyExtension>
    <section className="fp-home-hero" aria-label="Resident home">
      <h1 className="fp-greeting">Hey, {firstName}!</h1>
      {showWeeklyCounts && <p className="fp-subtle">
        {unavailable ? "This week's entries are unavailable." : !hasEntries ? "No entries yet this week" : <>{counts.filter(([count]) => count !== null).map(([count, label]) => label === "cases" ? pluralize(count, "case", "cases") : label === "procedures" ? pluralize(count, "procedure", "procedures") : label === "clinical work" ? pluralize(count, "clinical work", "clinical work") : `${count} ${label}`).join(" · ")} this week</>}
      </p>}
      {typeof completion === "number" && (
        <div className="fp-home-arc">
          <ProgressArc value={completion} label="overall completion" ariaLabel={`Overall completion ${Math.round(completion)} percent`} />
        </div>
      )}
    </section>
    </>
  );
}
