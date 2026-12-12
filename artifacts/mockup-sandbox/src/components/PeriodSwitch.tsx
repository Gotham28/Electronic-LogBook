import type { LogPeriod } from "@/lib/log-periods";

const periods: { value: LogPeriod; label: string }[] = [
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
  { value: "all", label: "All time" },
];

export function PeriodSwitch({ value, onChange }: {
  value: LogPeriod;
  onChange: (period: LogPeriod) => void;
}) {
  return (
    <div role="group" aria-label="Log period" className="fp-logbook-period">
      {periods.map((period) => (
        <button
          key={period.value}
          type="button"
          aria-pressed={value === period.value}
          onClick={() => onChange(period.value)}
        >
          {period.label}
        </button>
      ))}
    </div>
  );
}
