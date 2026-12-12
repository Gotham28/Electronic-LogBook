import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DemoCount, DemoProgress } from "@/components/DemoMotion";
import { toast } from "sonner";
import {
  CheckCircle2,
  BookOpen,
  ArrowRight,
} from "lucide-react";
import { differenceInCalendarDays, parseISO } from "date-fns";
import type { CSSProperties } from "react";
import { formatLogbookDate } from "@/lib/logbook-config";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCurrentUser } from "@/hooks/use-current-user";
import { renderShortfallBadge } from "./badges";
import { useDepartment } from "@/lib/department-context";

function oldestClinicalDateInDays(reviews: readonly { date?: unknown }[]) {
  let oldest: Date | undefined;
  for (const { date } of reviews) {
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const clinicalDate = parseISO(date);
    if (Number.isNaN(clinicalDate.getTime())) return null;
    if (!oldest || clinicalDate < oldest) oldest = clinicalDate;
  }
  if (!oldest) return null;
  const days = differenceInCalendarDays(new Date(), oldest);
  return days >= 0 ? days : null;
}

export function FacultyHome({ reviews, evaluatedLogs, allStudents, setLocation, setSelectedMentee }: {
  reviews: any[];
  evaluatedLogs: Record<string, any>;
  allStudents: any[];
  setLocation: (to: string) => void;
  setSelectedMentee: (mentee: any) => void;
}) {
  const isMobile = useIsMobile();
  // hideTrainingTargets: no progress percentages or behind/at-risk lists, to avoid comparing residents.
  const hideTargets = Boolean(useDepartment().config?.enabledFeatures?.hideTrainingTargets);
  const pendingCount = Math.max(0, reviews.length - Object.keys(evaluatedLogs).length);
  const trackedStudents = allStudents.filter((s: any) => s.overallCompletion !== null && s.overallCompletion !== undefined);
  const avgCompletion = trackedStudents.length > 0
    ? Math.round(trackedStudents.reduce((sum: number, s: any) => sum + Number(s.overallCompletion || 0), 0) / trackedStudents.length)
    : null;
  const attentionCount = allStudents.filter((s: any) => s.shortfallStatus === "at_risk" || s.shortfallStatus === "behind").length;
  const activeReviews = reviews.filter((r: any) => !evaluatedLogs[String(r.id)]);
  const typeCounts = [
    { label: "Case Logs", count: activeReviews.filter((r: any) => r.logType === "case").length },
    { label: "Procedure Logs", count: activeReviews.filter((r: any) => r.logType === "procedure").length },
    { label: "Academic Activities", count: activeReviews.filter((r: any) => r.logType === "academic").length },
    { label: "Clinical Work", count: activeReviews.filter((r: any) => r.logType === "clinical_work").length },
    { label: "Conferences", count: activeReviews.filter((r: any) => r.logType === "conference").length },
  ].filter((item) => item.count > 0);
  const priorityOrder: Record<string, number> = { behind: 0, at_risk: 1, on_track: 2, not_tracked: 3 };
  const residentsByPriority = [...allStudents]
    .sort((a: any, b: any) => {
      if (hideTargets) return String(a.name ?? "").localeCompare(String(b.name ?? ""));
      const pa = priorityOrder[a.shortfallStatus] ?? 3;
      const pb = priorityOrder[b.shortfallStatus] ?? 3;
      if (pa !== pb) return pa - pb;
      return (a.overallCompletion ?? 999) - (b.overallCompletion ?? 999);
    });
  const residentSnapshot = residentsByPriority.slice(0, 6);

  const openLogbook = (mentee: any) => {
    setSelectedMentee(mentee);
    toast.info(`Opening Logbook for ${mentee.name}`);
  };

  return (
    <>
      {isMobile && (
        <FacultyHomeMobile
          hideTargets={hideTargets}
          activeReviews={activeReviews}
          pendingCount={pendingCount}
          residentsByPriority={residentsByPriority}
          typeCounts={typeCounts}
          openLogbook={openLogbook}
          openReview={() => setLocation("/review-queue")}
        />
      )}

      <div className="mobile-stats-grid grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="border-line-soft bg-white shadow-xs max-md:hidden">
          <CardContent className="p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-helper">Pending Reviews</p>
            <p className="mt-2 text-2xl font-black text-ink"><DemoCount value={pendingCount} /></p>
            <p className="mt-1 text-xs text-soft-ink">Entries awaiting verification</p>
          </CardContent>
        </Card>
        <Card className="border-line-soft bg-white shadow-xs">
          <CardContent className="p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-helper">Approved Residents</p>
            <p className="mt-2 text-2xl font-black text-ink"><DemoCount value={allStudents.length} /></p>
            <p className="mt-1 text-xs text-soft-ink">Active in your department</p>
          </CardContent>
        </Card>
        {!hideTargets && <>
        <Card className="border-line-soft bg-white shadow-xs">
          <CardContent className="p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-helper">Average Progress</p>
            <p className="mt-2 text-2xl font-black text-ink">
              {avgCompletion !== null ? <DemoCount value={avgCompletion} suffix="%" /> : <span className="text-base font-semibold text-helper">Not configured</span>}
            </p>
            <p className="mt-1 text-xs text-soft-ink">Across tracked requirements</p>
          </CardContent>
        </Card>
        <Card className="border-line-soft bg-white shadow-xs max-md:hidden">
          <CardContent className="p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-helper">Need Attention</p>
            <p className="mt-2 text-2xl font-black text-ink"><DemoCount value={attentionCount} /></p>
            <p className="mt-1 text-xs text-soft-ink">Residents behind or at risk</p>
          </CardContent>
        </Card>
        </>}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="border border-line-soft bg-white shadow-xs max-md:hidden">
          <CardHeader className="pb-3 border-b border-line-soft flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-bold text-ink">Evaluation Queue Overview</CardTitle>
              <CardDescription className="text-xs text-helper">
                Pending submissions awaiting your review
              </CardDescription>
            </div>
            <Button size="sm" onClick={() => setLocation("/review-queue")} className="bg-forest hover:bg-forest text-white text-xs font-semibold gap-1.5">
              Open Queue <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </CardHeader>
          <CardContent className="pt-4 space-y-4">
            {activeReviews.length === 0 ? (
              <div className="py-8 text-center">
                <CheckCircle2 className="mx-auto h-8 w-8 text-forest mb-2" />
                <p className="text-sm font-semibold text-ink">All caught up</p>
                <p className="text-xs text-helper mt-1">There are no pending entries in your evaluation queue.</p>
              </div>
            ) : (
              <>
                {typeCounts.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {typeCounts.map((tc) => (
                      <Badge key={tc.label} variant="secondary" className="bg-mist text-ink border border-line-soft text-xs font-semibold">
                        {tc.label}: {tc.count}
                      </Badge>
                    ))}
                  </div>
                )}
                <div className="divide-y divide-line-soft rounded-lg border border-line-soft">
                  {activeReviews.slice(0, 5).map((item: any) => (
                    <div key={item.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-ink truncate">
                          {item.title || item.procedureName || item.diagnosisProvisional || item.topic || "Log Entry"}
                        </p>
                        <p className="text-[11px] text-helper truncate">
                          {item.studentName || "Resident"} · {formatLogbookDate(item.date)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {Array.isArray(item.flags) && item.flags.length > 0 && (
                          <Badge variant="outline" className="border-status-border text-status-foreground text-[10px]">
                            Flagged
                          </Badge>
                        )}
                        <Badge variant="outline" className="text-[10px] capitalize">
                          {String(item.logType || "log").replace("_", " ")}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="fp-faculty-home-snapshot border border-line-soft bg-white shadow-xs">
          <CardHeader className="pb-3 border-b border-line-soft flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-bold text-ink">{hideTargets ? "Residents" : "Resident Progress Snapshot"}</CardTitle>
              <CardDescription className="text-xs text-helper">
                {hideTargets ? "Residents in your department" : "Training progress across your department"}
              </CardDescription>
            </div>
            <Button size="sm" variant="outline" onClick={() => setLocation("/mentees")} className="text-xs font-semibold gap-1.5">
              All Students <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </CardHeader>
          <CardContent className="pt-4">
            {residentSnapshot.length === 0 ? (
              <p className="py-8 text-center text-xs text-helper">No approved residents found in this department.</p>
            ) : (
              <div className="divide-y divide-line-soft rounded-lg border border-line-soft">
                {residentSnapshot.map((m: any) => (
                  <div key={m.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-bold text-ink truncate">{m.name}</p>
                        {!hideTargets && renderShortfallBadge(m.shortfallStatus)}
                      </div>
                      {hideTargets ? (
                        <p className="mt-1 text-[11px] text-helper">{m.registrationNumber}</p>
                      ) : m.overallCompletion !== null && m.overallCompletion !== undefined ? (
                        <div className="mt-1.5 flex items-center gap-2 max-w-[220px]">
                          <DemoProgress value={m.overallCompletion} className="h-1.5 flex-1" />
                          <span className="text-[11px] font-semibold text-ink"><DemoCount value={m.overallCompletion} suffix="%" /></span>
                        </div>
                      ) : (
                        <p className="mt-1 text-[11px] text-helper">{m.registrationNumber || "Targets not configured"}</p>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openLogbook(m)}
                      className="text-xs text-forest border-line font-semibold gap-1 shrink-0 max-md:min-h-[44px]"
                    >
                      <BookOpen className="h-3.5 w-3.5" /> View
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function FacultyHomeMobile({ hideTargets, activeReviews, pendingCount, residentsByPriority, typeCounts, openLogbook, openReview }: {
  hideTargets: boolean;
  activeReviews: { date?: unknown }[];
  pendingCount: number;
  residentsByPriority: any[];
  typeCounts: { label: string; count: number }[];
  openLogbook: (mentee: any) => void;
  openReview: () => void;
}) {
  const name = useCurrentUser()?.name?.trim();
  const greeting = name ? `Hello, ${name}` : "Hello";
  const oldestDays = oldestClinicalDateInDays(activeReviews);
  const attentionResidents = residentsByPriority.filter(
    (resident) => resident.shortfallStatus === "behind" || resident.shortfallStatus === "at_risk",
  );

  return (
    <div className="fp-faculty-home">
      <h2 className="fp-greeting">{greeting}</h2>
      <section className="fp-feature fp-faculty-home-queue" aria-label="Review queue">
        <div className="fp-faculty-home-queue-copy">
          <h3>{pendingCount.toLocaleString("en-IN")} waiting</h3>
          {oldestDays !== null && (
            <p>Oldest entry dated {oldestDays} {oldestDays === 1 ? "day" : "days"} ago</p>
          )}
          {activeReviews.length === 0 && <p>There are no pending entries in your evaluation queue.</p>}
        </div>
        <img
          className="fp-faculty-home-mochi"
          src={`${import.meta.env.BASE_URL}fresh/mochi-clipboard.png`}
          alt=""
          width={92}
          height={92}
          onError={(event) => {
            const image = event.currentTarget;
            if (image.getAttribute("src") === "/mochi/clipboard.png") image.hidden = true;
            else image.src = "/mochi/clipboard.png";
          }}
        />
        <button type="button" className="fp-btn fp-faculty-home-review-button" onClick={openReview}>
          Start reviewing
        </button>
      </section>

      {!hideTargets && <section aria-label="Residents needing attention">
        <h3 className="fp-section-title">Residents behind or at risk ({attentionResidents.length})</h3>
        {attentionResidents.length === 0 ? (
          <p className="fp-card fp-faculty-home-empty">
            {residentsByPriority.length === 0 ? "No approved residents found in this department." : "No residents are behind or at risk."}
          </p>
        ) : (
          <ul className="fp-card fp-faculty-home-residents">
            {attentionResidents.map((resident) => {
              const completion = resident.overallCompletion;
              return (
                <li key={resident.id}>
                  <button
                    type="button"
                    onClick={() => openLogbook(resident)}
                    className="fp-faculty-home-resident"
                  >
                    <span className="sr-only">View logbook for </span>
                    <span className="fp-faculty-home-resident-copy">
                      <strong>{resident.name}</strong>
                      {renderShortfallBadge(resident.shortfallStatus)}
                    </span>
                    {typeof completion === "number" && Number.isFinite(completion) ? (
                      <span className="fp-faculty-home-ring" style={{ "--fp-resident-completion": `${completion}%` } as CSSProperties}>
                        <span className="sr-only">Progress </span>
                        <span>{completion}%</span>
                      </span>
                    ) : (
                      <span className="fp-faculty-home-unconfigured">Progress not configured</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>}

      {typeCounts.length > 0 && (
        <section className="fp-card fp-faculty-home-queue-breakdown" aria-label="Pending entries by type">
          <h3 className="fp-section-title">Pending entries by type</h3>
          <ul>
            {typeCounts.map(({ label, count }) => (
              <li key={label} className="fp-chip fp-chip--pending">{label}: {count}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
