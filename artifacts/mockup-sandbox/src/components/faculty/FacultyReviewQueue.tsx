import { ProcedureClinicalDetails } from "@/components/ProcedureClinicalDetails";
import { AcademicRecordDetails } from "@/components/AcademicRecordDetails";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import * as React from "react";
import {
  CheckCircle2,
  XCircle,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  BookOpen,
  FileCheck,
  Stethoscope,
} from "lucide-react";
import { formatLogbookDate } from "@/lib/logbook-config";
import { CaseLogDetails, type CaseLogDetailRecord } from "@/components/CaseLogDetails";
import { ApiError, apiPost, openCaseLogPhoto, openConferenceFile } from "@/lib/apiClient";
import { openArogya } from "@/lib/arogya-context";
import { useDepartment } from "@/lib/department-context";
import { useIsMobile } from "@/hooks/use-mobile";
import { PROFESSOR_REVIEW_FLAG_LABELS } from "./types";
import { batchVerifyBody, routineBatch, summarizeBatchResponse } from "@/lib/batch-verify";
import { ReviewRatingFields } from "@/components/ReviewRatingFields";
import type { PsychiatryReviewRating } from "@workspace/api-zod";
import { CanopyExtension } from "@/components/layout/CanopyHeader";

const reviewTypeIcons = new Map([
  ["case", { src: `${import.meta.env.BASE_URL}fresh/icon-case.png`, Icon: ClipboardList }],
  ["procedure", { src: `${import.meta.env.BASE_URL}fresh/icon-procedure.png`, Icon: Stethoscope }],
  ["academic", { src: `${import.meta.env.BASE_URL}fresh/icon-academic.png`, Icon: BookOpen }],
]);

function ReviewTypeIcon({ logType }: { logType: string }) {
  const asset = reviewTypeIcons.get(logType);
  const Icon = asset?.Icon ?? ClipboardList;
  return (
    <span className="fp-review-type-icon" aria-hidden="true">
      {asset && (
        <img key={asset.src} src={asset.src} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />
      )}
      <Icon />
    </span>
  );
}

