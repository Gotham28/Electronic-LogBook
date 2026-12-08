import { demoData, getActiveDemoProfile, getDemoResident, getSelectedDemoResident } from "./demoDepartments";
import { DEMO_NOT_HANDLED } from "./demoSettings";
import { getCurrentUser } from "./session";
import { psychiatryPages } from "../../../../lib/api-zod/src/psychiatry-workspace";
import { resolvePsychiatryDiagnosis } from "../../../../lib/api-zod/src/psychiatry-short-cases";
import {
  computeMonthlyAssessmentTotal,
  monthlyAssessmentCreateSchema,
  monthlyAssessmentPatchSchema,
} from "../../../../lib/api-zod/src/monthly-assessments";

let nextId = Date.now();
const newId = () => ++nextId;
const staffName = (id: unknown) => demoData.professors.find((person) => person.id === Number(id))?.name ?? "";

export function handleDemoResources(method: string, path: string, body?: any): unknown {
  const route = path.split("?")[0];
  const user = getCurrentUser()!;
  const data = getActiveDemoProfile();
  if (route === "/api/auth/logout" && method === "POST") return { success: true };
  if (route === "/api/arogya/usage" && method === "POST") return { success: true };
  if (route === "/api/announcements/current" && method === "GET") return [];
  if (route === "/api/completion/policy" && method === "GET") return { enrolled: false };
  const conferenceReview = route.match(/^\/api\/logs\/conference\/(\d+)\/review$/);
  if (conferenceReview && method === "PATCH") {
    const entry = data.residents.flatMap((resident) => resident.conferences).find((row) => row.id === Number(conferenceReview[1]));
    if (!entry) throw new Error("Demo conference not found.");
    Object.assign(entry, { status: body.status, facultyRemarks: body.comments ?? "", reviewedBy: user.id, reviewedAt: new Date().toISOString() });
    return { success: true, id: entry.id };
  }
  if (route === "/api/arogya/progress-gaps" && method === "GET") {
    const resident = getSelectedDemoResident();
    const { config, procedures, clinicalWorkCategories } = data.departmentCatalog;
    const verified = (rows: any[]) => rows.filter((row) => row.status === "verified").length;
    const gaps = [
      ...(!config.enabledFeatures.hideCaseLogs && config.requiredCases ? [{ label: "Cases", verified: verified(resident.logs.cases), target: config.requiredCases }] : []),
      ...(!config.enabledFeatures.hideProcedureLogs && config.requiredProcedures ? [{ label: "Procedures", verified: verified(resident.logs.procedures), target: config.requiredProcedures }] : []),
      ...(config.requiredAcademic ? [{ label: "Academic Activities", verified: verified(resident.logs.academics), target: config.requiredAcademic }] : []),
      ...(config.enabledFeatures.clinicalWorks ? [{ label: "Clinical work", verified: verified(resident.logs.clinicalWorks), target: clinicalWorkCategories.reduce((sum, item) => sum + item.required, 0) }] : []),
      ...(!config.enabledFeatures.hideProcedureLogs ? procedures.filter((item) => item.required > 0).map((item) => ({ label: `${item.group}: ${item.name}`,
        verified: verified(resident.logs.procedures.filter((row) => row.procedureName === item.name && row.group === item.group)), target: item.required })) : []),
    ];
    return { gaps: gaps.filter((gap) => gap.verified < gap.target) };
  }
  const logsMatch = route.match(/^\/api\/students\/(\d+)\/logs$/);
  const dashboardMatch = route.match(/^\/api\/students\/(\d+)\/dashboard$/);
  if (dashboardMatch && method === "GET") {
    const resident = getDemoResident(dashboardMatch[1]);
    const config = data.departmentCatalog.config;
    return { student: resident.student, categories: [
      { id: "cases", rows: resident.logs.cases, required: config.requiredCases },
      { id: "procedures", rows: resident.logs.procedures, required: config.requiredProcedures },
      { id: "academics", rows: resident.logs.academics, required: config.requiredAcademic },
      { id: "clinicalWorks", rows: resident.logs.clinicalWorks, required: null },
    ].map(({ id, rows, required }) => ({ id, required, logged: rows.filter((row) => row.status !== "rejected").length,
      verified: rows.filter((row) => row.status === "verified").length })) };
  }
  if (logsMatch && method === "GET") {
    const resident = getDemoResident(logsMatch[1]);
    return { caseLogs: resident.logs.cases, procedureLogs: resident.logs.procedures, academicLogs: resident.logs.academics,
      clinicalWorkLogs: resident.logs.clinicalWorks, conferenceLogs: resident.conferences, awards: resident.awards,
      profile: { department: demoData.departmentCatalog.department.name, collegeName: "Demo college", joiningYear: String(resident.studentProfile.enrollmentYear),
        registrationNumber: resident.student.registrationNumber, mentorName: resident.studentProfile.mentorName, dateOfJoining: resident.studentProfile.dateOfJoining } };
  }
  const appraisal = route.match(/^\/api\/appraisals\/students\/(\d+)$/);
  if (appraisal) {
    const key = `appraisals-${appraisal[1]}`;
    const rows = data.extras[key] ??= [];
    if (method === "GET") return rows;
    if (method === "POST") {
      if (!["hod", "professor"].includes(user.role)) throw new Error("Only demo faculty can record appraisals.");
      const saved = { ...body, id: newId(), assessorName: user.name, createdAt: new Date().toISOString() };
      rows.unshift(saved); return saved;
    }
  }
  if (route === "/api/monthly-assessments/students" && method === "GET") {
    if (!["hod", "professor"].includes(user.role)) throw new Error("Only demo faculty can load monthly assessment students.");
    return data.residents.map(({ student }) => ({
      id: student.id,
      name: student.fullName ?? student.name,
      registrationNumber: student.registrationNumber ?? null,
      batch: student.batch ?? null,
      canWrite: user.role === "hod" || student.mentorId === user.id,
    }));
  }
  if (route === "/api/monthly-assessments/mine" && method === "GET") {
    if (user.role !== "student") throw new Error("Switch to a demo resident to view your monthly assessments.");
    const rows = getSelectedDemoResident().monthlyAssessments ?? [];
    return [...rows].sort((a, b) => (a.year - b.year) || (a.month - b.month));
  }
  const monthlyMatch = route.match(/^\/api\/monthly-assessments\/students\/(\d+)(?:\/([^/]+))?$/);
  if (monthlyMatch) {
    if (!["hod", "professor"].includes(user.role)) throw new Error("Only demo faculty can access student monthly assessments.");
    const resident = data.residents.find((item) => item.student.id === Number(monthlyMatch[1]));
    if (!resident) throw new Error("Demo resident not found.");
    const rows = resident.monthlyAssessments ??= [];
    const recordId = monthlyMatch[2];
    if (method === "GET" && !recordId) {
      return [...rows].sort((a, b) => (a.year - b.year) || (a.month - b.month));
    }
    if (!data.departmentCatalog.config.enabledFeatures?.monthlyAssessment) {
      throw new Error("Monthly assessment is not enabled for this demo department.");
    }
    if (user.role === "professor" && resident.student.mentorId !== user.id) {
      throw new Error("Only the resident's mentor or the HOD can modify monthly assessments.");
    }
    if (method === "POST" && !recordId) {
      const parsed = monthlyAssessmentCreateSchema.safeParse(body);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message || "Invalid monthly assessment values.");
      const input = parsed.data;
      if (rows.some((row) => row.month === input.month && row.year === input.year)) {
        throw new Error("A monthly assessment already exists for this student, month and year.");
      }
      const nowIso = new Date().toISOString();
      const id = `00000000-0000-4000-8000-${String(newId()).padStart(12, "0")}`;
      const totalScore = computeMonthlyAssessmentTotal(input);
      rows.push({
        id,
        studentId: resident.student.id,
        evaluatorId: user.id,
        month: input.month,
        year: input.year,
        assessmentDate: input.assessmentDate,
        attitudeScore: input.attitudeScore,
        conductScore: input.conductScore,
        integrityWorkingPotentialScore: input.integrityWorkingPotentialScore,
        interactionSupportingStaffScore: input.interactionSupportingStaffScore,
        interactionFacultyScore: input.interactionFacultyScore,
        groupWorkingPotentialScore: input.groupWorkingPotentialScore,
        dependentInWorkScore: input.dependentInWorkScore,
        participationDepartmentWorkScore: input.participationDepartmentWorkScore,
        communicationSkillScore: input.communicationSkillScore,
        totalScore,
        remarks: (input.remarks ?? "").trim() || null,
        createdAt: nowIso,
        updatedAt: nowIso,
        studentName: resident.student.fullName ?? resident.student.name,
        registrationNumber: resident.student.registrationNumber ?? null,
        batch: resident.student.batch ?? null,
        departmentName: data.departmentCatalog.department.name,
        evaluatorName: user.name ?? "Demo Faculty",
      });
      return { id, totalScore, message: "Monthly assessment saved" };
    }
    if (recordId && (method === "PATCH" || method === "DELETE")) {
      const index = rows.findIndex((row) => row.id === recordId);
      if (index < 0) throw new Error("Monthly assessment not found.");
      const existing = rows[index];
      if (user.role === "professor" && existing.evaluatorId !== user.id) {
        throw new Error("Only the faculty evaluator who created this record or the HOD can modify it.");
      }
      if (method === "DELETE") {
        rows.splice(index, 1);
        return { id: recordId, message: "Monthly assessment deleted" };
      }
      const parsed = monthlyAssessmentPatchSchema.safeParse(body);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message || "Invalid monthly assessment update.");
      const patch = parsed.data;
      Object.assign(existing, {
        ...patch,
        ...(patch.remarks !== undefined ? { remarks: (patch.remarks ?? "").trim() || null } : {}),
        updatedAt: new Date().toISOString(),
      });
      existing.totalScore = computeMonthlyAssessmentTotal(existing);
      return { id: existing.id, totalScore: existing.totalScore, message: "Monthly assessment updated" };
    }
  }
  const studentResource = route.match(/^\/api\/students\/(\d+)\/(academic-logs|clinical-works|postings|assessments|conference-logs|certifications|awards|thesis|leave-records)(?:\/(\d+))?(\/review)?$/);
  const thesisReview = route.match(/^\/api\/students\/(\d+)\/thesis\/review$/);
  if (thesisReview && method === "PATCH") {
    if (user.role === "student") throw new Error("Switch to demo faculty to review thesis milestones.");
    const resident = getDemoResident(thesisReview[1]);
    if (!resident.thesis) throw new Error("No thesis has been submitted by this demo resident.");
    Object.assign(resident.thesis, body, { facultyRemarks: body.remarks ?? "" });
    return { success: true, data: resident.thesis };
  }
  if (studentResource) {
    const [, studentId, resource, recordId, review] = studentResource;
    const resident = getDemoResident(studentId);
    if (resource === "thesis") {
      if (method === "GET") return { data: resident.thesis };
      if (method === "POST" || method === "PATCH") {
        resident.thesis = { ...resident.thesis, ...body, status: "pending", protocolStatus: "pending", guideName: staffName(body.guideId) };
        return { success: true, data: resident.thesis };
      }
    } else {
      const rows: any[] = resource === "academic-logs" ? resident.logs.academics : resource === "clinical-works" ? resident.logs.clinicalWorks
        : resource === "postings" ? resident.postings : resource === "assessments" ? resident.assessments : resource === "conference-logs" ? resident.conferences
          : resource === "certifications" ? resident.certifications : resource === "awards" ? resident.awards : resident.leaveRecords;
      if (method === "GET") return resource === "postings" ? { data: rows } : rows;
      const existing = rows.find((record) => record.id === Number(recordId));
      if (recordId && !existing) throw new Error("Demo record not found.");
      if (method === "DELETE") { rows.splice(rows.indexOf(existing), 1); return { success: true }; }
      if (review && method === "PATCH") {
        if (!["hod", "professor"].includes(user.role)) throw new Error("Only demo faculty can review this record.");
        Object.assign(existing, { status: body.status, facultyRemarks: body.remarks ?? body.comments ?? "", reviewedBy: user.id, reviewedAt: new Date().toISOString() });
        return existing;
      }
      if (method === "POST" || method === "PATCH") {
        const changes: any = { ...body, status: "pending", supervisorId: Number(body.supervisorId || existing?.supervisorId || 2),
          supervisorName: staffName(body.supervisorId || existing?.supervisorId || 2), facultyRemarks: null };
        if (resource === "academic-logs") Object.assign(changes, { type: body.activityType, faculty: changes.supervisorName });
        if (resource === "clinical-works") changes.categoryName = demoData.departmentCatalog.clinicalWorkCategories.find((option) => option.value === body.category)?.name ?? body.category;
        if (resource === "postings") changes.unit = body.ward;
        if (resource === "assessments") Object.assign(changes, { marks: Number(body.marks), maximum: Number(body.maximum ?? 100), assessorName: user.name });
        if (resource === "leave-records") Object.assign(changes, { fromDate: body.startDate, toDate: body.endDate,
          totalDays: Math.round((Date.parse(body.endDate) - Date.parse(body.startDate)) / 86400000) + 1, residentName: resident.student.fullName,
          appliedOn: new Date().toISOString(), approvedBy: "Pending" });
        if (existing) { Object.assign(existing, changes); return existing; }
        const saved = { ...changes, id: newId(), number: rows.length + 1 };
        rows.unshift(saved); return { ...saved, success: true };
      }
    }
  }
  const logDelete = route.match(/^\/api\/students\/(\d+)\/(case-logs|procedure-logs)\/(\d+)$/);
  if (logDelete && method === "DELETE") {
    const resident = getDemoResident(logDelete[1]);
    const rows = logDelete[2] === "case-logs" ? resident.logs.cases : resident.logs.procedures;
    const index = rows.findIndex((row) => row.id === Number(logDelete[3]));
    if (index < 0) throw new Error("Demo log not found.");
    rows.splice(index, 1); return { success: true };
  }
  if (route.startsWith("/api/psychiatry/")) {
    if (!data.departmentCatalog.config.enabledFeatures.psychiatryWorkspace) throw new Error("Psychiatry workspace is not enabled for this demo department.");
    const entries: any[] = data.extras.psychiatryEntries ??= [];
    const chiefs: any[] = data.extras.unitChiefs ??= [];
    const roster = [...demoData.professors, ...data.residents.map(({ student }) => ({ id: student.userId, name: student.fullName, role: "student" }))];
    if (route === "/api/psychiatry/roster" && method === "GET") return roster;
    if (route === "/api/psychiatry/faculty" && method === "GET") return demoData.professors;
    if (route === "/api/psychiatry/unit-chiefs") {
      if (method === "GET") return chiefs;
      if (method === "PATCH" && user.role === "hod") {
        const faculty = demoData.professors.find((person) => person.id === Number(body.userId));
        if (!faculty) throw new Error("Choose a demo faculty member.");
        const chief = { unit: body.unit, userId: faculty.id, name: faculty.name };
        const index = chiefs.findIndex((item) => item.unit === body.unit);
        if (index < 0) chiefs.push(chief); else chiefs[index] = chief;
        return chief;
      }
    }
    const present = (entry: any) => ({ ...entry, own: entry.studentId === user.studentProfileId,
      residentName: getDemoResident(entry.studentId).student.fullName, reviewerName: staffName(entry.reviewerId), consultantName: staffName(entry.consultantId),
      attendeeNames: roster.filter((person) => entry.attendeeIds?.includes(person.id)).map((person) => person.name) });
    if (route === "/api/psychiatry/entries" && method === "GET") {
      const section = new URL(path, "http://demo.local").searchParams.get("section");
      return entries.filter((entry) => (!section || entry.section === section) && (entry.studentId === user.studentProfileId || user.role !== "student" || psychiatryPages[entry.section]?.shared)).map(present);
    }
    if (route === "/api/psychiatry/reviews" && method === "GET") {
      const history = path.includes("view=history");
      return entries.filter((entry) => (history ? entry.status !== "pending" : entry.status === "pending") && (user.role === "hod" || entry.reviewerId === user.id)).map(present);
    }
    const reviewMatch = route.match(/^\/api\/psychiatry\/reviews\/(\d+)$/);
    if (reviewMatch && method === "PATCH") {
      const entry = entries.find((item) => item.id === Number(reviewMatch[1]));
      if (!entry || user.role === "student" || (user.role !== "hod" && entry.reviewerId !== user.id)) throw new Error("This demo review is not assigned to you.");
      Object.assign(entry, { status: body.status, reviewNote: body.comment ?? "", revision: entry.revision + 1 });
      return present(entry);
    }
    const sessionMatch = route.match(/^\/api\/psychiatry\/sessions\/([^/]+)\/(\d+)$/);
    if (sessionMatch && method === "GET") {
      const entry = entries.find((item) => item.id === Number(sessionMatch[2]) && item.section === sessionMatch[1]);
      if (!entry) throw new Error("Demo session not found.");
      return present(entry);
    }
    const entryMatch = route.match(/^\/api\/psychiatry\/entries\/([^/]+)(?:\/(\d+))?$/);
    if (entryMatch && ["POST", "PATCH"].includes(method)) {
      const page = psychiatryPages[entryMatch[1]];
      if (!page || user.role !== "student") throw new Error("Choose a resident and a supported Psychiatry section.");
      const resident = getSelectedDemoResident();
      const values = { ...body.values };
      const chief = chiefs.find((item) => item.unit === values.unit);
      const reviewerId = page.reviewer === "hod" ? 3 : chief?.userId ?? Number(values.reviewerId || 2);
      const diagnosisRows = (body.rows ?? []).map((row: any) => ({ ...row, diagnosis: resolvePsychiatryDiagnosis(row.diagnosisCode) ?? { code: "", title: row.diagnosisCode, uri: "" } }));
      const changes = { section: entryMatch[1], values, diagnosisRows, studentId: resident.student.id, reviewerId,
        consultantId: Number(values.reviewerId) || null, attendeeIds: [...(values.attendees ?? []), ...(values.facultyAttendees ?? [])].map(Number),
        status: body.draft ? "draft" : page.review ? "pending" : "recorded" };
      const existing = entries.find((entry) => entry.id === Number(entryMatch[2]));
      if (existing) {
        if (existing.studentId !== resident.student.id) throw new Error("This is another demo resident's entry.");
        Object.assign(existing, changes, { revision: existing.revision + 1 }); return present(existing);
      }
      const entry = { ...changes, id: newId(), revision: 1 };
      entries.unshift(entry); return present(entry);
    }
    throw new Error("This Psychiatry action is unavailable in the demo.");
  }
  return DEMO_NOT_HANDLED;
}
