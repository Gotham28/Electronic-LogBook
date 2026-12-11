import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import {
  CheckCircle2,
  XCircle,
  Trash2,
  Pencil,
} from "lucide-react";
import { apiPatch, apiPost, apiDelete } from "@/lib/apiClient";

// ── PostingReviewForm ───────────────────────────────────────────────────────────

export function PostingReviewForm({ posting, studentId, busy, onDone }: {
  posting: any; studentId: number; busy: boolean; onDone: () => void;
}) {
  const [remarks, setRemarks] = React.useState(posting.facultyRemarks ?? "");
  const [submitting, setSubmitting] = React.useState(false);

  async function submit(status: "verified" | "rejected") {
    setSubmitting(true);
    try {
      await apiPatch(`/api/students/${studentId}/postings/${posting.id}/review`, { status, remarks: remarks || undefined });
      toast.success(status === "verified" ? "Posting verified" : "Posting rejected");
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Failed to save review");
    } finally { setSubmitting(false); }
  }

  if (posting.status !== "pending") return null;

  return (
    <div className="mt-3 border-t border-line-soft pt-3 space-y-2">
      <Textarea
        placeholder="Optional remarks for the student…"
        className="text-xs min-h-[60px]"
        value={remarks}
        onChange={(e) => setRemarks(e.target.value)}
        maxLength={4000}
      />
      <div className="flex gap-2">
        <Button size="sm" className="bg-forest hover:bg-deep text-white text-xs gap-1.5" disabled={submitting || busy} onClick={() => submit("verified")}>
          <CheckCircle2 className="h-3.5 w-3.5" /> Verify
        </Button>
        <Button size="sm" variant="outline" className="border-status-border text-status-foreground hover:bg-status text-xs gap-1.5" disabled={submitting || busy} onClick={() => submit("rejected")}>
          <XCircle className="h-3.5 w-3.5" /> Reject
        </Button>
      </div>
    </div>
  );
}

// ── ThesisReviewForm ────────────────────────────────────────────────────────────

export function ThesisReviewForm({ thesis, studentId, busy, onDone }: {
  thesis: any; studentId: number; busy: boolean; onDone: () => void;
}) {
  const [protocolStatus, setProtocolStatus] = React.useState(thesis.protocolStatus ?? "pending");
  const [midTermStatus, setMidTermStatus] = React.useState(thesis.midTermStatus ?? "pending");
  const [finalStatus, setFinalStatus] = React.useState(thesis.finalSubmissionStatus ?? "pending");
  const [remarks, setRemarks] = React.useState(thesis.facultyRemarks ?? "");
  const [submitting, setSubmitting] = React.useState(false);

  async function submit() {
    setSubmitting(true);
    try {
      await apiPatch(`/api/students/${studentId}/thesis/review`, {
        protocolStatus, midTermStatus, finalSubmissionStatus: finalStatus,
        remarks: remarks || undefined,
      });
      toast.success("Thesis milestones updated");
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Failed to save review");
    } finally { setSubmitting(false); }
  }

  const statusOpts = ["pending", "submitted", "approved"] as const;

  return (
    <div className="rounded-xl border border-line-soft bg-mist p-4 space-y-3">
      <p className="text-xs font-semibold text-ink">Update milestone statuses</p>
      <div className="grid grid-cols-3 gap-3">
        {([["Protocol", protocolStatus, setProtocolStatus], ["Mid-Term", midTermStatus, setMidTermStatus], ["Final Submission", finalStatus, setFinalStatus]] as const).map(([label, val, setter]) => (
          <div key={label}>
            <label className="text-[10px] font-semibold text-helper uppercase">{label}</label>
            <select className="mt-1 w-full rounded-md border border-input bg-white px-2 py-1 text-xs" value={val} onChange={(e) => (setter as any)(e.target.value)}>
              {statusOpts.map((o) => <option key={o} value={o}>{o.charAt(0).toUpperCase() + o.slice(1)}</option>)}
            </select>
          </div>
        ))}
      </div>
      <Textarea
        placeholder="Optional remarks for the student…"
        className="text-xs min-h-[60px]"
        value={remarks}
        onChange={(e) => setRemarks(e.target.value)}
        maxLength={4000}
      />
      <Button size="sm" className="bg-forest hover:bg-deep text-white text-xs gap-1.5" disabled={submitting || busy} onClick={submit}>
        <CheckCircle2 className="h-3.5 w-3.5" /> Save milestone update
      </Button>
    </div>
  );
}

// ── CertReviewForm ─────────────────────────────────────────────────────────────

