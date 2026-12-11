import { Link } from "wouter";
import { ChevronRight, FileText } from "lucide-react";
import { ProfessorPortal } from "@/components/ProfessorPortal";
import type { HodReviewSegment } from "@/lib/hod-views";

const REVIEW_SEGMENTS: { id: HodReviewSegment; label: string; href: string; portalTab: string }[] = [
  { id: "entries", label: "Entries", href: "/review-queue", portalTab: "review-queue" },
  { id: "assessments", label: "Assessments", href: "/assessments", portalTab: "assessments" },
  { id: "attendance", label: "Attendance", href: "/daily-attendance", portalTab: "daily-attendance" },
];

/** Segmented control whose segments are routes, shared by the HOD Review and Members views. */
export function RouteSegments({ label, active, segments }: {
  label: string;
  active: string;
  segments: { id: string; label: string; href: string }[];
}) {
  return (
    <nav aria-label={label} className="grid grid-cols-3 gap-1 rounded-xl border border-line-soft bg-white p-1 shadow-sm">
      {segments.map((segment) => (
        <Link
          key={segment.id}
          href={segment.href}
          aria-current={segment.id === active ? "page" : undefined}
          className={`flex min-h-11 min-w-0 items-center justify-center rounded-lg px-1 text-center text-xs font-semibold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm ${
            segment.id === active ? "bg-forest text-white" : "text-helper hover:bg-mist"
          }`}
        >
          {segment.label}
        </Link>
      ))}
    </nav>
  );
}

export function HodReview({ segment, attendanceEnabled, psychiatryEnabled }: {
  segment: HodReviewSegment;
  attendanceEnabled: boolean;
  psychiatryEnabled: boolean;
}) {
  const current = REVIEW_SEGMENTS.find((item) => item.id === segment) ?? REVIEW_SEGMENTS[0];

  return (
    <div className="space-y-4">
      <RouteSegments label="Review sections" active={segment} segments={REVIEW_SEGMENTS} />

      {segment === "entries" && psychiatryEnabled && (
        <Link href="/psychiatry/reviews" className="flex min-h-14 items-center gap-3 rounded-xl border border-line-soft bg-white px-4 py-3 text-sm font-medium text-ink shadow-sm hover:bg-mist">
          <FileText className="h-5 w-5 shrink-0 text-forest" aria-hidden="true" />
          <span className="min-w-0 flex-1">Psychiatry reviews</span>
          <ChevronRight className="h-4 w-4 shrink-0 text-helper" aria-hidden="true" />
        </Link>
      )}

      {segment === "attendance" && !attendanceEnabled ? (
        <p className="rounded-xl border border-line-soft bg-white p-6 text-center text-sm text-helper">
          Attendance is not turned on for this department.
        </p>
      ) : (
        <ProfessorPortal key={current.portalTab} activeTab={current.portalTab} embedded />
      )}
    </div>
  );
}
