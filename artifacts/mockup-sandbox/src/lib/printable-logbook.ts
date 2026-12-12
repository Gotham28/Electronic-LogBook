// The preview is read on either side of the section requests so a changed
// record can never be printed with a decision from another snapshot.
export async function loadPrintableRecord(id: number, demo: boolean, get: (path: string) => Promise<any>) {
  const scope = demo ? { enrolled: false } : await get("/api/completion/policy");
  if (typeof scope?.enrolled !== "boolean") throw new Error("Could not confirm department print settings.");
  const previewPath = "/api/completion/students/"+id+"/reviews/final?print=1";
  const preview = scope.enrolled ? await get(previewPath) : null;
  const [logsBundle, postings, assessments, thesisRes, certRes, appraisalsRes, monthlyRes] = await Promise.all([
    get(`/api/students/${id}/logs`),
    get(`/api/students/${id}/postings`),
    get(`/api/students/${id}/assessments`),
    get(`/api/students/${id}/thesis`),
    get(`/api/students/${id}/certifications`),
    get(`/api/appraisals/mine`),
    get(`/api/monthly-assessments/mine`),
  ]);

  const appraisalRows = Array.isArray(appraisalsRes) ? appraisalsRes : appraisalsRes?.data;
  if (!Array.isArray(appraisalRows)) throw new Error("Could not load quarterly appraisals.");
  const monthlyRows = Array.isArray(monthlyRes) ? monthlyRes : monthlyRes?.data;
  if (!Array.isArray(monthlyRows)) throw new Error("Could not load monthly evaluations.");
  const review = scope.enrolled ? await get(previewPath) : {
    configured: false,
    status: "Interim - no published completion policy",
    gaps: ["No published completion policy or final decision is available for this department. This logbook record does not certify completion."],
    months: [],
    progress: { targets: [] },
  };
  if (scope.enrolled) {
    const statuses = ["Review coverage not configured", "Suspended", "Interim", "Awaiting final review", "approved", "changes_requested"];
    const consistent = preview?.printToken && review?.printToken === preview.printToken && review.preview === preview.preview;
    const validReview = statuses.includes(review?.status) && typeof review.configured === "boolean" &&
      (review.configured ? Array.isArray(review.months) && Array.isArray(review.gaps) && typeof review.preview === "string"
        : review.status === "Review coverage not configured");
    const signed = review?.currentDecision;
    const validApproval = review?.status !== "approved" || (review.configured && review.gaps?.length === 0 &&
      signed?.outcome === "approved" && Number.isInteger(signed.signerId) && Number.isFinite(Date.parse(signed.decidedAt)) &&
      Number.isInteger(review.version));
    const sections = [logsBundle?.caseLogs, logsBundle?.procedureLogs, logsBundle?.academicLogs, logsBundle?.conferenceLogs, logsBundle?.clinicalWorkLogs,
      postings?.data ?? postings, assessments?.data ?? assessments, certRes];
    if (!consistent || !validReview || !validApproval || !logsBundle?.profile || !sections.every(Array.isArray) ||
        !thesisRes || !Object.hasOwn(thesisRes,"data")) {
      throw new Error("Logbook sections changed or could not be loaded. Retry to print.");
    }
  }
  if (!scope.enrolled && !demo && (await get("/api/completion/policy"))?.enrolled !== false) {
    throw new Error("Department print settings changed. Reload the record.");
  }
  return {
    studentId:id,
    review,
    pilot: scope.enrolled,
    profile: logsBundle.profile || null,
    cases: logsBundle.caseLogs || [],
    procs: logsBundle.procedureLogs || [],
    clinicalWorks: logsBundle.clinicalWorkLogs || [],
    academics: logsBundle.academicLogs || [],
    conferences: logsBundle.conferenceLogs || [],
    postings: Array.isArray(postings) ? postings : postings?.data || [],
    assessments: Array.isArray(assessments) ? assessments : assessments?.data || [],
    thesis: thesisRes.data || null,
    certifications: Array.isArray(certRes) ? certRes : [],
    appraisals: Array.isArray(appraisalsRes) ? appraisalsRes : appraisalsRes?.data || [],
    monthlyAssessments: monthlyRows,
  };
}
