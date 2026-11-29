import * as React from "react";
import { apiGet, apiPost } from "@/lib/apiClient";

type View = {
  coverage?: string[];
  evidenceOptions?: Record<string, string[]>;
  configured: boolean;
  status: string;
  month?: string;
  preview: string;
  canSign: boolean;
  guideName?: string | null;
  gaps?: string[];
  months?: { month: string; status: string; signerName?: string | null }[];
  version?: number;
  progress?: { targets?: { targetKey: string; name: string; credited: number; required: number; remaining: number }[] };
  members?: { section: string; id: string; revision: number; activity: string | null; created: string | null }[];
  history?: { id: number; outcome: string; signerId: number; signerName?: string | null; decidedAt: string; policyVersionId: number; issues: string[]; references?: Record<string, string> }[];
};

export function LogbookReview({ studentId }: { studentId: number }) {
  const [period, select] = React.useState("final");
  const [refresh, reload] = React.useReducer((n) => n + 1, 0);
  const [result, set] = React.useState<{ key: string; value: View } | null>(null);
  const [error, fail] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [refs, setRefs] = React.useState<Record<string, string>>({});
  const [issue, mark] = React.useState(false);
  const key = studentId + "/" + period;
  const path = "/api/completion/students/" + studentId + "/reviews/" + period;

  React.useEffect(() => {
    let current = true;
    set(null);
    fail("");
    mark(false);
    setRefs({});
    apiGet(path).then((value) => {
      if (current) set({ key, value });
    }).catch(() => {
      if (current) fail("Could not load this review.");
    });
    return () => { current = false; };
  }, [key, path, refresh]);

  const view = result?.key === key ? result.value : null;
  const requestKey = React.useRef<{ signature: string; id: string } | undefined>(undefined);

  async function sign(outcome: string) {
    if (!view || busy) return;
    const body = {
      outcome,
      ...(period === "final" ? { references: refs } : {}),
      expectedToken: view.preview,
      issues: issue ? ["correction_required"] : [],
    };
    const signature = JSON.stringify([path, body]);
    if (requestKey.current?.signature !== signature) requestKey.current = { signature, id: crypto.randomUUID() };
    setBusy(true);
    try {
      await apiPost(path, { ...body, requestKey: requestKey.current.id });
      reload();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Could not save review");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border p-4 space-y-3">
      <h3 className="font-semibold">{period === "final" ? "Logbook completion review" : "Guide review - " + period}</h3>
      {error && <p role="alert">{error} <button onClick={reload}>Reload</button></p>}
      {period !== "final" && <button onClick={() => select("final")}>All months</button>}
      {view && <>
        <p>{view.status}</p>
        <p>Assigned guide: {view.guideName || "None assigned"}</p>
        {view.gaps?.map((gap) => <p key={gap}>{gap}</p>)}
        {view.version && <p>Policy version {view.version}</p>}
        {view.progress?.targets?.map((target) => <p key={target.targetKey}>{target.name}: {target.credited} of {target.required} credited, {target.remaining} outstanding</p>)}
        {view.months?.map((month) => (
          <button className="mr-3 underline" key={month.month} onClick={() => select(month.month)}>
            {month.month} - {month.status}{month.signerName ? " - reviewed by " + month.signerName : ""}
          </button>
        ))}
        {view.coverage && <p>Sections covered: {view.coverage.join(", ")}</p>}
        {view.members?.map((member) => (
          <p key={member.section + member.id}>
            {member.section} - record {member.id} - {member.activity ?? "Undated"}
            {member.created && <> - Recorded {member.created.slice(0, 10)}</>}
          </p>
        ))}
        {view.history?.map((entry) => (
          <p key={entry.id}>
            {entry.outcome} - {entry.signerName || "Reviewer"} - {new Date(entry.decidedAt).toLocaleString()}
            {entry.issues?.length > 0 && <> - {entry.issues.map((item) => item.replaceAll("_", " ")).join(", ")}</>}
            {entry.references && Object.entries(entry.references).map(([section, id]) => <span key={section}> - {section} record {id}</span>)}
          </p>
        ))}
        {view.canSign && Object.entries(view.evidenceOptions ?? {}).map(([section, ids]) => (
          <label className="block" key={section}>
            Reviewed {section} evidence
            <select value={refs[section] ?? ""} onChange={(event) => setRefs({ ...refs, [section]: event.target.value })}>
              <option value="">Select the reviewed record</option>
              {ids.map((id) => <option key={id}>{id}</option>)}
            </select>
          </label>
        ))}
        {view.canSign && <div className="space-x-3">
          <label><input type="checkbox" checked={issue} onChange={(event) => mark(event.target.checked)} /> Correction required</label>
          <button disabled={busy || !issue} onClick={() => sign("changes_requested")}>Request changes</button>
          <button
            disabled={busy || !!view.gaps?.length || issue || Object.keys(view.evidenceOptions ?? {}).some((section) => !refs[section])}
            onClick={() => sign(period === "final" ? "approved" : "reviewed")}
          >
            {period === "final" ? "Approve completion" : "Mark month reviewed"}
          </button>
        </div>}
      </>}
    </section>
  );
}