function DesktopBatchVerifyBar({
  reviews,
  evaluatedLogs,
  policy,
  isSubmitting,
  onBatchVerified,
}: {
  reviews: any[];
  evaluatedLogs: Record<string, any>;
  policy: { enrolled: boolean; roles?: string[] } | undefined;
  isSubmitting: boolean;
  onBatchVerified?: () => void | Promise<void>;
}) {
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [batchBusy, setBatchBusy] = React.useState(false);
  // Entries verified in bulk this session, hidden from the routine count until the parent reloads.
  const [batchDone, setBatchDone] = React.useState<ReadonlySet<string>>(new Set());
  const routineItems = routineBatch(
    reviews.filter((item) => !batchDone.has(String(item?.id))),
    { evaluatedIds: new Set(Object.keys(evaluatedLogs)), policy },
  );
  if (routineItems.length === 0) return null;

  const runBatchVerify = async () => {
    if (batchBusy || routineItems.length === 0) return;
    const sent = routineItems;
    setBatchBusy(true);
    try {
      const outcome = summarizeBatchResponse(await apiPost("/api/logs/batch-verify", batchVerifyBody(sent)));
      if (!outcome) {
        toast.error("Could not confirm the batch result. Reload the queue to check.");
        return;
      }
      const sentKeys = new Set(sent.map((entry) => `${entry.logType}:${entry.logId}`));
      setBatchDone((prev) => new Set([...prev, ...reviews
        .filter((item) => sentKeys.has(`${item?.logType}:${Number(item?.dbId)}`)).map((item) => String(item.id))]));
      toast.success(outcome.needIndividual > 0
        ? `Verified ${outcome.verified}. ${outcome.needIndividual} need individual review.`
        : `Verified ${outcome.verified}`);
      await onBatchVerified?.();
    } catch (err) {
      // Status code only (no row data) and a visible error, never a made-up count.
      const status = err instanceof ApiError ? err.status : undefined;
      console.error("Batch verify failed", status);
      toast.error(status === 403 || status === 404
        ? "Some entries are no longer yours to verify. Nothing was changed. Reload the queue."
        : err instanceof Error && err.message ? err.message : "Batch verify failed. Nothing was changed.");
    } finally {
      setBatchBusy(false);
      setConfirmOpen(false);
    }
  };

  return (
    <>
      <div className="fp-review-bulk flex justify-end">
        <Button
          type="button"
          variant="outline"
          disabled={batchBusy || isSubmitting}
          onClick={() => setConfirmOpen(true)}
          className="fp-btn min-h-[44px] border-line text-forest text-xs font-semibold gap-1"
        >
          <CheckCircle2 className="h-4 w-4" /> Verify all routine ({routineItems.length})
        </Button>
      </div>
      <AlertDialog open={confirmOpen} onOpenChange={(open) => { if (!batchBusy) setConfirmOpen(open); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Verify {routineItems.length} routine {routineItems.length === 1 ? "entry" : "entries"}?</AlertDialogTitle>
            <AlertDialogDescription>
              Each entry is verified without remarks or grades. Procedures that need a role confirmation are left for individual review.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={batchBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={batchBusy} onClick={(e) => { e.preventDefault(); void runBatchVerify(); }}>
              {batchBusy ? "Verifying..." : `Verify ${routineItems.length}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function FacultyReviewQueue({
  reviews,
  currentIndex,
  setCurrentIndex,
  evaluatedLogs,
  hideUhid,
  showProcedureDetails,
  dynamicProcedureFields,
  activeProcedureFields,
  procedureDetailsField,
  microbiologyCaseFields,
  canVerifyCompetency,
  policy,
  roleChoices,
  competencyOverride,
  setCompetencyOverride,
  grade,
  setGrade,
  remarks,
  setRemarks,
  isSubmitting,
  onReview,
  onBatchVerified,
  reviewRating = "met",
  setReviewRating,
}: {
  reviews: any[];
  currentIndex: number;
  setCurrentIndex: (index: number) => void;
  evaluatedLogs: Record<string, any>;
  hideUhid: boolean;
  showProcedureDetails: boolean;
  dynamicProcedureFields: boolean;
  activeProcedureFields: ReturnType<typeof useDepartment>["procedureFields"] | undefined;
  procedureDetailsField: boolean;
  microbiologyCaseFields: boolean;
  canVerifyCompetency: boolean;
  policy: { enrolled: boolean; roles?: string[] } | undefined;
  roleChoices: { id: number; value: string; name: string }[];
  competencyOverride: string;
  setCompetencyOverride: (value: string) => void;
  grade: string;
  setGrade: (value: string) => void;
  remarks: string;
  setRemarks: (value: string) => void;
  isSubmitting: boolean;
  onReview: (status: "verified" | "rejected") => void;
  // Called after a batch verify so the parent can reload the queue.
  onBatchVerified?: () => void | Promise<void>;
  // Psychiatry short cases take a rating (queue items with takesRating).
  reviewRating?: PsychiatryReviewRating;
  setReviewRating?: (rating: PsychiatryReviewRating) => void;
}) {
  const { config, caseLogFields, label } = useDepartment();
  const psychiatryWorkspace = Boolean(config?.enabledFeatures?.psychiatryWorkspace);
  const isMobile = useIsMobile();
  const mobileEntryRef = React.useRef<HTMLDivElement>(null);
  const currentItem = reviews[currentIndex];
  const recognizedReviewFlags = Array.isArray(currentItem?.reviewFlags)
    ? [...new Set((currentItem.reviewFlags as unknown[]).filter((flag): flag is string =>
      typeof flag === "string" && Object.prototype.hasOwnProperty.call(PROFESSOR_REVIEW_FLAG_LABELS, flag)))]
    : [];
  const pendingCount = Math.max(0, reviews.length - Object.keys(evaluatedLogs).length);
  const pendingExtension = (
    <CanopyExtension>
      <div className="fp-review-pending-pill inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-2 text-xs font-semibold text-white">
        <span className="h-2 w-2 rounded-full bg-canopy-terracotta" aria-hidden="true" />
        {pendingCount} pending
      </div>
    </CanopyExtension>
  );
  const handleApprove = () => onReview("verified");
  const handleReject = () => onReview("rejected");

  if (reviews.length === 0 || currentIndex >= reviews.length) {
    return (
      <>
      {pendingExtension}
      <Card className="fp-faculty-review fp-card p-8 text-center bg-white border border-line-soft">
        <CheckCircle2 className="h-12 w-12 text-status-foreground mx-auto mb-3" />
        <h3 className="text-base font-bold text-ink">Review Queue Clear!</h3>
        <p className="text-xs text-helper">All submitted student logs have been reviewed and verified.</p>
      </Card>
      </>
    );
  }

  // The blocks below are shared by the desktop two-column layout and the phone card.
  const reviewFlags = recognizedReviewFlags.length > 0 && (
    <div className="rounded-lg border border-status-border bg-status p-3 space-y-2">
      <ul className="list-disc pl-4 space-y-1 text-xs text-status-foreground">
        {recognizedReviewFlags.map((flag) => (
          <li key={flag}>{PROFESSOR_REVIEW_FLAG_LABELS[flag]}</li>
        ))}
      </ul>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="max-md:min-h-[44px]"
        onClick={() => {
          openArogya("Why is this log flagged or pending review?");
          void apiPost("/api/arogya/usage", { eventType: "nudge_click" }).catch(() => {});
        }}
      >
        Ask Mochi about this
      </Button>
    </div>
  );

  const submissionDetails = currentItem.type === "Case Log" ? (
    <>
      <CaseLogDetails caseLog={currentItem as CaseLogDetailRecord} hideUhid={hideUhid} medicalSummaryCaseFields={Boolean(config?.enabledFeatures?.medicalSummaryCaseFields)} microbiologyCaseFields={microbiologyCaseFields} customFieldDefinitions={caseLogFields} />
      {currentItem.photoFileType && (
        <p className="text-xs font-medium">
          <button type="button" className="text-forest hover:underline max-md:min-h-[44px]" onClick={() => openCaseLogPhoto(currentItem.studentId, currentItem.dbId).catch((err) => toast.error(err instanceof Error ? err.message : "Unable to open photo"))}>
            View photo ↗
          </button>
        </p>
      )}
    </>
  ) : (
    <div className="bg-mist p-4 rounded-xl space-y-2 border border-line-soft">
      <h4 className="text-xs font-semibold uppercase text-helper">Submission Details</h4>
      <p className="text-sm text-ink leading-relaxed whitespace-pre-wrap">{currentItem.detail}</p>
      {currentItem.patientInfo && <p className="text-xs text-soft-ink font-medium">Patient Info: {currentItem.patientInfo}</p>}
      {!hideUhid && currentItem.patientUhid && <p className="text-xs font-semibold text-forest">{label("caseLog.caseId")}: {currentItem.patientUhid}</p>}
      {!hideUhid && currentItem.caseNumber && <p className="text-xs font-semibold text-forest">Case number: {currentItem.caseNumber}</p>}
      {currentItem.type === "Conference" && currentItem.location && <p className="text-xs text-soft-ink font-medium">Location: {currentItem.location}</p>}
      {currentItem.type === "Conference" && currentItem.conferenceType && <p className="text-xs text-soft-ink font-medium">Type: {currentItem.conferenceType === "workshop" ? "Workshop" : currentItem.conferenceType === "cme" ? "CME" : "Conference"}</p>}
      {currentItem.type === "Conference" && currentItem.level && <p className="text-xs text-soft-ink font-medium">Level: {currentItem.level}</p>}
      {currentItem.type === "Conference" && currentItem.category && <p className="text-xs text-soft-ink font-medium">Category: {currentItem.category}</p>}
      {currentItem.type === "Academic" && (
        <AcademicRecordDetails activityType={currentItem.activityType || ""}
          description={currentItem.description} presentationType={currentItem.presentationType} />
      )}
      {currentItem.type === "Procedure" && showProcedureDetails && (!dynamicProcedureFields || (activeProcedureFields?.length ?? 0) > 0) && (
        <ProcedureClinicalDetails
          entry={{
            patientAge: currentItem.patientAge || currentItem.patientInfo,
            patientUhid: currentItem.patientUhid,
            sex: currentItem.sex,
            diagnosis: currentItem.diagnosis,
            setting: currentItem.setting,
            competencyLevel: currentItem.declaredCompetency,
            customFields: currentItem.customFields,
          }}
          fields={activeProcedureFields}
        />
      )}
      {currentItem.type === "Procedure" && !showProcedureDetails && (config?.enabledFeatures?.freeTextProcedures || procedureDetailsField) && (
        <>
          {currentItem.diagnosis && <p className="text-xs text-soft-ink font-medium">{procedureDetailsField ? "Details" : "Diagnosis"}: {currentItem.diagnosis}</p>}
          {!procedureDetailsField && currentItem.sex && <p className="text-xs text-soft-ink font-medium">Sex: {currentItem.sex}</p>}
        </>
      )}
      {currentItem.type === "Conference" && currentItem.certificateUrl && (
        <p className="text-xs text-soft-ink font-medium overflow-hidden text-ellipsis whitespace-nowrap">Certificate: <a href={currentItem.certificateUrl} target="_blank" rel="noopener noreferrer" className="text-forest hover:underline">{currentItem.certificateUrl}</a></p>
      )}
      {currentItem.type === "Conference" && currentItem.certificateFileType && (
        <p className="text-xs font-medium">
          <button type="button" className="text-forest hover:underline max-md:min-h-[44px]" onClick={() => openConferenceFile(currentItem.studentId, currentItem.dbId).catch((err) => toast.error(err instanceof Error ? err.message : "Unable to open photo"))}>
            View photo ↗
          </button>
        </p>
      )}
    </div>
  );

  const savedStatus = evaluatedLogs[currentItem.id] && (
    <div className="p-3 rounded-lg bg-status border border-status-border text-xs text-status-foreground flex items-center justify-between">
      <span>Evaluated Status: <strong>{evaluatedLogs[currentItem.id].status.toUpperCase()}</strong> {evaluatedLogs[currentItem.id].remarks ? `(${evaluatedLogs[currentItem.id].remarks})` : "(No remark)"}</span>
      <Badge className="bg-forest">Saved</Badge>
    </div>
  );

  const evaluationFields = (
    <>
      {currentItem.type === "Procedure" && canVerifyCompetency && (
        <div className="space-y-2">
          <label className="text-xs font-semibold text-ink">{policy?.enrolled ? "Confirm role performed" : "Verified Competency Level"}</label>
          <Select value={competencyOverride} onValueChange={setCompetencyOverride}>
            <SelectTrigger className="text-xs max-md:min-h-[44px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {roleChoices.map((c) => <SelectItem key={c.id} value={c.value}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <p className="text-[10px] text-helper">Available only while reviewing procedure logs.</p>
        </div>
      )}

      {currentItem.type === "Academic" && (
        <div className="space-y-2">
          <label className="text-xs font-semibold text-ink">Scholastic Grade</label>
          <div className="flex gap-2">
            {["A+", "A", "B+", "B", "C"].map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGrade(g)}
                className={`flex-1 py-1.5 rounded text-xs font-bold transition-all border max-md:min-h-[44px] ${grade === g ? "bg-forest text-white border-forest" : "bg-sage text-ink border-line-soft hover:bg-sage"
                  }`}
              >
                {g}
              </button>
            ))}
          </div>
        </div>
      )}

      {psychiatryWorkspace ? (
        <ReviewRatingFields takesRating={currentItem.takesRating === true} rating={reviewRating}
          onRatingChange={(value) => setReviewRating?.(value)} remark={remarks} onRemarkChange={setRemarks} disabled={isSubmitting} />
      ) : (
      <div className="space-y-2">
        <label className="text-xs font-semibold text-ink">Faculty Remarks</label>
        <Textarea
          rows={3}
          placeholder="Add constructive feedback or verification notes..."
          value={remarks}
          onChange={(e) => setRemarks(e.target.value)}
          className="text-xs"
        />
      </div>
      )}
    </>
  );

  if (isMobile) {
    return (
      <div className="fp-faculty-review fp-review-content">
        {pendingExtension}
        <ul className="fp-review-list" role="list" aria-label="Pending review queue">
          {reviews.map((item, index) => (
            <li key={item.id}>
              <button
                type="button"
                className="fp-card fp-review-list-item"
                aria-current={index === currentIndex || undefined}
                onClick={() => {
                  setCurrentIndex(index);
                  mobileEntryRef.current?.focus({ preventScroll: true });
                  mobileEntryRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
                }}
              >
                <ReviewTypeIcon logType={item.logType} />
                <span className="fp-review-list-copy">
                  <strong>{item.studentName}</strong>
                  <span className="sr-only">{item.type}</span>
                  <span>{item.title}</span>
                  <span className="fp-review-date">{formatLogbookDate(item.date)}</span>
                </span>
                <span className="fp-chip fp-chip--pending">Pending</span>
                <ChevronRight className="fp-review-chevron" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>

        <div className="fp-review-entry" data-tour="review-first-item" role="region" aria-label="Review entry" ref={mobileEntryRef} tabIndex={-1}>
          <div className="fp-review-pagination">
            <Button
              variant="outline"
              disabled={currentIndex === 0}
              onClick={() => setCurrentIndex(currentIndex - 1)}
              className="min-h-[44px] min-w-[44px] text-xs"
            >
              <ChevronLeft className="h-4 w-4" /> Previous
            </Button>
            <p className="text-xs font-semibold text-forest">{currentIndex + 1} of {reviews.length}</p>
            <Button
              variant="outline"
              disabled={currentIndex === reviews.length - 1}
              onClick={() => setCurrentIndex(currentIndex + 1)}
              className="min-h-[44px] min-w-[44px] text-xs"
            >
              Next <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          <div className="fp-feature fp-review-entry-heading">
            <ReviewTypeIcon logType={currentItem.logType} />
            <div className="fp-review-entry-copy">
              <p>{currentItem.studentName}</p>
              <h3>{currentItem.title}</h3>
              <p className="fp-review-entry-meta">
                <span>{currentItem.type}</span>
                <span>{formatLogbookDate(currentItem.date)}</span>
              </p>
            </div>
            {(() => {
              const saved = evaluatedLogs[currentItem.id]?.status;
              const verified = saved === "verified";
              const returned = saved === "rejected";
              return (
                <span className={`fp-chip fp-review-entry-status ${verified ? "fp-chip--verified" : returned ? "fp-chip--returned" : "fp-chip--pending"}`}>
                  {verified ? "Verified" : returned ? "Returned" : "Pending"}
                </span>
              );
            })()}
          </div>

          {reviewFlags}
          <div className="fp-review-submission">{submissionDetails}</div>
          {savedStatus}

          <div data-tour="review-fast-evaluation" className={`fp-card fp-review-evaluation space-y-4 ${psychiatryWorkspace ? "scroll-mb-28 [&_textarea]:scroll-mb-28" : ""}`}>
            {evaluationFields}
          </div>

          {/* Inside the entry region so the sticky bar can never overlap the queue list above it. */}
          <div className="fp-review-actionbar">
            <Button
              onClick={handleReject}
              disabled={isSubmitting}
              variant="outline"
              className="fp-btn fp-btn--ghost gap-1"
            >
              <XCircle className="h-4 w-4" /> Return
            </Button>
            <Button
              onClick={handleApprove}
              disabled={isSubmitting}
              data-tour="review-approve"
              className="fp-btn gap-1"
            >
              <CheckCircle2 className="h-4 w-4" /> Verify
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
    <DesktopBatchVerifyBar
      reviews={reviews}
      evaluatedLogs={evaluatedLogs}
      policy={policy}
      isSubmitting={isSubmitting}
      onBatchVerified={onBatchVerified}
    />
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Submission Detail View */}
      <div className="lg:col-span-2 space-y-4">
        <Card className="border border-line-soft shadow-xs bg-white" data-tour="review-first-item">
          <CardHeader className="border-b border-line-soft pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="bg-mist text-forest border-line text-xs">
                  Item {currentIndex + 1} of {reviews.length}
                </Badge>
                <Badge className="bg-sage text-ink text-xs">
                  {currentItem.type}
                </Badge>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={currentIndex === 0}
                  onClick={() => setCurrentIndex(currentIndex - 1)}
                  className="h-8 text-xs"
                >
                  <ChevronLeft className="h-4 w-4 mr-1" /> Previous
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={currentIndex === reviews.length - 1}
                  onClick={() => setCurrentIndex(currentIndex + 1)}
                  className="h-8 text-xs"
                >
                  Next <ChevronRight className="h-4 w-4 ml-1" />
                </Button>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-line-soft pb-4">
              <div>
                <h3 className="text-lg font-bold text-ink">{currentItem.title}</h3>
                <p className="text-xs text-helper mt-0.5">
                  Submitted by <strong className="text-ink">{currentItem.studentName}</strong>
                </p>
              </div>
              <span className="text-xs text-helper font-mono">{formatLogbookDate(currentItem.date)}</span>
            </div>

            {reviewFlags}
            {submissionDetails}
            {savedStatus}
          </CardContent>
        </Card>
      </div>

      {/* Fast Evaluation Panel */}
      <div className="space-y-4">
        <Card data-tour="review-fast-evaluation" className="border border-line-soft shadow-sm bg-white">
          <CardHeader className="bg-mist border-b border-line-soft pb-3">
            <CardTitle className="text-sm font-bold text-forest flex items-center gap-2">
              <FileCheck className="h-4 w-4 text-forest" /> Fast Faculty Evaluation
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-4">
            {evaluationFields}

            <div className="grid grid-cols-2 gap-3 pt-2">
              <Button
                onClick={handleReject}
                disabled={isSubmitting}
                variant="outline"
                className="min-h-[44px] border-status-border text-status-foreground hover:bg-status text-xs font-semibold gap-1"
              >
                <XCircle className="h-4 w-4" /> Request Revision
              </Button>
              <Button
                onClick={handleApprove}
                disabled={isSubmitting}
                data-tour="review-approve"
                className="min-h-[44px] bg-forest hover:bg-forest text-white text-xs font-semibold gap-1"
              >
                <CheckCircle2 className="h-4 w-4" /> Verify &amp; Next
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
    </div>
  );
}