export function CertReviewForm({ cert, studentId, busy, onDone }: {
  cert: any; studentId: number; busy: boolean; onDone: () => void;
}) {
  const [remarks, setRemarks] = React.useState(cert.facultyRemarks ?? "");
  const [submitting, setSubmitting] = React.useState(false);

  async function submit(status: "verified" | "rejected") {
    setSubmitting(true);
    try {
      await apiPatch(`/api/students/${studentId}/certifications/${cert.id}/review`, { status, remarks: remarks || undefined });
      toast.success(status === "verified" ? "Certification verified" : "Certification rejected");
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Failed to save review");
    } finally { setSubmitting(false); }
  }

  if (cert.status !== "pending") return null;

  return (
    <div className="mt-3 border-t border-line-soft pt-3 space-y-2">
      <Textarea
        placeholder="Optional remarks for the student…"
        className="text-xs min-h-[60px]"
        value={remarks}
        onChange={(e) => setRemarks(e.target.value)}
        maxLength={4000}
      />
      <div className="flex gap-2">
        <Button size="sm" className="bg-forest hover:bg-deep text-white text-xs gap-1.5" disabled={submitting || busy} onClick={() => submit("verified")}>
          <CheckCircle2 className="h-3.5 w-3.5" /> Verify
        </Button>
        <Button size="sm" variant="outline" className="border-status-border text-status-foreground hover:bg-status text-xs gap-1.5" disabled={submitting || busy} onClick={() => submit("rejected")}>
          <XCircle className="h-3.5 w-3.5" /> Reject
        </Button>
      </div>
    </div>
  );
}

// ── AwardReviewForm ────────────────────────────────────────────────────────────

export function AwardReviewForm({ award, studentId, busy, onDone }: {
  award: any; studentId: number; busy: boolean; onDone: () => void;
}) {
  const [remarks, setRemarks] = React.useState(award.facultyRemarks ?? "");
  const [submitting, setSubmitting] = React.useState(false);

  async function submit(status: "verified" | "rejected") {
    setSubmitting(true);
    try {
      await apiPatch(`/api/students/${studentId}/awards/${award.id}/review`, { status, remarks: remarks || undefined });
      toast.success(status === "verified" ? "Award verified" : "Award rejected");
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Failed to save review");
    } finally { setSubmitting(false); }
  }

  if (award.status !== "pending") return null;

  return (
    <div className="mt-3 border-t border-line-soft pt-3 space-y-2">
      <Textarea
        placeholder="Optional remarks for the student…"
        className="text-xs min-h-[60px]"
        value={remarks}
        onChange={(e) => setRemarks(e.target.value)}
        maxLength={4000}
      />
      <div className="flex gap-2">
        <Button size="sm" className="bg-forest hover:bg-deep text-white text-xs gap-1.5" disabled={submitting || busy} onClick={() => submit("verified")}>
          <CheckCircle2 className="h-3.5 w-3.5" /> Verify
        </Button>
        <Button size="sm" variant="outline" className="border-status-border text-status-foreground hover:bg-status text-xs gap-1.5" disabled={submitting || busy} onClick={() => submit("rejected")}>
          <XCircle className="h-3.5 w-3.5" /> Reject
        </Button>
      </div>
    </div>
  );
}

// ── AssessmentEditForm ─────────────────────────────────────────────────────────────

