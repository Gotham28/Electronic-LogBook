import * as React from "react";
import { Search, X } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { Input } from "@/components/ui/input";

const statuses = [
  ["all", "All"],
  ["pending", "Pending"],
  ["verified", "Verified"],
  ["rejected", "Returned"],
] as const;
export function useMobileRecordFilters() {
  const isMobile = useIsMobile();
  const [status, setStatus] = React.useState<string>("all");
  const [query, setQuery] = React.useState("");
  const filter = <T extends { status?: string }>(
    records: T[],
    text: (record: T) => string,
  ) =>
    !isMobile
      ? records
      : records.filter(
          (record) =>
            (status === "all" || record.status === status) &&
            text(record)
              .toLocaleLowerCase()
              .includes(query.trim().toLocaleLowerCase()),
        );
  return { status, setStatus, query, setQuery, filter };
}

export function MobileRecordFilters({
  filters,
  searchLabel,
}: {
  filters: ReturnType<typeof useMobileRecordFilters>;
  searchLabel?: string;
}) {
  return (
    <div className="mobile-record-filters space-y-3 border-b border-line-soft bg-white p-3 md:hidden print:hidden">
      {searchLabel && (
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-helper"
            aria-hidden="true"
          />
          <Input
            aria-label={searchLabel}
            placeholder={searchLabel}
            type="search"
            value={filters.query}
            onChange={(event) => filters.setQuery(event.target.value)}
            className="h-11 rounded-xl bg-mist/50 pl-9 pr-10"
          />
          {filters.query && (
            <button
              aria-label="Clear search"
              type="button"
              onClick={() => filters.setQuery("")}
              className="absolute right-0 top-0 grid h-11 w-10 place-items-center text-helper"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}
      <div
        role="group"
        aria-label="Filter records by review status"
        className="grid grid-cols-4 gap-1 rounded-xl bg-mist p-1"
      >
        {statuses.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={filters.status === value}
            onClick={() => filters.setStatus(value)}
            className={`min-h-11 min-w-0 rounded-lg px-1 text-xs font-semibold transition-colors ${filters.status === value ? "bg-white text-forest shadow-sm" : "text-helper"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {(filters.status !== "all" || filters.query) && (
        <button
          type="button"
          className="min-h-11 text-sm font-medium text-forest underline underline-offset-4"
          onClick={() => {
            filters.setQuery("");
            filters.setStatus("all");
          }}
        >
          Clear filters
        </button>
      )}
    </div>
  );
}
