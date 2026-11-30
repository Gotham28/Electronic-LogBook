import * as React from "react";
import { apiGet, apiPost } from "@/lib/apiClient";

type Item = { id: number; group: string; name: string; required: number; roles: string[] };
type Catalogue = {
  version: number;
  state: "draft" | "published" | "suspended";
  items: Item[];
  roles: string[];
  saved?: { cohort: string; effectiveFrom: string; schedule?: Record<string, any> };
};

const sections = ["cases", "procedures", "academics", "postings", "assessments", "conferences", "certifications", "appraisals", "thesis"];
const roleNames: Record<string, string> = {
  observed: "Observed",
  assisted: "Assisted",
  performed_under_supervision: "Performed under supervision",
  performed_independently: "Performed independently",
};

function titleCase(value: string) {
  return roleNames[value] ?? value.replaceAll("_", " ");
}

export function CompletionPolicyEditor() {
  const [catalog, setCatalog] = React.useState<Catalogue | null>(null);
  const [enrolled, setEnrolled] = React.useState(false);
  const [cohort, setCohort] = React.useState("");
  const [date, setDate] = React.useState("");
  const [status, notify] = React.useState("");
  const [error, setError] = React.useState("");
  const [busy, lock] = React.useState(false);
  const [monthlyEnabled, setMonthlyEnabled] = React.useState(false);
  const [startMonth, setStartMonth] = React.useState("");
  const [endMonth, setEndMonth] = React.useState("");
  const [coverage, setCoverage] = React.useState<string[]>([]);
  const [mandatory, setMandatory] = React.useState<string[]>([]);
  const [emptyRule, setEmptyRule] = React.useState("");
  const [confirmed, setConfirmed] = React.useState(false);
  const [allowCorrection, setAllowCorrection] = React.useState(false);
  const [exceptions, setExceptions] = React.useState("");
  const [retry, reload] = React.useReducer((n) => n + 1, 0);

  React.useEffect(() => {
    let current = true;
    setCatalog(null);
    setEnrolled(false);
    setError("");
    apiGet("/api/completion/policy").then(async (policy) => {
      if (!current) return;
      setEnrolled(Boolean(policy.enrolled));
      if (!policy.enrolled) return;
      const result = await apiGet("/api/completion/catalogue");
      if (!current) return;
      setCatalog(result);
      setCohort(result.saved?.cohort ?? "");
      setDate(result.saved?.effectiveFrom ?? "");
      const schedule = result.saved?.schedule;
      setMonthlyEnabled(Boolean(schedule?.startMonth));
      setStartMonth(schedule?.startMonth ?? "");
      setEndMonth(schedule?.endMonth ?? "");
      setCoverage(schedule?.coverage ?? []);
      setMandatory(schedule?.mandatoryEvidence ?? []);
      setEmptyRule(schedule?.emptyMonths ?? "");
      setExceptions((schedule?.exemptMonths ?? []).join(", "));
      setAllowCorrection(schedule?.allowRoleCorrection === true);
      setConfirmed(false);
    }).catch(() => {
      if (current) setError("Could not load the department policy. Retry before making changes.");
    });
    return () => { current = false; };
  }, [retry]);

  function edit(id: number, patch: Partial<Item>) {
    setCatalog((current) => current && ({ ...current, items: current.items.map((item) => item.id === id ? { ...item, ...patch } : item) }));
  }

  function toggleSection(section: string, selected: boolean) {
    setCoverage((current) => selected ? [...current, section] : current.filter((item) => item !== section));
    if (!selected) setMandatory((current) => current.filter((item) => item !== section));
  }

  async function publish(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!catalog || busy) return;
    if (!catalog.items.some((item) => item.required > 0)) {
      setError("Set a positive target count for at least one procedure before publishing.");
      return;
    }
    if (catalog.items.some((item) => item.required > 0 && item.roles.length === 0)) {
      setError("Choose which faculty-confirmed experience levels count for every procedure with a target.");
      return;
    }
    if (monthlyEnabled && (!confirmed || !coverage.length)) {
      setError("Select the approved review coverage and confirm the institution-approved rules.");
      return;
    }
    if (!window.confirm(`Publish procedure targets for cohort ${cohort}? Students in this department and cohort will use these targets after publishing.`)) return;

    setError("");
    lock(true);
    try {
      await apiPost("/api/completion/policy", {
        expectedVersion: catalog.version,
        resume: catalog.state === "suspended",
        cohort,
        effectiveFrom: date,
        ...(monthlyEnabled ? { schedule: {
          startMonth, endMonth, coverage, mandatoryEvidence: mandatory,
          timezone: "Asia/Kolkata", monthlySigner: "assigned_mentor", finalSigner: "department_hod",
          emptyMonths: emptyRule, allowRoleCorrection: allowCorrection,
          exemptMonths: exceptions.split(",").map((value) => value.trim()).filter(Boolean),
        } } : {}),
        targets: catalog.items.map(({ id, required, roles }) => ({ id, required, roles })),
      });
      notify(`Published policy for cohort ${cohort}.`);
      reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not publish the policy.");
    } finally {
      lock(false);
    }
  }

  async function pauseReviews() {
    if (!catalog || busy || catalog.state !== "published") return;
    if (!window.confirm("Pause new monthly and final review decisions for this department? This does not cancel setup or delete policy history.")) return;
    lock(true);
    setError("");
    try {
      await apiPost(`/api/completion/policy/${catalog.version}/suspend`, {});
      notify("Reviews paused. Policy history is retained.");
      reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not pause reviews.");
    } finally {
      lock(false);
    }
  }

  if (error && !catalog) return <div className="rounded-xl border border-status-border bg-status/30 p-4 text-sm" role="alert">{error} <button className="ml-2 underline" onClick={reload}>Retry</button></div>;
  if (!enrolled || !catalog) return null;

  const grouped = catalog.items.reduce<Record<string, Item[]>>((groups, item) => {
    (groups[item.group] ??= []).push(item);
    return groups;
  }, {});
  const positiveTargets = catalog.items.filter((item) => item.required > 0).length;
  const totalTargetCount = catalog.items.reduce((sum, item) => sum + item.required, 0);
  const isDraft = catalog.state === "draft";

  return (
    <section className="mb-6 overflow-hidden rounded-2xl border border-line-soft bg-white shadow-sm" aria-labelledby="completion-policy-title">
      <header className="border-b border-line-soft bg-mist px-5 py-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-forest">Department setup</p>
            <h2 id="completion-policy-title" className="mt-1 text-xl font-semibold text-ink">Procedure targets and review settings</h2>
            <p className="mt-1 text-sm text-helper">Version {catalog.version} · {isDraft ? "Draft — not used for student progress" : catalog.state === "published" ? "Published" : "Paused"}</p>
          </div>
          {catalog.state === "published" && <button type="button" disabled={busy} onClick={pauseReviews} className="rounded-lg border border-line-soft bg-white px-3 py-2 text-sm font-medium text-ink hover:bg-mist disabled:opacity-50">Pause reviews</button>}
        </div>
      </header>

      <div className="space-y-5 p-5 sm:p-6">
        <div className="rounded-xl border border-cobalt-border bg-cobalt-soft/40 p-4 text-sm text-ink">
          <h3 className="font-semibold">What does “credit” mean here?</h3>
          <p className="mt-1">Credit is a count toward a procedure target; it is not money, marks, or a separate qualification. A resident logs a procedure. Faculty review it. If the faculty-confirmed experience level is one you select below, that entry counts toward that procedure’s target. Pending or rejected entries do not count as completed.</p>
          <p className="mt-2"><strong>Example:</strong> a target of 10 means the resident needs 10 qualifying, faculty-verified entries of that procedure. A target of 0 records exposure but does not add progress toward a required count.</p>
        </div>

        {isDraft && <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950" role="status">
          <strong>This draft is not active.</strong> Students do not get these new per-procedure targets until an HOD publishes a policy for their cohort. Case and academic requirements remain in the existing settings below. Admin can cancel this unused draft before publishing.
        </div>}
        {error && <p role="alert" className="rounded-lg bg-status/40 p-3 text-sm text-status-foreground">{error}</p>}
        {status && <p role="status" className="rounded-lg bg-mist p-3 text-sm text-forest">{status}</p>}

        <form className="space-y-5" onSubmit={(event) => void publish(event)}>
          <div className="grid gap-4 rounded-xl border border-line-soft p-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-ink">Resident cohort / batch
              <input required value={cohort} onChange={(event) => setCohort(event.target.value)} className="mt-1 block w-full rounded-lg border border-line-soft px-3 py-2" placeholder="Use the approved batch label" />
              <span className="mt-1 block text-xs font-normal text-helper">Only residents in this cohort use this policy.</span>
            </label>
            <label className="block text-sm font-medium text-ink">Policy effective date
              <input required type="date" value={date} onChange={(event) => setDate(event.target.value)} className="mt-1 block w-full rounded-lg border border-line-soft px-3 py-2" />
              <span className="mt-1 block text-xs font-normal text-helper">Use the date approved by the institution.</span>
            </label>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-2">
            <div><h3 className="font-semibold text-ink">Procedure targets</h3><p className="text-sm text-helper">Set the required number and which faculty-confirmed levels count for each procedure.</p></div>
            <p className="text-sm font-medium text-forest">{positiveTargets} procedures with targets · {totalTargetCount} total target entries</p>
          </div>

          <div className="space-y-3">
            {Object.entries(grouped).map(([group, items]) => (
              <details key={group} open className="rounded-xl border border-line-soft">
                <summary className="cursor-pointer rounded-xl bg-mist px-4 py-3 font-semibold text-ink">{group} <span className="font-normal text-helper">({items.length})</span></summary>
                <div className="divide-y divide-line-soft px-4">
                  {items.map((item) => (
                    <fieldset key={item.id} className="grid gap-3 py-4 md:grid-cols-[minmax(12rem,1fr)_10rem_minmax(18rem,2fr)] md:items-start">
                      <legend className="sr-only">{group}: {item.name}</legend>
                      <div><p className="font-medium text-ink">{item.name}</p><p className="text-xs text-helper">Procedure in the department catalogue</p></div>
                      <label className="block text-sm font-medium text-ink">Required count
                        <input type="number" min="0" step="1" value={item.required} onChange={(event) => edit(item.id, { required: Number(event.target.value) })} className="mt-1 block w-full rounded-lg border border-line-soft px-3 py-2" />
                        <span className="mt-1 block text-xs font-normal text-helper">0 = exposure only</span>
                      </label>
                      {item.required > 0 ? (
                        <fieldset>
                          <legend className="text-sm font-medium text-ink">Which verified experience levels count?</legend>
                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                            {catalog.roles.map((role) => <label key={role} className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" checked={item.roles.includes(role)} onChange={(event) => edit(item.id, { roles: event.target.checked ? [...item.roles, role] : item.roles.filter((value) => value !== role) })} />{titleCase(role)}</label>)}
                          </div>
                        </fieldset>
                      ) : <p className="pt-1 text-sm text-helper">Exposure is recorded, but this procedure has no required-count target.</p>}
                    </fieldset>
                  ))}
                </div>
              </details>
            ))}
          </div>

          <fieldset className="space-y-4 rounded-xl border border-line-soft p-4">
            <legend className="px-1 font-semibold text-ink">Monthly guide reviews and final HOD review</legend>
            <p className="text-sm text-helper">Optional. If enabled, the assigned guide reviews closed months and the HOD makes the final department decision. This does not replace individual faculty review of each log entry.</p>
            <label className="flex items-start gap-2 text-sm text-ink"><input type="checkbox" checked={monthlyEnabled} onChange={(event) => setMonthlyEnabled(event.target.checked)} className="mt-1" />Configure monthly and final review</label>
            {monthlyEnabled && <div className="space-y-4 rounded-lg bg-mist p-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-medium text-ink">First month
                  <input required type="month" value={startMonth} onChange={(event) => setStartMonth(event.target.value)} className="mt-1 block w-full rounded-lg border border-line-soft bg-white px-3 py-2" />
                </label>
                <label className="block text-sm font-medium text-ink">Last month
                  <input required type="month" min={startMonth} value={endMonth} onChange={(event) => setEndMonth(event.target.value)} className="mt-1 block w-full rounded-lg border border-line-soft bg-white px-3 py-2" />
                </label>
              </div>
              <label className="block text-sm font-medium text-ink">Months to exclude <span className="font-normal text-helper">(optional, YYYY-MM, separated by commas)</span>
                <input value={exceptions} onChange={(event) => setExceptions(event.target.value)} className="mt-1 block w-full rounded-lg border border-line-soft bg-white px-3 py-2" placeholder="e.g. 2026-12, 2027-01" />
              </label>
              <label className="block text-sm font-medium text-ink">If a month has no entries
                <select required value={emptyRule} onChange={(event) => setEmptyRule(event.target.value)} className="mt-1 block w-full rounded-lg border border-line-soft bg-white px-3 py-2">
                  <option value="">Choose the approved rule</option><option value="allow_review">Allow the guide to review an empty month</option><option value="require_entries">Require entries before review</option>
                </select>
              </label>
              <div><p className="text-sm font-medium text-ink">Sections the guide reviews</p><p className="text-xs text-helper">Mark a section as mandatory final evidence only if the institution requires it.</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {sections.map((section) => <div key={section} className="rounded-lg border border-line-soft bg-white p-3">
                    <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" checked={coverage.includes(section)} onChange={(event) => toggleSection(section, event.target.checked)} />Review {titleCase(section)}</label>
                    {coverage.includes(section) && <label className="ml-6 mt-2 flex items-center gap-2 text-xs text-helper"><input type="checkbox" checked={mandatory.includes(section)} onChange={(event) => setMandatory((current) => event.target.checked ? [...current, section] : current.filter((value) => value !== section))} />Required for final HOD decision</label>}
                  </div>)}
                </div>
              </div>
              <label className="flex items-start gap-2 text-sm text-ink"><input type="checkbox" checked={allowCorrection} onChange={(event) => setAllowCorrection(event.target.checked)} className="mt-1" />Allow the authorised faculty reviewer to confirm a corrected experience level on eligible older entries.</label>
              <label className="flex items-start gap-2 text-sm text-ink"><input required type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1" />The college has approved this review scope, calendar, assigned-guide monthly role and HOD final role.</label>
            </div>}
          </fieldset>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line-soft pt-4">
            <span className="mr-auto text-xs text-helper">Publishing applies these settings to the selected cohort in this department.</span>
            <button type="submit" disabled={busy || (monthlyEnabled && (!confirmed || !coverage.length))} className="rounded-lg bg-forest px-4 py-2.5 text-sm font-semibold text-white hover:bg-deep disabled:cursor-not-allowed disabled:opacity-50">
              {busy ? "Saving..." : catalog.state === "suspended" ? "Publish corrected policy and resume" : isDraft ? "Publish approved policy" : "Publish new policy version"}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
