import * as React from "react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DemoCount, DemoProgress } from "@/components/DemoMotion";
import { toast } from "sonner";
import { BookOpen, ChevronRight } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { CanopyExtension } from "@/components/layout/CanopyHeader";
import { isDemoMode } from "@/lib/session";
import { renderShortfallBadge } from "./badges";
import { useDepartment } from "@/lib/department-context";

export function ResidentProgressRing({ value }: { value: number }) {
  const fill = Math.min(100, Math.max(0, value));
  return (
    <span
      className="fp-resident-ring"
      style={{ "--resident-completion": `${fill}%` } as React.CSSProperties}
    >
      <span className="sr-only">Requirement progress </span>
      <span>{value}%</span>
    </span>
  );
}

export function FacultyResidents({ facultyRole, mentees, setSelectedMentee, hideHeading = false, summaryAction, renderCardAction }: {
  facultyRole: string | undefined;
  mentees: any[];
  setSelectedMentee: (mentee: any) => void;
  /** Phone only: the HOD Members page owns the heading. */
  hideHeading?: boolean;
  /** Phone only: rendered inside the dark summary card (HOD Members "Add resident"). */
  summaryAction?: React.ReactNode;
  /** Phone only: per-card account menu. Rendered beside, never inside, the card button. */
  renderCardAction?: (mentee: any) => React.ReactNode;
}) {
  // hideTrainingTargets: list residents without progress percentages or behind/at-risk badges.
  const hideTargets = Boolean(useDepartment().config?.enabledFeatures?.hideTrainingTargets);
  const isMobile = useIsMobile();

  const [filter, setFilter] = React.useState<"all" | "behind" | "at_risk" | "on_track">("all");

  if (isMobile) {
    // AGENTS.md sec 7: counts and chips only when every row carries a real status; never zeros on failure.
    const allHaveStatus = mentees.length > 0 && mentees.every((m: any) => typeof m.shortfallStatus === "string");
    const showStatus = !hideTargets && allHaveStatus
      && mentees.some((m: any) => m.shortfallStatus !== "not_tracked");
    const behindCount = mentees.filter((m: any) => m.shortfallStatus === "behind").length;
    const atRiskCount = mentees.filter((m: any) => m.shortfallStatus === "at_risk").length;
    const onTrackCount = mentees.filter((m: any) => m.shortfallStatus === "on_track").length;
    const activeFilter = showStatus ? filter : "all";
    const visible = activeFilter === "all" ? mentees : mentees.filter((m: any) => m.shortfallStatus === activeFilter);
    const chips: { key: typeof filter; label: string }[] = [
      { key: "all", label: "All" },
      { key: "behind", label: "Behind" },
      { key: "at_risk", label: "At risk" },
      { key: "on_track", label: "On track" },
    ];
    return (
      <>
        {!hideHeading && <CanopyExtension ownsTitle>
          <div className="fp-pp-heading">
            <img className="fp-pp-mochi" src={`${import.meta.env.BASE_URL}fresh/mochi-clipboard.png`} alt=""
              onError={(event) => {
                const image = event.currentTarget;
                if (image.getAttribute("src") === "/mochi/clipboard.png") image.hidden = true;
                else image.src = "/mochi/clipboard.png";
              }} />
            <div className="min-w-0 flex-1">
              <h1 className="fp-greeting">Residents</h1>
              <p className="fp-subtle">Progress toward training minimums.</p>
            </div>
          </div>
        </CanopyExtension>}
        <div data-tour="faculty-progress-list" className="fp-fr-stack">
          {(mentees.length > 0 || summaryAction) && (
            <section className="fp-fr-summary" aria-label="Residents summary">
              <div className="fp-fr-summary-main">
                <p className="fp-fr-summary-text">{mentees.length > 0 ? `${mentees.length} resident${mentees.length === 1 ? "" : "s"}` : "No residents yet"}</p>
                {showStatus && (
                  <div className="fp-fr-summary-pills">
                    <span className="fp-fr-sum-pill fp-fr-sum-pill--behind">{behindCount} behind</span>
                    <span className="fp-fr-sum-pill">{atRiskCount} at risk</span>
                    <span className="fp-fr-sum-pill">{onTrackCount} on track</span>
                  </div>
                )}
              </div>
              {summaryAction && <div className="fp-fr-summary-action">{summaryAction}</div>}
            </section>
          )}
          {showStatus && (
            <div className="fp-fr-chips" role="group" aria-label="Filter residents by status">
              {chips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  className="fp-fr-chip"
                  aria-pressed={activeFilter === chip.key}
                  onClick={() => setFilter(chip.key)}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          )}
          <ul className="fp-fr-list" aria-label="Residents">
            {visible.map((m: any, index: number) => {
              const counts = m.logCounts;
              const hasCounts = counts && [counts.cases, counts.procs, counts.acad].every((n: any) => typeof n === "number" && Number.isFinite(n));
              const initials = String(m.name ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((p: string) => p[0]).join("").toUpperCase();
              const cardAction = renderCardAction?.(m);
              return (
                <li
                  key={m.id}
                  className={`fp-fr-item${cardAction ? " fp-fr-item--action" : ""}${isDemoMode() ? " demo-stagger-item" : ""}`}
                  style={isDemoMode() ? { "--demo-stagger-index": index } as React.CSSProperties : undefined}
                >
                  <button
                    type="button"
                    data-tour={index === 0 ? "faculty-view-logbook" : undefined}
                    data-shortfall={m.shortfallStatus}
                    className="fp-fr-card"
                    onClick={() => setSelectedMentee(m)}
                    aria-label={`View logbook for ${m.name}`}
                  >
                    <span className="fp-fr-card-head">
                      <span className="fp-fr-avatar" aria-hidden="true">{initials}</span>
                      <span className="fp-fr-id">
                        <span className="fp-fr-name">{m.name}</span>
                        <span className="fp-fr-reg">{m.registrationNumber}</span>
                        {!hideTargets && <span className="fp-fr-pill">{renderShortfallBadge(m.shortfallStatus)}</span>}
                        {!hideTargets && m.overallCompletion == null && (
                          <span className="fp-fr-reg">Requirement progress: Not configured</span>
                        )}
                      </span>
                      {!hideTargets && typeof m.overallCompletion === "number" && Number.isFinite(m.overallCompletion) && (
                        <ResidentProgressRing value={m.overallCompletion} />
                      )}
                    </span>
                    <span className="fp-fr-foot">
                      <span>{hasCounts ? `${counts.cases} verified cases · ${counts.procs} procedures · ${counts.acad} academic` : ""}</span>
                      <ChevronRight aria-hidden="true" className="fp-fr-chevron" size={18} />
                    </span>
                  </button>
                  {cardAction && <div className="fp-fr-card-action">{cardAction}</div>}
                </li>
              );
            })}
          </ul>
        </div>
      </>
    );
  }

  return (
    <>
      <Card className="fp-residents-notice border-line-soft bg-mist">
        <CardContent className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
          <div>
            <p className="font-bold text-ink">Privacy-protected student access</p>
            <p className="mt-1 text-xs text-soft-ink">
              {facultyRole === "hod"
                ? "As HOD, you can inspect progress and complete logbooks for every approved student in your department."
                : "Progress is visible department-wide; detailed entries are limited to logs explicitly sent to you."}
            </p>
          </div>
        </CardContent>
      </Card>
      <Card data-tour="faculty-progress-list" className="fp-residents-list border border-line-soft shadow-xs bg-white">
        <CardHeader className="pb-3 border-b border-line-soft">
          <CardTitle className="text-base font-bold text-ink">{hideTargets ? "All PG Students" : "All PG Students Progress"}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div>
            <Table>
            <TableHeader className="bg-mist">
              <TableRow>
                <TableHead className="text-xs font-semibold">Resident Name</TableHead>
                {!hideTargets && <TableHead className="text-xs font-semibold">Requirement Progress</TableHead>}
                {!hideTargets && <TableHead className="text-xs font-semibold">Shortfall Status</TableHead>}
                <TableHead className="text-xs font-semibold text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mentees.map((m: any, index: number) => (
                <TableRow key={m.id} className={isDemoMode() ? "demo-stagger-item" : undefined} style={isDemoMode() ? { "--demo-stagger-index": index } as React.CSSProperties : undefined}>
                  <TableCell className="font-bold text-xs text-ink">
                    {m.name}
                    <p className="text-[11px] text-helper font-normal">{m.registrationNumber}</p>
                  </TableCell>
                  {!hideTargets && <TableCell className="text-xs w-48">
                    {m.overallCompletion !== null && m.overallCompletion !== undefined ? (
                      <>
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <span className="font-semibold text-ink"><DemoCount value={m.overallCompletion} suffix="%" /></span>
                        </div>
                        <DemoProgress value={m.overallCompletion} className="h-2" />
                      </>
                    ) : (
                      <span className="text-helper">Not configured</span>
                    )}
                  </TableCell>}
                  {!hideTargets && <TableCell>{renderShortfallBadge(m.shortfallStatus)}</TableCell>}
                  <TableCell className="text-right">
                    <Button
                      data-tour={index === 0 ? "faculty-view-logbook" : undefined}
                      onClick={() => {
                        setSelectedMentee(m);
                        toast.info(`Opening Logbook for ${m.name}`);
                      }}
                      size="sm"
                      variant="outline"
                      className="text-xs text-forest border-line font-semibold gap-1.5"
                    >
                      <BookOpen className="h-3.5 w-3.5" /> View Logbook
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
