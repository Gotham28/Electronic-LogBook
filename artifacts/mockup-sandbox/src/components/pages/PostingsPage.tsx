import * as React from "react";
import { CalendarDays, PlusCircle, Edit3 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { statusBadgeClasses } from "@/lib/status-styles";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PostingAttachments } from "@/components/PostingAttachments";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { formatLogbookDate, todayForInput } from "@/lib/logbook-config";
import { useDepartment, type CatalogItem, type PostingScheduleRow } from "@/lib/department-context";

type PostingName = string;

type Posting = {
  id: number;
  ward: PostingName;
  startDate: string;
  endDate: string;
  supervisorId: number | null;
  supervisorName: string;
  status: "pending" | "verified" | "rejected";
  facultyRemarks: string | null;
};

import { apiGet, apiPost, apiPatch } from "@/lib/apiClient";
import { getCurrentUser, isDemoMode } from "@/lib/session";
import { isLogCreateEligible, useLogCreateIntent } from "@/lib/log-create-navigation";
import { voiceLogAiFillableKeys, type VoiceLogExtractResponse } from "@workspace/api-zod";
import { VoiceLogRecorder } from "@/components/VoiceLogRecorder";
import { FreshFormSection } from "@/components/forms/FreshFormShell";
import { useIsMobile } from "@/hooks/use-mobile";
import { CanopyExtension } from "@/components/layout/CanopyHeader";
import { mergeGenericVoiceFields } from "@/lib/voiceLogMerge";

const OTHER_POSTING = "__other_posting__";

