import * as React from "react";
import { formatLogbookDate } from "@/lib/logbook-config";
import { getCaseMedicalSummary } from "@/lib/case-medical-summary";
import { LogCustomFieldValues } from "@/components/LogCustomFields";
import type { LogCustomFieldDefinition } from "@/lib/log-custom-fields";
import { isPsychiatryShortCase } from "@workspace/api-zod";

export type CaseLogDetailRecord = {
  date: string;
  attemptNumber?: number | null;
  patientUhid?: string | null;
  patientAge: string;
  patientGender: string;
  category?: string | null;
  chiefComplaints?: string | null;
  history?: string | null;
  examination?: string | null;
  investigations?: string | null;
  diagnosisProvisional?: string | null;
  differentialDiagnosis?: string | null;
  diagnosisFinal: string;
  managementPlan?: string | null;
  outcome?: string | null;
  learningPoints?: string | null;
  status?: string | null;
  facultyRemarks?: string | null;
  facultyGrade?: string | null;
  reviewedAt?: string | Date | null;
  customFields?: Record<string, string> | null;
};

const SHORT_LABELS = new Set(["Date", "Attempt", "Category", "Sample category", "Patient age", "Patient gender", "UHID", "Status", "Faculty grade", "Reviewed at"]);

function isBlank(value?: string | number | null) {
  return value === null || value === undefined || (typeof value === "string" && value.trim() === "");
}

function DetailField({ label, value }: { label: string; value?: string | number | null }) {
  const blank = isBlank(value);
  return (
    <div className="cld-field min-w-0" data-empty={blank ? "true" : "false"} data-wide={SHORT_LABELS.has(label) ? "false" : "true"}>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">{label}</dt>
      <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
        {value === null || value === undefined || value === "" ? <span className="text-helper">Not recorded</span> : value}
      </dd>
    </div>
  );
}

function EmptySectionNote() {
  return <p className="cld-empty-note md:hidden">Nothing recorded in this section</p>;
}

export function CaseLogDetails({
  caseLog,
  hideUhid = false,
  showReview = false,
  medicalSummaryCaseFields = false,
  microbiologyCaseFields = false,
  customFieldDefinitions,
}: {
  caseLog: CaseLogDetailRecord;
  hideUhid?: boolean;
  showReview?: boolean;
  medicalSummaryCaseFields?: boolean;
  microbiologyCaseFields?: boolean;
  customFieldDefinitions?: LogCustomFieldDefinition[];
}) {
  const shortCase = isPsychiatryShortCase(caseLog);
  return (
    <div className="cld space-y-4 rounded-xl border border-line-soft bg-white p-4 sm:p-5">
      <section className="cld-section" aria-labelledby="case-context-heading">
        <h4 id="case-context-heading" className="mb-3 text-xs font-bold uppercase tracking-wide text-forest">Case and patient context</h4>
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <DetailField label="Date" value={formatLogbookDate(caseLog.date)} />
          <DetailField label="Attempt" value={caseLog.attemptNumber ?? 1} />
          <DetailField label={microbiologyCaseFields && !shortCase ? "Sample category" : "Category"} value={shortCase ? "Short case" : caseLog.category} />
          <DetailField label="Patient age" value={caseLog.patientAge} />
          <DetailField label="Patient gender" value={caseLog.patientGender} />
          {!hideUhid && !shortCase && <DetailField label="UHID" value={caseLog.patientUhid} />}
        </dl>
        <EmptySectionNote />
      </section>
      {shortCase ? <section className="cld-section" aria-label="Short-case details">
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <DetailField label="Seen in" value={caseLog.customFields?.psychiatrySeenIn} />
          <DetailField label="Diagnosis" value={caseLog.diagnosisFinal} />
          <DetailField label="Medical diagnosis" value={caseLog.customFields?.psychiatryMedicalDiagnosis} />
          <DetailField label="Tags" value={caseLog.customFields?.psychiatryTags} />
          <DetailField label="What you did" value={caseLog.customFields?.psychiatryActivities} />
          <DetailField label="Plan" value={caseLog.managementPlan} />
          <DetailField label="Referred from" value={caseLog.customFields?.psychiatryReferredFrom} />
          <DetailField label="Learning point" value={caseLog.learningPoints} />
        </dl>
        <EmptySectionNote />
      </section> : microbiologyCaseFields ? (
        <section className="cld-section" aria-labelledby="case-microbiology-heading">
          <h4 id="case-microbiology-heading" className="mb-3 text-xs font-bold uppercase tracking-wide text-forest">Laboratory and diagnostic details</h4>
          <dl className="grid grid-cols-1 gap-4">
            <DetailField label="Provisional diagnosis" value={caseLog.diagnosisProvisional || caseLog.diagnosisFinal} />
            <DetailField label="Sample processing in lab" value={caseLog.investigations || caseLog.managementPlan} />
          </dl>
          <EmptySectionNote />
        </section>
      ) : (
        <>
          {medicalSummaryCaseFields && (
            <section className="cld-section" aria-label="Medical Summary">
              <dl>
                <DetailField label="Medical Summary" value={getCaseMedicalSummary(caseLog)} />
              </dl>
              <EmptySectionNote />
            </section>
          )}
          <section className="cld-section" aria-labelledby="case-clinical-heading">
            <h4 id="case-clinical-heading" className="mb-3 text-xs font-bold uppercase tracking-wide text-forest">Clinical details</h4>
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {!medicalSummaryCaseFields && <DetailField label="Chief complaints" value={caseLog.chiefComplaints} />}
              {!medicalSummaryCaseFields && <DetailField label="History" value={caseLog.history} />}
              {!medicalSummaryCaseFields && <DetailField label="Examination" value={caseLog.examination} />}
              <DetailField label="Investigations" value={caseLog.investigations} />
              <DetailField label="Provisional diagnosis" value={caseLog.diagnosisProvisional} />
              <DetailField label="Differential diagnosis" value={caseLog.differentialDiagnosis} />
              <DetailField label="Final diagnosis" value={caseLog.diagnosisFinal} />
              <DetailField label="Management plan" value={caseLog.managementPlan} />
              <DetailField label="Outcome" value={caseLog.outcome} />
              <DetailField label="Learning points" value={caseLog.learningPoints} />
            </dl>
            <EmptySectionNote />
          </section>
        </>
      )}
      {!shortCase && <LogCustomFieldValues fields={customFieldDefinitions} values={caseLog.customFields} />}
      {showReview && (caseLog.status !== "pending" || caseLog.facultyRemarks || caseLog.facultyGrade || caseLog.reviewedAt) && (
        <section aria-labelledby="case-review-heading" className="cld-section border-t border-line-soft pt-4">
          <h4 id="case-review-heading" className="mb-3 text-xs font-bold uppercase tracking-wide text-forest">Faculty review</h4>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <DetailField label="Status" value={caseLog.status} />
            <DetailField label="Faculty grade" value={caseLog.facultyGrade} />
            <DetailField label="Faculty remarks" value={caseLog.facultyRemarks} />
            <DetailField label="Reviewed at" value={caseLog.reviewedAt ? new Date(caseLog.reviewedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : null} />
          </dl>
          <EmptySectionNote />
        </section>
      )}
    </div>
  );
}
