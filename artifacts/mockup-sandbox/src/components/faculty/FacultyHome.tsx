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
import { formatLogbookDate } from "@/lib/logbook-config";
import { useIsMobile } from "@/hooks/use-mobile";
import { renderShortfallBadge } from "./badges";
import { useDepartment } from "@/lib/department-context";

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
  const attentionResidents = residentsByPriority.filter((s: any) => s.shortfallStatus === "at_risk" || s.shortfallStatus === "behind");

  const openLogbook = (mentee: any) => {
    setSelectedMentee(mentee);
    toast.info(`Opening Logbook for ${mentee.name}`);
  };

  return (
    <>
      {/* Phone lead summary. Built only from the loaded review-queue payload. */}
      {isMobile && (
        <div className="space-y-3">
          <Card className="border-line-soft bg-white shadow-xs">
            <CardContent className="space-y-3 p-4">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-bold text-ink">Pending reviews</h3>
                <p className="text-2xl font-black text-ink"><DemoCount value={pendingCount} /></p>
              </div>
              {activeReviews.length === 0 ? (
                <p className="text-xs text-helper">There are no pending entries in your evaluation queue.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {typeCounts.map((tc) => (
                    <Badge key={tc.label} variant="secondary" className="bg-mist text-ink border border-line-soft text-xs font-semibold">
                      {tc.label}: {tc.count}
                    </Badge>
                  ))}
                </div>
              )}
              <Button onClick={() => setLocation("/review-queue")} className="min-h-[44px] w-full bg-forest hover:bg-forest text-white text-xs font-semibold gap-1.5">
                Open Review <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </CardContent>
          </Card>

          {!hideTargets && <Card className="border-line-soft bg-white shadow-xs">
            <CardContent className="space-y-3 p-4">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-bold text-ink">Residents needing attention</h3>
                <p className="text-2xl font-black text-ink"><DemoCount value={attentionCount} /></p>
              </div>
              {attentionResidents.length === 0 ? (
                <p className="text-xs text-helper">
                  {allStudents.length === 0 ? "No approved residents found in this department." : "No residents are behind or at risk."}
                </p>
              ) : (
                <ul className="space-y-2">
                  {attentionResidents.map((m: any) => (
                    <li key={m.id}>
                      <button
                        type="button"
                        onClick={() => openLogbook(m)}
                        className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-lg border border-line-soft px-3 py-2 text-left"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-bold text-ink">{m.name}</span>
                          <span className="block text-[11px] text-helper">
                            Progress: {m.overallCompletion !== null && m.overallCompletion !== undefined ? `${m.overallCompletion}%` : "Not configured"}
                          </span>
                        </span>
                        <span className="shrink-0">{renderShortfallBadge(m.shortfallStatus)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>}
        </div>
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

        <Card className="border border-line-soft bg-white shadow-xs">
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
