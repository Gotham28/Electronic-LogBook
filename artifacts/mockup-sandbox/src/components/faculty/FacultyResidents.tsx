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
import { BookOpen } from "lucide-react";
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

export function FacultyResidents({ facultyRole, mentees, setSelectedMentee }: {
  facultyRole: string | undefined;
  mentees: any[];
  setSelectedMentee: (mentee: any) => void;
}) {
  // hideTrainingTargets: list residents without progress percentages or behind/at-risk badges.
  const hideTargets = Boolean(useDepartment().config?.enabledFeatures?.hideTrainingTargets);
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
          <div className="space-y-3 p-3 md:hidden">
            {mentees.map((m: any, index: number) => (
              <article
                key={m.id}
                className={`fp-resident-card fp-card ${isDemoMode() ? "demo-stagger-item" : ""}`}
                data-shortfall={m.shortfallStatus}
                style={isDemoMode() ? { "--demo-stagger-index": index } as React.CSSProperties : undefined}
              >
                <div className="fp-resident-card-heading">
                  <div className="min-w-0">
                    <h3 className="fp-resident-name">{m.name}</h3>
                    <p className="fp-resident-registration">{m.registrationNumber}</p>
                    {renderShortfallBadge(m.shortfallStatus)}
                  </div>
                  {!hideTargets && typeof m.overallCompletion === "number" && Number.isFinite(m.overallCompletion) && (
                    <ResidentProgressRing value={m.overallCompletion} />
                  )}
                  {!hideTargets && <div className="shrink-0">{renderShortfallBadge(m.shortfallStatus)}</div>}
                </div>
                {!hideTargets && m.overallCompletion == null && (
                  <p className="fp-resident-registration">Requirement Progress: Not configured</p>
                )}
                <Button
                  data-tour={index === 0 ? "faculty-view-logbook" : undefined}
                  onClick={() => {
                    setSelectedMentee(m);
                    toast.info(`Opening Logbook for ${m.name}`);
                  }}
                  aria-label={`View logbook for ${m.name}`}
                  className="fp-btn w-full gap-2"
                >
                  <BookOpen aria-hidden="true" className="h-4 w-4" /> View logbook
                </Button>
              </article>
            ))}
          </div>
          <div className="hidden md:block">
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
