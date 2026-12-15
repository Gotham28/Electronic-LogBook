import * as React from "react";
import { Link } from "wouter";
import { Check, ChevronRight, ListChecks } from "lucide-react";
import { apiGet } from "@/lib/apiClient";
import { useDepartment } from "@/lib/department-context";
import { isLogCount, readLogbookCompletion, type LogbookCompletion, type MinimumTarget } from "@/lib/logbook-minimums";
import { buildLogbookPath } from "@/lib/logbook-path";
import { overallCompletion, visibleCompletionCategories } from "@/lib/overall-completion";

type MinimumsState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; completion: LogbookCompletion };

export function useLogbookMinimums(studentProfileId: number | undefined, mobile: boolean, demoMode: boolean) {
  const [attempt, retry] = React.useReducer((current: number) => current + 1, 0);
  const [request, setRequest] = React.useState<{ studentProfileId: number | undefined; attempt: number; state: MinimumsState }>();

  React.useEffect(() => {
    if (!mobile) return;
    let active = true;
    const load = async () => {
      let state: MinimumsState;
      try {
        const response = demoMode ? { enrolled: false } : studentProfileId
          ? await apiGet<unknown>(`/api/completion/students/${studentProfileId}`)
          : null;
        state = { kind: "ready", completion: readLogbookCompletion(response) };
      } catch {
        state = { kind: "error" };
      }
      if (active) setRequest({ studentProfileId, attempt, state });
    };
    void load();
    return () => { active = false; };
  }, [studentProfileId, mobile, demoMode, attempt]);

  const state: MinimumsState = request && request.studentProfileId === studentProfileId && request.attempt === attempt
    ? request.state : { kind: "loading" };
  return { state, retry };
}

export function useMinimumsProgress(state: MinimumsState, logs: Record<string, unknown>) {
  const { config, clinicalWorkCategories, procedures } = useDepartment();
  if (state.kind !== "ready") return state;
  const { completion } = state;
  // The catalog is the ordered source for procedure types. Policy snapshots supply the credit and labels.
  const policy = completion.enrolled && completion.configured ? completion : null;
  const targetsById = new Map(policy?.targets.map((target) => [target.procedureTypeId, target]));
  const procedureTargets = procedures
    .map(({ id }) => targetsById.get(id))
    .filter((target) => target !== undefined);
  const requirements = config ? [config.requiredCases, config.requiredProcedures, config.requiredAcademic] : [];
  if (requirements.some((value) => value !== null && !isLogCount(value)) ||
    clinicalWorkCategories.some(({ period, required }) => period === "total" && !isLogCount(required)) ||
    procedureTargets.length !== targetsById.size) {
    return { kind: "error" } as const;
  }
  const categories = visibleCompletionCategories({ ...logs, completion }, config, clinicalWorkCategories);
  const byRoute = new Map(categories
    .filter((category) => category.hasTarget && category.required > 0)
    .map((category) => [category.href, category]));
  const percentage = overallCompletion(categories, completion.enrolled, completion.enrolled && completion.configured);
  return { kind: "ready", byRoute, percentage, procedureTargets } as const;
}

type ProgressState = ReturnType<typeof useMinimumsProgress>;

export function LogbookMinimums({ progress, route, title, onRetry }: {
  progress: ProgressState;
  route?: string;
  title: string;
  onRetry: () => void;
}) {
  if (progress.kind === "loading") return <p className="fp-card fp-logbook-notice" role="status">Loading minimums…</p>;
  if (progress.kind === "error") return (
    <div role="alert" className="fp-card fp-logbook-notice">
      Minimums could not be loaded.
      <button type="button" className="fp-logbook-retry" onClick={onRetry}>Retry</button>
    </div>
  );
  const heading = "Department minimums";
  if (!route) {
    if (progress.percentage === null) return <p className="fp-card fp-logbook-notice">Your HOD has not configured completion targets yet.</p>;
    return (
      <Link href="/progress" className="fp-feature fp-logbook-overview">
        <span>{heading}</span>
        <strong>{progress.percentage}% complete</strong>
        <ChevronRight size={18} aria-hidden="true" />
      </Link>
    );
  }
  const aggregate = progress.byRoute.get(route);
  const targets: MinimumTarget[] = route === "/procedures" && progress.procedureTargets.length
    ? progress.procedureTargets
    : aggregate ? [{
      group: "", name: title, credited: aggregate.verified, required: aggregate.required,
      remaining: Math.max(0, aggregate.required - aggregate.verified),
    }] : [];
  const path = buildLogbookPath(targets);
  return (
    <section className="fp-logbook-minimums" aria-label={heading}>
      <h2 className="fp-section-title">{heading}</h2>
      {path.length === 0 ? <p className="fp-card fp-logbook-notice">No minimums configured for this type.</p> : (
        <ol className="fp-logbook-path" role="list" aria-label="Verified minimum progress">
          {path.map((target, index) => (
            <li key={index} className="fp-logbook-path-step" data-state={target.state}
              aria-current={target.state === "current" ? "step" : undefined}>
              <span className="fp-logbook-node" aria-hidden="true">
                {target.state === "done" ? <Check size={23} strokeWidth={3} /> :
                  target.state === "current" ? <ListChecks size={22} /> : null}
              </span>
              <div className={target.state === "current" ? "fp-feature" : undefined}>
                <strong>{target.name}</strong>
                {target.group && <span>{target.group}</span>}
                <span>{target.credited} / {target.required} verified</span>
                <span className={target.state === "pending" ? "sr-only" : "fp-logbook-step-status"}>
                  {target.state === "done" ? "Met" : target.state === "current" ? "Next" : "Remaining"}
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
      <Link href="/progress" className="fp-logbook-progress-link">View all minimums <ChevronRight size={16} aria-hidden="true" /></Link>
    </section>
  );
}
