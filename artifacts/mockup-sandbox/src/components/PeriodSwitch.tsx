import type { LogPeriod } from "@/lib/log-periods";
import { motion } from "framer-motion";

const periods: { value: LogPeriod; label: string }[] = [
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
  { value: "all", label: "All time" },
];

export function PeriodSwitch({ value, onChange, layoutId }: {
  value: LogPeriod;
  onChange: (period: LogPeriod) => void;
  layoutId: string;
}) {
  return (
    <div role="group" aria-label="Log period" className="grid grid-cols-4 rounded-full bg-white/15 p-1">
      {periods.map((period) => (
        <button
          key={period.value}
          type="button"
          aria-pressed={value === period.value}
          onClick={() => onChange(period.value)}
          className={`relative min-h-11 rounded-full px-2 text-xs font-semibold ${value === period.value ? "text-forest" : "text-white"}`}
        >
          {value === period.value && <motion.span layoutId={`${layoutId}-active`} className="absolute inset-0 rounded-full bg-[#F6F4EE]" transition={{ duration: 0.2 }} />}
          <span className="relative z-[1]">{period.label}</span>
        </button>
      ))}
    </div>
  );
}
