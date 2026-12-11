import * as React from "react";
import { CopyPlus } from "lucide-react";
import type { MobileAddLogOption } from "@/components/layout/MobileBottomNav";
import { useCurrentUser } from "@/hooks/use-current-user";
import { apiGet } from "@/lib/apiClient";
import { useDepartment } from "@/lib/department-context";
import { recentRelogItems, type RelogLogs, type RelogType, type RelogValues } from "@/lib/quick-relog";

/** "Recent" in the student (+) sheet: log one of the latest kinds of entry again. */
export function RecentRelogList({ options, onSelect }: {
  options: MobileAddLogOption[];
  onSelect: (option: MobileAddLogOption, type: RelogType, values: RelogValues) => void;
}) {
  const user = useCurrentUser();
  const department = useDepartment();
  const studentProfileId = user?.studentProfileId;
  const departmentId = user?.departmentId;
  const [data, setData] = React.useState<{ logs: RelogLogs; facultyIds: number[] } | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    let active = true;
    setData(null);
    setFailed(false);
    if (!studentProfileId || !departmentId) {
      setFailed(true);
      return;
    }
    Promise.all([
      apiGet<RelogLogs>(`/api/students/${studentProfileId}/logs`),
      apiGet<Array<{ id: number }>>(`/api/departments/${departmentId}/professors`),
    ]).then(([logs, professors]) => {
      if (!Array.isArray(logs?.caseLogs) || !Array.isArray(professors)) throw new Error("Invalid response");
      if (active) setData({ logs, facultyIds: professors.map((person) => person.id) });
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [studentProfileId, departmentId, attempt]);

  if (failed) {
    return (
      <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-border bg-status px-3 py-2 text-sm text-status-foreground">
        <span>Recent entries could not be loaded.</span>
        <button type="button" className="min-h-11 px-2 font-semibold underline" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
      </div>
    );
  }
  if (!data) return <p role="status" className="mb-3 px-3 text-sm text-helper">Loading recent entries…</p>;

  const items = recentRelogItems(data.logs, { ...department, facultyIds: data.facultyIds }, options);
  if (!items.length) return null;

  return (
    <section aria-labelledby="recent-relog-heading" className="mb-3 border-b border-line-soft pb-3">
      <h3 id="recent-relog-heading" className="px-3 text-xs font-semibold uppercase tracking-[0.12em] text-helper">Recent</h3>
      <ul className="mt-1 space-y-1">
        {items.map((item) => (
          <li key={item.key}>
            <button
              type="button"
              onClick={() => onSelect(item.option, item.type, item.values)}
              className="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium text-ink hover:bg-mist"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-mist text-forest">
                <item.option.icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block break-words">{item.detail}</span>
                <span className="block text-xs text-helper">{item.option.label}</span>
              </span>
              <CopyPlus className="h-4 w-4 shrink-0 text-helper" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