// `mochiWrite` is opt-in because the Psychiatry workspace renders this page without it.
export function PostingsPage({ mochiWrite = false }: { mochiWrite?: boolean } = {}) {
  const isMobile = useIsMobile();
  const { postings: postingOptions, config, postingSchedule, label, academicLogbook } = useDepartment();
  const postingLabelTitle = label("postings.unitTitle");
  const postingLabelLower = label("postings.unitPhrase");
  const [open, setOpen] = React.useState(false);
  const [postings, setPostings] = React.useState<Posting[]>([]);
  const [isSavingPosting, setIsSavingPosting] = React.useState(false);
  const postingSubmitInFlight = React.useRef(false);
  const user = React.useMemo(() => getCurrentUser(), []);
  useLogCreateIntent(["posting"], () => {
    setEditId(null);
    setWard("");
    setOtherWard("");
    setStartDate(todayForInput());
    setEndDate(todayForInput());
    setSupervisorId("");
    setOpen(true);
  }, {
    targetPath: "/postings",
    open,
    ready: Boolean(config),
    eligible: isLogCreateEligible({
      action: "posting",
      targetPath: "/postings",
      isStudent: user?.role === "student",
      config,
      demoMode: isDemoMode(),
      academicLogbook,
    }),
  });
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [professors, setProfessors] = React.useState<any[]>([]);

  // Form State
  const [ward, setWard] = React.useState<PostingName>("");
  const [otherWard, setOtherWard] = React.useState("");
  const [startDate, setStartDate] = React.useState(todayForInput());
  const [endDate, setEndDate] = React.useState(todayForInput());
  const [supervisorId, setSupervisorId] = React.useState("");
  const [editId, setEditId] = React.useState<number | null>(null);
  const isResubmitting = editId !== null && postings.some((item) => item.id === editId && item.status === "rejected");

  const isFreeTextWard = Boolean(config?.enabledFeatures?.freeTextPostingUnit);
  const allowOtherPosting = !isFreeTextWard && config?.enabledFeatures?.postingOtherOption === true;
  const catalogValues = new Set(postingOptions.map((o) => o.value));
  const isOtherSelected = ward === OTHER_POSTING;
  const showCatalogSuggestions = isFreeTextWard && config?.enabledFeatures?.suggestLogbookCatalogOptions === true;
  // Free-text postings still offer an optional supervisor and show the Supervisor and Status columns when this is on.
  const freeTextPostingSupervisor = Boolean(config?.enabledFeatures?.freeTextPostingSupervisor);
  const showAttachments = config?.enabledFeatures?.postingAttachments === true && !user?.isDemoMode;

  const fetchPostings = React.useCallback(async () => {
    if (!user?.studentProfileId) return;
    setLoading(true);
    setError(null);
    try {
      const resp = await apiGet(`/api/students/${user.studentProfileId}/postings`);
      setPostings(resp.data || []);
    } catch (e: any) {
      toast.error("Failed to fetch postings");
      // AGENTS.md sec 7 (SEC-17): postings stays [] on failure, which otherwise renders
      // identically to "you genuinely have none yet" - and invites adding a duplicate.
      setError(e?.message || "Could not load your postings");
    } finally {
      setLoading(false);
    }
  }, [user?.studentProfileId]);

  React.useEffect(() => {
    fetchPostings();
    if (user?.departmentId) {
      apiGet(`/api/departments/${user.departmentId}/professors`).then(setProfessors).catch(console.error);
    }
  }, [fetchPostings, user?.departmentId]);

  const applyMochiDraft = (result: VoiceLogExtractResponse, earlierDraft: Readonly<Record<string, string>>) => {
    if (result.logType !== "posting") return;
    const today = todayForInput();
    const replaceable: Record<string, string> = { ...(editId ? {} : { startDate: today, endDate: today }), ...earlierDraft };
    const draft = { ...result.fields };
    if (!isFreeTextWard && !catalogValues.has(draft.ward ?? "")) draft.ward = null;
    const { next } = mergeGenericVoiceFields({ ward, startDate, endDate }, draft, voiceLogAiFillableKeys("posting"), replaceable);
    setWard(next.ward);
    setStartDate(next.startDate);
    setEndDate(next.endDate);
  };

  const openEditPosting = (item: Posting) => {
    setEditId(item.id);
    if (!isFreeTextWard && postingOptions.length > 0 && !catalogValues.has(item.ward)) {
      setWard(OTHER_POSTING);
      setOtherWard(item.ward);
    } else {
      setWard(item.ward);
      setOtherWard("");
    }
    setStartDate(item.startDate);
    setEndDate(item.endDate);
    setSupervisorId(item.supervisorId === null ? "none" : String(item.supervisorId));
    setOpen(true);
  };

  const showStatusAndSupervisor = !isFreeTextWard || freeTextPostingSupervisor;
  const statusLabel = (status: Posting["status"]) => (status === "verified" ? "Verified" : status === "rejected" ? "Rejected" : "Pending");
  const verifiedCount = postings.filter((item) => item.status === "verified").length;
  const pendingCount = postings.filter((item) => item.status === "pending").length;
  const rejectedCount = postings.filter((item) => item.status === "rejected").length;
  const summaryParts = [
    `${postings.length} ${postings.length === 1 ? "posting" : "postings"}`,
    ...[
      verifiedCount > 0 ? `${verifiedCount} verified` : null,
      pendingCount > 0 ? `${pendingCount} pending` : null,
      rejectedCount > 0 ? `${rejectedCount} rejected` : null,
    ].filter((part): part is string => part !== null),
  ];

  const handleAddPosting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (postingSubmitInFlight.current) return;
    if (!user?.studentProfileId) return;

    const finalWard = isOtherSelected ? otherWard.trim() : ward;
    if (!finalWard || !startDate || !endDate || (!isFreeTextWard && !supervisorId)) {
      toast.error("Please fill in all required fields");
      return;
    }

    postingSubmitInFlight.current = true;
    setIsSavingPosting(true);
    try {
      const finalSupervisorId = isFreeTextWard ? (supervisorId && supervisorId !== "none" ? supervisorId : undefined) : supervisorId;
      if (editId) {
        await apiPatch(`/api/students/${user.studentProfileId}/postings/${editId}`, { ward: finalWard, startDate, endDate, supervisorId: finalSupervisorId });
        toast.success(isResubmitting ? "Posting resubmitted for review" : "Posting updated successfully");
      } else {
        await apiPost(`/api/students/${user.studentProfileId}/postings`, { ward: finalWard, startDate, endDate, supervisorId: finalSupervisorId });
        toast.success("Posting added successfully");
      }
      await fetchPostings();
      setOpen(false);
      setEditId(null);
      setStartDate(todayForInput());
      setEndDate(todayForInput());
    } catch (e: any) {
      toast.error(e.message || "Failed to add posting");
    } finally {
      postingSubmitInFlight.current = false;
      setIsSavingPosting(false);
    }
  };

  return (
    <div className="fp-shared-page fp-postings-page space-y-6 pb-12">
      <CanopyExtension ownsTitle>
        <div className="fp-pp-heading">
          <img className="fp-pp-mochi" src={`${import.meta.env.BASE_URL}fresh/mochi-clipboard.png`} alt=""
            onError={(event) => {
              const image = event.currentTarget;
              if (image.getAttribute("src") === "/mochi/clipboard.png") image.hidden = true;
              else image.src = "/mochi/clipboard.png";
            }} />
          <div className="min-w-0 flex-1">
            <h1 className="fp-greeting">Postings &amp; rotations</h1>
            <p className="fp-subtle">Track your individual {postingLabelLower}s.</p>
          </div>
        </div>
      </CanopyExtension>
      <div className="hidden flex-col justify-between gap-4 md:flex md:flex-row md:items-end">
        <div>
          <p className="page-eyebrow flex items-center gap-2">Student-managed clinical training</p>
          <h2 className="page-title mt-1">Postings &amp; rotations</h2>
          <p className="mt-2 text-sm text-helper">Track your individual {postingLabelLower}s.</p>
        </div>
        <Dialog open={open} onOpenChange={(val) => {
          setOpen(val);
          if (!val) { setWard(""); setOtherWard(""); setStartDate(todayForInput()); setEndDate(todayForInput()); setSupervisorId(""); setEditId(null); }
        }}>
          <DialogTrigger asChild>
            <Button>
              <PlusCircle className="h-4 w-4 mr-2" /> Add posting
            </Button>
          </DialogTrigger>
          <DialogContent data-mobile-form={isMobile || undefined} className="fp-form-dialog fp-form-entry sm:max-w-[425px]">
            <DialogHeader>
              <DialogTitle>{isResubmitting ? "Resubmit Posting" : editId ? "Edit Posting" : "Add Posting"}</DialogTitle>
              <DialogDescription>
                {isResubmitting ? "Update the posting details and send it back for review." : editId ? "Update this pending posting before it is accepted." : `Log a new ${postingLabelLower}.`}
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleAddPosting} className="space-y-4">
              {mochiWrite && user?.studentProfileId ? (
                <VoiceLogRecorder studentId={user.studentProfileId} logType="posting" disabled={isSavingPosting} onExtracted={applyMochiDraft} freshForm={isMobile} />
              ) : null}
              <FreshFormSection mobile={isMobile}>
                <div className="space-y-2">
                  <Label>{postingLabelTitle}</Label>
                  {isFreeTextWard ? (
                    <>
                      {showCatalogSuggestions && postingOptions.length > 0 && (
                        <Select value="" onValueChange={setWard}>
                          <SelectTrigger aria-label="Suggested rotations"><SelectValue placeholder="Choose a rotation or enter one below" /></SelectTrigger>
                          <SelectContent>
                            {postingOptions.map((option) => (
                              <SelectItem key={option.id} value={option.value}>{option.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                      <Input aria-label={postingLabelTitle} value={ward} onChange={e => setWard(e.target.value)} required placeholder={`Enter ${postingLabelLower}`} />
                    </>
                  ) : (
                    <>
                      {!postingOptions.length && <p className="text-xs text-helper">Your HOD has not configured postings yet.</p>}
                      <Select value={ward} onValueChange={(val: any) => setWard(val)}>
                        <SelectTrigger aria-label={postingLabelTitle}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {postingOptions.map((opt) => (
                            <SelectItem key={opt.id} value={opt.value}>{opt.name}</SelectItem>
                          ))}
                          {(allowOtherPosting || isOtherSelected) && (
                            <SelectItem value={OTHER_POSTING}>Other</SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                      {isOtherSelected && (
                        <Input
                          value={otherWard}
                          onChange={(e) => setOtherWard(e.target.value)}
                          required
                          maxLength={160}
                          placeholder={`Enter ${postingLabelLower} name`}
                          aria-label={`Other ${postingLabelLower} name`}
                        />
                      )}
                    </>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-4" data-form-posting-dates>
                  <div className="space-y-2">
                    <Label>Start Date</Label>
                    <Input aria-label="Start Date" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} required />
                  </div>
                  <div className="space-y-2">
                    <Label>End Date</Label>
                    <Input aria-label="End Date" type="date" value={endDate} onChange={e => setEndDate(e.target.value)} required />
                  </div>
                </div>
                {(!isFreeTextWard || (freeTextPostingSupervisor && professors.length > 0)) && (
                  <div className="space-y-2">
                    <Label>Supervisor (Unit Chief) {isFreeTextWard && <span className="text-helper font-normal text-xs">(optional)</span>}</Label>
                    <Select value={supervisorId} onValueChange={setSupervisorId}>
                      <SelectTrigger aria-label="Supervisor (Unit Chief)"><SelectValue placeholder={isFreeTextWard ? "Select faculty member (optional)" : "Select faculty member"} /></SelectTrigger>
                      <SelectContent>
                        {isFreeTextWard && <SelectItem value="none">None</SelectItem>}
                        {professors.map(p => <SelectItem key={p.id} value={String(p.id)}>{p.fullName}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </FreshFormSection>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={isSavingPosting}>
                  {isSavingPosting ? "Saving…" : isResubmitting ? "Resubmit for review" : editId ? "Save changes" : "Save Posting"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {postingSchedule.length > 0 && <PostingScheduleCard schedule={postingSchedule} postingOptions={postingOptions} />}

      <div className="fp-pp-stack md:hidden">
        <button type="button" className="fp-btn fp-pp-add" onClick={() => setOpen(true)}>
          <PlusCircle className="mr-2 h-4 w-4" aria-hidden="true" /> Add posting
        </button>
        {loading ? (
          <div role="status" className="fp-card fp-pp-item text-center fp-subtle">Loading...</div>
        ) : error ? (
          <MochiFetchError
            title="Unable to load posting records"
            message={error}
            onRetry={fetchPostings}
            retrying={loading}
            scope="postings"
            className="min-h-0"
          />
        ) : postings.length === 0 ? (
          <div className="fp-card fp-pp-item fp-pp-empty">
            <p className="fp-section-title">No postings logged</p>
            <p className="fp-subtle">Add your current {postingLabelLower} and keep the timeline readable for review.</p>
          </div>
        ) : (
          <>
            <section className="fp-feature fp-pp-summary" aria-label="Postings summary">
              <p className="fp-pp-summary-text">{summaryParts.join(" · ")}</p>
            </section>
            <ul className="fp-pp-list" aria-label="Posting records">
              {postings.map((item, index) => (
                <li key={item.id || index} className="fp-card fp-pp-item">
                  <div className="fp-pp-item-head">
                    <h2 className="fp-pp-item-title">{item.ward}</h2>
                    {showStatusAndSupervisor && (
                      <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusBadgeClasses(item.status)}`}>
                        {statusLabel(item.status)}
                      </span>
                    )}
                  </div>
                  <p className="fp-pp-item-meta">{formatLogbookDate(item.startDate)} – {formatLogbookDate(item.endDate)}</p>
                  {showStatusAndSupervisor && item.supervisorName && <p className="fp-pp-item-meta">Supervisor: {item.supervisorName}</p>}
                  {item.facultyRemarks && (item.status === "rejected" || !isFreeTextWard) && (
                    <p className="fp-pp-item-remark">{item.status === "rejected" ? "Reviewer: " : "Remark: "}{item.facultyRemarks}</p>
                  )}
                  {showAttachments && user?.studentProfileId && (
                    <PostingAttachments studentId={user.studentProfileId} postingId={item.id}
                      editable={item.status === "pending" || item.status === "rejected"} />
                  )}
                  {(item.status === "pending" || item.status === "rejected") && (
                    <button type="button" className="fp-btn fp-btn--ghost fp-pp-edit" onClick={() => openEditPosting(item)}>
                      <Edit3 className="mr-2 h-4 w-4" aria-hidden="true" /> {item.status === "rejected" ? "Resubmit" : "Edit"}
                      <span className="sr-only"> {item.ward}</span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <Card className="hidden border-card-edge bg-card md:block">
        <CardHeader className="border-b border-card-edge">
          <CardTitle className="text-lg">Posting Records</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
             <div className="p-8 text-center text-helper">Loading...</div>
          ) : error ? (
            <div className="p-4 sm:p-6">
              <MochiFetchError
                title="Unable to load posting records"
                message={error}
                onRetry={fetchPostings}
                retrying={loading}
                scope="postings"
                className="min-h-0 border-none shadow-none"
              />
            </div>
          ) : postings.length === 0 ? (
            <Empty className="py-14">
              <EmptyHeader>
                <EmptyMedia variant="icon"><CalendarDays className="h-6 w-6" /></EmptyMedia>
                <EmptyTitle>No postings logged</EmptyTitle>
                <EmptyDescription>Add your current {postingLabelLower} and keep the timeline readable for review.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button onClick={() => setOpen(true)}>Add posting</Button>
              </EmptyContent>
            </Empty>
          ) : (
            <Table>
              <TableHeader className="bg-mist">
                <TableRow>
                  <TableHead>{postingLabelTitle}</TableHead>
                  <TableHead>Start Date</TableHead>
                  <TableHead>End Date</TableHead>
                  {(!isFreeTextWard || freeTextPostingSupervisor) && <TableHead>Supervisor</TableHead>}
                  {(!isFreeTextWard || freeTextPostingSupervisor) && <TableHead>Status</TableHead>}
                  {showAttachments && <TableHead>Files</TableHead>}
                  <TableHead className="text-right">{isFreeTextWard ? "Action" : "Faculty Remarks"}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {postings.map((item, index) => (
                  <TableRow key={item.id || index}>
                    <TableCell className="font-medium text-ink">{item.ward}</TableCell>
                    <TableCell>{formatLogbookDate(item.startDate)}</TableCell>
                    <TableCell>{formatLogbookDate(item.endDate)}</TableCell>
                    {(!isFreeTextWard || freeTextPostingSupervisor) && <TableCell>{item.supervisorName || "—"}</TableCell>}
                    {(!isFreeTextWard || freeTextPostingSupervisor) && (
                      <TableCell>
                        <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusBadgeClasses(item.status)}`}>
                          {item.status === "verified" ? "Verified" : item.status === "rejected" ? "Rejected" : "Pending"}
                        </span>
                      </TableCell>
                    )}
                    {showAttachments && user?.studentProfileId && (
                      <TableCell>
                        <PostingAttachments studentId={user.studentProfileId} postingId={item.id}
                          editable={item.status === "pending" || item.status === "rejected"} />
                      </TableCell>
                    )}
                    <TableCell className="text-right max-w-[220px]">
                      {item.status === "pending" || item.status === "rejected" ? (
                        <div className="flex flex-col items-end gap-1">
                          <Button variant="ghost" size="sm" className="text-forest hover:text-forest hover:bg-mist" onClick={() => openEditPosting(item)}>
                            <Edit3 className="h-4 w-4" /> {item.status === "rejected" ? "Resubmit" : "Edit"}
                          </Button>
                          {item.status === "rejected" && item.facultyRemarks && (
                            <span title={item.facultyRemarks} className="block max-w-[220px] truncate text-xs text-status-foreground">
                              Reviewer: {item.facultyRemarks}
                            </span>
                          )}
                        </div>
                      ) : !isFreeTextWard ? (
                        (item as any).facultyRemarks ? (
                          <span
                            title={(item as any).facultyRemarks}
                            className="block truncate cursor-help text-sm font-medium text-soft-ink"
                          >
                            {(item as any).facultyRemarks}
                          </span>
                        ) : (
                          <span className="text-xs text-helper">No remark</span>
                        )
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];

function PostingScheduleCard({ schedule, postingOptions }: { schedule: PostingScheduleRow[]; postingOptions: CatalogItem[] }) {
  const names = new Map(postingOptions.map((option) => [option.value, option.name]));
  const years = Array.from(new Set(schedule.map((row) => row.trainingYear))).sort((a, b) => a - b);
  return (
    <Card className="border-card-edge bg-card">
      <CardHeader className="border-b border-card-edge">
        <CardTitle className="text-lg">Posting schedule</CardTitle>
        <p className="text-sm text-helper">The planned rotation for each year of training, set by your department.</p>
      </CardHeader>
      <CardContent className="grid gap-4 p-4 md:grid-cols-3">
        {years.map((year) => {
          const rows = schedule.filter((row) => row.trainingYear === year);
          const total = rows.reduce((sum, row) => sum + row.months, 0);
          return (
            <section key={year} className="rounded-xl border border-line-soft bg-white" aria-label={`Year ${year} postings`}>
              <header className="flex items-baseline justify-between border-b border-line-soft px-4 py-3">
                <h3 className="text-sm font-semibold text-ink">Year {ROMAN[year - 1] ?? year}</h3>
                <span className="text-xs text-helper">{total} {total === 1 ? "month" : "months"}</span>
              </header>
              <ul className="divide-y divide-line-soft">
                {rows.map((row) => (
                  <li key={row.postingValue} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
                    <span className="text-ink">{names.get(row.postingValue) ?? row.postingValue}</span>
                    <Badge variant="secondary" className="shrink-0">{row.months} {row.months === 1 ? "month" : "months"}</Badge>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}
