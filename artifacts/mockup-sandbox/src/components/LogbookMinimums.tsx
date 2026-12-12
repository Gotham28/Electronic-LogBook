import * as React from "react";
import { Link } from "wouter";
import { ChevronRight } from "lucide-react";
import { apiGet } from "@/lib/apiClient";
import { isDemoMode } from "@/lib/session";
import { useIsMobile } from "@/hooks/use-mobile";
import { useDepartment } from "@/lib/department-context";
import { overallCompletion, visibleCompletionCategories } from "@/lib/overall-completion";

export function LogbookMinimums({ studentProfileId, logs }: { studentProfileId?: number; logs: Record<string, any> }) {
  const mobile = useIsMobile();
  const { config, clinicalWorkCategories } = useDepartment();
  const [completion, setCompletion] = React.useState<any>(null);
  const [error, setError] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const load = React.useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const data = isDemoMode() ? { enrolled: false } : studentProfileId
        ? await apiGet<any>(`/api/completion/students/${studentProfileId}`)
        : null;
      if (!data || typeof data.enrolled !== "boolean") throw new Error("Invalid response");
      setCompletion(data);
    } catch {
      setCompletion(null);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [studentProfileId]);
  React.useEffect(() => { if (mobile) void load(); }, [mobile, load]);
  if (!mobile) return null;
  if (loading) return <p className="max-md:px-1 text-xs text-helper" role="status">Loading minimums…</p>;
  if (error) return <div role="alert" className="rounded-[20px] bg-sage/60 p-4 text-sm text-forest">Minimums could not be loaded. <button className="ml-2 underline" onClick={() => void load()}>Retry</button></div>;

  const categories = visibleCompletionCategories({ ...logs, completion }, config, clinicalWorkCategories);
  const percentage = overallCompletion(categories, !!completion?.enrolled, completion?.configured);
  if (percentage === null) return <p className="rounded-[20px] bg-sage/60 p-4 text-sm text-forest">Your HOD has not configured completion targets yet.</p>;
  return (
    <Link href="/progress" aria-label={`Minimums, ${percentage}% complete`} className="flex min-h-[68px] items-center gap-3 rounded-[20px] bg-sage/60 px-4 py-3 text-forest">
      <span className="min-w-0 flex-1">
        <span className="mb-2 flex items-center text-sm"><span className="font-semibold">Minimums · {percentage}%</span></span>
        <span className="block h-1.5 overflow-hidden rounded-full bg-white/70"><span className="block h-full rounded-full bg-forest" style={{ width: `${percentage}%` }} /></span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
    </Link>
  );
}