export function AssessmentEditForm({ assessment, studentId, busy, onDone }: {
  assessment: any; studentId: number; busy: boolean; onDone: () => void;
}) {
  const [examName, setExamName] = React.useState(assessment.examName || "");
  const [marks, setMarks] = React.useState(String(assessment.marks ?? ""));
  const [submitting, setSubmitting] = React.useState(false);
  const [editing, setEditing] = React.useState(false);

  async function submit() {
    if (!examName || marks === "") return;
    setSubmitting(true);
    try {
      await apiPatch(`/api/students/${studentId}/assessments/${assessment.id}`, { 
        examName, 
        marks: parseInt(marks, 10)
      });
      toast.success("Assessment updated");
      setEditing(false);
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Failed to update assessment");
    } finally { setSubmitting(false); }
  }

  async function handleDelete() {
    if (!window.confirm("Are you sure you want to completely remove this assessment?")) return;
    setSubmitting(true);
    try {
      await apiDelete(`/api/students/${studentId}/assessments/${assessment.id}`);
      toast.success("Assessment removed");
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Failed to remove assessment");
      setSubmitting(false);
    }
  }

  if (!editing) {
    return (
      <div className="flex items-center gap-1 mt-3 border-t border-line-soft pt-3">
        <Button variant="ghost" size="sm" className="h-7 text-xs text-forest hover:text-forest hover:bg-mist gap-1.5 px-2" onClick={() => setEditing(true)}>
          <Pencil className="h-3.5 w-3.5" /> Edit Score
        </Button>
        <Button variant="ghost" size="sm" className="h-7 text-xs text-status-foreground hover:text-status-foreground hover:bg-status gap-1.5 px-2" disabled={submitting || busy} onClick={handleDelete}>
          <Trash2 className="h-3.5 w-3.5" /> Remove
        </Button>
      </div>
    );
  }

  return (
    <div className="mt-3 border-t border-line-soft pt-3 space-y-3 bg-mist -mx-4 px-4 pb-1 rounded-b-xl">
      <div className="grid grid-cols-[1fr_80px] gap-2">
        <Input 
          value={examName} 
          onChange={(e) => setExamName(e.target.value)} 
          placeholder="Exam Name" 
          className="text-xs h-8 bg-white" 
        />
        <Input 
          type="number"
          value={marks} 
          onChange={(e) => setMarks(e.target.value)} 
          placeholder="Marks" 
          className="text-xs h-8 bg-white text-center" 
          min="0" max="100"
        />
      </div>
      <div className="flex items-center gap-2 pb-2">
        <Button size="sm" className="bg-forest hover:bg-deep text-white text-xs gap-1.5 h-7 px-4" disabled={submitting || busy || !examName || marks === ""} onClick={submit}>
          Save Changes
        </Button>
        <Button size="sm" variant="ghost" className="text-helper text-xs h-7" disabled={submitting || busy} onClick={() => {
          setEditing(false);
          setExamName(assessment.examName || "");
          setMarks(String(assessment.marks ?? ""));
        }}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

// ── ProcedureLogReviewForm ─────────────────────────────────────────────────────────

export function ProcedureLogReviewForm({
  correction, reviewedAt, pilot, policyLoaded, logId,
  studentId,
  competencyLevels,
  procedureExperience,
  initialCompetency,
  onDone,
}: {
  correction?:boolean; reviewedAt?:string|null; pilot?: boolean; policyLoaded: boolean; logId: number;
  studentId: number;
  competencyLevels: any[];
  procedureExperience: boolean;
  initialCompetency?: string;
  onDone: () => void;
}) {
  const [remarks, setRemarks] = React.useState("");
  const defaultCompetency = React.useMemo(() => {
    if (pilot) return "";
    if (initialCompetency && competencyLevels?.some((c) => c.value === initialCompetency)) {
      return initialCompetency;
    }
    return competencyLevels?.[0]?.value || "";
  }, [initialCompetency, competencyLevels,pilot]);
  const [competencyOverride, setCompetencyOverride] = React.useState(defaultCompetency);
  React.useEffect(() => {
    setCompetencyOverride(defaultCompetency);
  }, [defaultCompetency,logId]);
  const [submitting, setSubmitting] = React.useState(false);

  async function submit(status: "verified" | "rejected") {
    if(status==="verified" && (!policyLoaded || (pilot && !competencyOverride))) {toast.error("Confirm the role performed");return;}
    setSubmitting(true);
    try {
      if(correction){
        if(status!=="verified")throw new Error("Only the confirmed role can be corrected.");
        await apiPost("/api/completion/procedures/"+logId+"/confirm-role",{role:competencyOverride,expectedReviewedAt:reviewedAt??null});
      } else await apiPatch(`/api/logs/procedure/${logId}/review`, {
        status,
        comments: remarks || undefined,
        ...(procedureExperience && competencyOverride ? { facultyVerifiedLevel: competencyOverride } : {}),
      });
      toast.success(status === "verified" ? "Procedure log verified" : "Revision requested for procedure log");
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Failed to save review");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mt-4 border-t border-line-soft pt-4 space-y-3 bg-mist p-4 rounded-xl border">
      <h5 className="text-xs font-bold uppercase tracking-wide text-forest">Faculty Evaluation</h5>

      {procedureExperience && competencyLevels && competencyLevels.length > 0 && (
        <div className="space-y-1.5 max-w-sm">
          <label className="text-xs font-semibold text-ink">Verified Competency Level</label>
          <Select value={competencyOverride} onValueChange={setCompetencyOverride}>
            <SelectTrigger className="text-xs h-8 bg-white">
              <SelectValue placeholder="Select competency level" />
            </SelectTrigger>
            <SelectContent>
              {competencyLevels.map((c) => (
                <SelectItem key={c.id || c.value} value={c.value}>{c.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="space-y-1.5">
        <label className="text-xs font-semibold text-ink">Faculty Remarks</label>
        <Textarea
          rows={2}
          placeholder="Add constructive feedback or remarks for the student..."
          className="text-xs bg-white min-h-[60px]"
          value={remarks}
          onChange={(e) => setRemarks(e.target.value)}
          maxLength={4000}
        />
      </div>

      <div className="flex items-center gap-2 pt-1">
        <Button
          size="sm"
          className="bg-forest hover:bg-deep text-white text-xs gap-1.5 font-semibold"
          disabled={submitting}
          onClick={() => submit("verified")}
        >
          <CheckCircle2 className="h-4 w-4" /> Verify Procedure
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="border-status-border text-status-foreground hover:bg-status text-xs gap-1.5 font-semibold"
          disabled={submitting}
          onClick={() => submit("rejected")}
        >
          <XCircle className="h-4 w-4" /> Request Revision
        </Button>
      </div>
    </div>
  );
}
