import * as React from "react";
import { Link } from "wouter";
import { ChevronRight, ClipboardCheck, FileCheck, UserPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { DemoCount } from "@/components/DemoMotion";
import { WeeklyDigest } from "@/components/hod/WeeklyDigest";
import { CanopyExtension } from "@/components/layout/CanopyHeader";
import { ProgressRing } from "@/components/ui/progress";
import { HodFeatureIcon } from "@/components/DepartmentSettings";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  residentsNeedingAttention,
  type AnalyticsData,
  type Registration,
  type ReviewQueueState,
} from "@/lib/hod-views";

const row =
  "flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-mist focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function WaitingRow({ href, icon: Icon, label, count }: {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  /** null while the count is still unknown. */
  count: number | null;
}) {
  return (
    <Link href={href} className={row}>
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-mist text-forest">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 text-sm font-medium text-ink">{label}</span>
      {count === null
        ? <span role="status" className="shrink-0 text-xs text-helper">Loading…</span>
        : <span className="shrink-0 text-xl font-semibold text-ink"><DemoCount value={count} /></span>}
      <ChevronRight className="h-4 w-4 shrink-0 text-helper" aria-hidden="true" />
    </Link>
  );
}

export function HodHome({
  departmentName,
  userName,
  analyticsData,
  pendingStudents,
  studentsError,
  studentsLoading,
  onRetryStudents,
  queue,
  onRetryQueue,
  hideTargets = false,
}: {
  departmentName: string;
  userName: string | undefined;
  analyticsData: AnalyticsData | null;
  pendingStudents: Registration[] | null;
  studentsError: string | null;
  studentsLoading: boolean;
  onRetryStudents: () => void;
  queue: ReviewQueueState;
  onRetryQueue: () => void;
  // hideTrainingTargets: no "behind" list and no average progress, to avoid comparing residents.
  hideTargets?: boolean;
}) {
  const isMobile = useIsMobile();
  const behind = queue.status === "ready" ? residentsNeedingAttention(queue.mentees) : [];
  const targetsMissing = queue.status === "ready" && queue.mentees.length > 0 &&
    queue.mentees.every((mentee) => mentee.shortfallStatus === "not_tracked");

  const waitingCard = (
      <Card className="max-md:rounded-[24px] border-line-soft bg-white shadow-sm max-md:shadow-md">
        <CardHeader className="border-b border-line-soft p-4">
          <CardTitle className="text-base">Waiting for you</CardTitle>
        </CardHeader>
        <CardContent className="divide-y divide-line-soft p-0">
          {studentsError ? (
            <div className="p-3">
              <MochiFetchError compact title="Sign-ups awaiting approval unavailable" message={studentsError}
                onRetry={onRetryStudents} retrying={studentsLoading} scope="hod-home-pending" />
            </div>
          ) : (
            <WaitingRow href="/student-access" icon={UserPlus} label="Sign-ups awaiting approval"
              count={pendingStudents?.length ?? null} />
          )}
          {queue.status === "error" ? (
            <div className="p-3">
              <MochiFetchError compact title="Your review queue is unavailable" message={queue.message}
                onRetry={onRetryQueue} scope="hod-home-queue" />
            </div>
          ) : (
            <WaitingRow href="/review-queue" icon={FileCheck} label="Entries in your review queue"
              count={queue.status === "ready" ? queue.pendingCount : null} />
          )}
        </CardContent>
      </Card>
  );
  const attentionCard = (
      <Card className="fp-hod-attention max-md:rounded-[24px] border-line-soft bg-white shadow-sm max-md:shadow-md">
        <CardHeader className="border-b border-line-soft p-4">
          <CardTitle className="text-base"><span className="md:hidden">Needs attention</span><span className="hidden md:inline">Residents behind</span></CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {queue.status === "loading" ? (
            <p role="status" className="p-4 text-sm text-helper">Loading residents…</p>
          ) : queue.status === "error" ? (
            <div className="p-3">
              <MochiFetchError compact title="Unable to load resident progress" message={queue.message}
                onRetry={onRetryQueue} scope="hod-home-residents" />
            </div>
          ) : targetsMissing ? (
            <p className="p-4 text-sm text-helper">Completion targets are not configured for this department, so residents are not marked behind or at risk.</p>
          ) : behind.length === 0 ? (
            <p className="p-4 text-sm text-helper">No residents are marked behind or at risk.</p>
          ) : (
            <ul className="divide-y divide-line-soft">
              {behind.map((mentee) => (
                <li key={mentee.id}>
                  <Link href="/mentees" className={row}>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-sm font-semibold text-ink">{mentee.name}</span>
                      <span className="block font-mono text-xs text-helper">{mentee.registrationNumber}</span>
                    </span>
                    {mentee.overallCompletion !== null && (
                      <span className="shrink-0 text-sm font-semibold text-ink">{mentee.overallCompletion}%</span>
                    )}
                    <Badge variant={mentee.shortfallStatus === "behind" ? "destructive" : "secondary"} className="shrink-0 text-xs">
                      {mentee.shortfallStatus === "behind" ? "Behind" : "At risk"}
                    </Badge>
                    <ChevronRight className="h-4 w-4 shrink-0 text-helper" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
  );

  return (
    <>
      <CanopyExtension ownsTitle>
        <div className="fp-hod-canopy">
          <h2 className="fp-greeting">{userName || departmentName}</h2>
          {userName && <p className="fp-hod-subtitle">{departmentName}</p>}
        </div>
      </CanopyExtension>
      <div data-tour="hod-overview" className="mobile-portal-banner max-md:hidden! rounded-2xl bg-deep p-6 text-white shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <Badge className="bg-white/20 text-white border-forest/30 text-xs font-semibold mb-2">
            Head of Department Dashboard
          </Badge>
          <h2 className="text-2xl font-black">{departmentName}</h2>
          <p className="text-xs text-white mt-1">{userName} · Department overview</p>
        </div>
        {analyticsData && (
          <div className="flex items-center gap-3 flex-wrap">
            <div className="bg-deep/80 border border-forest p-3 rounded-xl text-center">
              <p className="text-lg font-black text-mint"><DemoCount value={analyticsData.totalStudents} /></p>
              <p className="text-[10px] text-white font-semibold uppercase">Residents</p>
            </div>
            {analyticsData.totalStudents > 0 && !hideTargets && (
              <div className="bg-deep/80 border border-forest p-3 rounded-xl text-center">
                <p className="text-lg font-black text-white"><DemoCount value={analyticsData.avgCompletion} />%</p>
                <p className="text-[10px] text-white font-semibold uppercase">Average progress</p>
              </div>
            )}
          </div>
        )}
      </div>

      {isMobile ? (
        <>
          <section className="fp-feature fp-hod-feature fp-hod-home-feature" aria-labelledby="fp-hod-progress-title">
            <div>
              <h3 id="fp-hod-progress-title" className="fp-hod-feature-title">Department progress</h3>
              {analyticsData && analyticsData.totalStudents > 0 && !hideTargets && (
                <div className="fp-hod-average">
                  <span className="fp-hod-average-ring">
                    <ProgressRing value={Math.max(0, Math.min(analyticsData.avgCompletion, 100))} strokeWidth={11} strokeClassName="fp-hod-ring-fill" />
                    <strong>{analyticsData.avgCompletion}%</strong>
                  </span>
                  <span>Average progress</span>
                </div>
              )}
              {analyticsData && <p className="mt-3">{analyticsData.totalStudents} {analyticsData.totalStudents === 1 ? "resident" : "residents"}</p>}
            </div>
            <HodFeatureIcon src="/mochi/clipboard.png"><ClipboardCheck /></HodFeatureIcon>
            {queue.status === "ready" && (
              <Link href="/review-queue" className="fp-btn fp-btn--ghost fp-hod-queue px-5">
                View queue <span className="tabular-nums">({queue.pendingCount})</span>
              </Link>
            )}
          </section>
          {!hideTargets && attentionCard}
          {waitingCard}
        </>
      ) : (
        <>{waitingCard}{!hideTargets && attentionCard}</>
      )}

      <WeeklyDigest />
    </>
  );
}
