import { demoData, getDemoDepartmentProfile, getDemoResident, getActiveDemoProfile, ensureDemoDepartmentsLoaded, persistDemoWorkspace } from './demoDepartments';
import { getCurrentUser } from './session';
import { handleDemoSettings, DEMO_NOT_HANDLED } from './demoSettings';
import { handleDemoResources } from './demoResources';
import { playDemoSound } from './demoSounds';
import {
  isBuiltInProcedureField,
  normalizeCustomProcedureFieldValues,
  normalizeProcedureFieldDefinitions,
  procedureFieldDefinitionsSchema,
  validateDynamicProcedureLogFields,
} from './procedure-log-fields';

let nextLogId = Date.now();
const nextDemoId = () => ++nextLogId;

export const DEMO_MOVIE_ASK_QUESTION = "How am I doing on my procedure and case targets?";

function requestedStudentId(path: string): number | undefined {
  const match = path.match(/\/api\/students\/(\d+)/);
  return match ? Number(match[1]) : undefined;
}

function countsByStatus(items: any[]) {
  return {
    verified: items.filter((item) => item.status === "verified").length,
    pending: items.filter((item) => item.status === "pending").length,
  };
}

function buildProgress(studentId?: number) {
  const resident = getDemoResident(studentId);
  const catalog = demoData.departmentCatalog;
  const cases = resident.logs.cases;
  const procedures = resident.logs.procedures;
  const academics = resident.logs.academics;
  const clinicalWorks = resident.logs.clinicalWorks;
  const caseValues = catalog.caseCategories.length
    ? catalog.caseCategories.map((category) => ({ value: category.value, ...countsByStatus(cases.filter((item) => item.category === category.value)) }))
    : [{ value: null, ...countsByStatus(cases) }];
  const procedureNames = new Map<string, { group: string; name: string; items: any[] }>();
  procedures.forEach((item) => {
    const key = String(item.group) + "::" + String(item.procedureName);
    const value: { group: string; name: string; items: any[] } = procedureNames.get(key) ?? { group: item.group, name: item.procedureName, items: [] };
    value.items.push(item);
    procedureNames.set(key, value);
  });
  const academicNames = new Map<string, any[]>();
  academics.forEach((item) => academicNames.set(item.activityType, [...(academicNames.get(item.activityType) ?? []), item]));
  const clinicalNames = new Map<string, any[]>();
  clinicalWorks.forEach((item) => clinicalNames.set(item.category, [...(clinicalNames.get(item.category) ?? []), item]));
  return {
    caseCategories: caseValues,
    procedures: [...procedureNames.values()].map(({ group, name, items }) => ({
      group,
      name,
      ...countsByStatus(items),
      byCompetency: [{ level: String(items[0]?.experience ?? "assisted"), ...countsByStatus(items) }],
    })),
    academics: [...academicNames.entries()].map(([value, items]) => ({ value, ...countsByStatus(items) })),
    clinicalWorks: [...clinicalNames.entries()].map(([value, items]) => ({ value, ...countsByStatus(items) })),
  };
}

function buildReviewQueue() {
  const user = JSON.parse(window.sessionStorage.getItem("elogbook-user") || "null");
  const pendingReviews = demoData.students.flatMap((student: any) => {
    const resident = getDemoResident(student.id);
    const common = { studentId: student.id, studentName: student.fullName, registrationNumber: student.registrationNumber, department: student.department };
    return [
      ...resident.logs.cases.filter((item) => item.status === "pending" && (user?.role === "hod" || item.supervisorId === user?.id)).map((item) => ({
        ...common, id: "case-" + item.id, dbId: item.id, logType: "case", type: "Case Log",
        title: item.diagnosisFinal || item.diagnosisProvisional, date: item.date, patientInfo: "Sample record",
        detail: item.chiefComplaints, diagnosis: item.diagnosisFinal || item.diagnosisProvisional, status: item.status, customFields: item.customFields ?? {},
      })),
      ...resident.logs.procedures.filter((item) => item.status === "pending" && (user?.role === "hod" || item.supervisorId === user?.id)).map((item) => ({
        ...common, id: "procedure-" + item.id, dbId: item.id, logType: "procedure", type: "Procedure",
        title: item.procedureName, date: item.date,
        patientInfo: item.patientAge || item.age || "Sample record",
        patientAge: item.patientAge || item.age || "",
        patientUhid: item.patientUhid || "",
        sex: item.sex || "",
        diagnosis: item.diagnosis || "",
        setting: item.setting || "",
        declaredCompetency: item.competencyLevel ?? item.experience ?? "",
        customFields: item.customFields ?? {},
        detail: item.procedureGroup, status: item.status,
      })),
      ...resident.logs.academics.filter((item) => item.status === "pending" && (user?.role === "hod" || item.supervisorId === user?.id)).map((item) => ({
        ...common, id: "academic-" + item.id, dbId: item.id, logType: "academic", type: "Academic",
        title: item.activityType + ": " + item.topic, date: item.date, detail: item.presentationType, status: item.status,
      })),
      ...resident.logs.clinicalWorks.filter((item) => item.status === "pending" && (user?.role === "hod" || item.supervisorId === user?.id)).map((item) => ({
        ...common, id: "clinical_work-" + item.id, dbId: item.id, logType: "clinical_work", type: "Clinical Work",
        title: item.categoryName, date: item.date, patientInfo: "Sample record", detail: item.clinicalFindings, status: item.status,
      })),
      ...resident.conferences.filter((item) => item.status === "pending" && (user?.role === "hod" || item.supervisorId === user?.id)).map((item) => ({
        ...common, id: "conference-" + item.id, dbId: item.id, logType: "conference", type: "Conference",
        title: item.conferenceName, date: item.date, detail: item.role, status: item.status,
      })),
    ];
  });
  const assignedMentees = demoData.students.filter((student: any) => user?.role === "hod" || student.mentorId === user?.id).map((student: any) => {
    const logs = getDemoResident(student.id).logs;
    return {
      id: student.id,
      name: student.fullName,
      registrationNumber: student.registrationNumber,
      department: student.department,
      overallCompletion: student.overallCompletion,
      shortfallStatus: student.shortfallStatus,
      logCounts: {
        cases: logs.cases.filter((item) => item.status === "verified").length,
        procs: logs.procedures.filter((item) => item.status === "verified").length,
        acad: logs.academics.filter((item) => item.status === "verified").length,
        clinical: logs.clinicalWorks.filter((item) => item.status === "verified").length,
      },
    };
  });
  return {
    faculty: { name: user?.name, role: user?.role === "hod" ? "hod" : "professor" },
    pendingReviews,
    assignedMentees,
  };
}

export function toDemoRosterStudent(student: any) {
  return {
    ...student,
    id: student.userId,
    studentProfileId: student.id,
  };
}

export function buildDemoRoster() {
  return {
    students: demoData.students.map(toDemoRosterStudent),
    professors: demoData.professors,
  };
}

async function executeDemoRequest(method: string, path: string, body?: any) {
  const routePath = path.split("?")[0];
  if ((method === "POST" || method === "PATCH") && path.includes("/case-logs") && body?.psychiatryShortCase) {
    const detail = body.psychiatryShortCase;
    const chief = getActiveDemoProfile().extras.unitChiefs?.find((item: any) => item.unit === detail.unit);
    const consultantId = Number(body.supervisorId);
    body = { ...body, supervisorId: chief?.userId ?? consultantId, customFields: { ...body.customFields,
      psychiatrySeenIn: detail.seenIn, psychiatryDiagnosisCode: detail.diagnosisCode,
      psychiatryAdditionalDiagnosisCodes: JSON.stringify(detail.additionalDiagnosisCodes ?? []), psychiatryMedicalDiagnosis: detail.medicalDiagnosis ?? "",
      psychiatryTags: (detail.tags ?? []).join(", "), psychiatryActivities: (detail.activities ?? []).join(", "),
      psychiatryReferredFrom: detail.referredFrom ?? "", psychiatryUnit: detail.unit,
      psychiatryConsultantId: String(consultantId), psychiatryConsultantName: demoData.professors.find((person) => person.id === consultantId)?.name ?? "" } };
  }
  if (method === "POST" && routePath === "/api/admin/professors") {
    const user = JSON.parse(window.sessionStorage.getItem("elogbook-user") || "null");
    const fullName = typeof body?.fullName === "string" ? body.fullName.trim() : "";
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    if (user?.role !== "hod") throw new Error("Only the demo HOD can add faculty.");
    if (!fullName || !email) throw new Error("Enter a name and an email address.");

    const profile = getDemoDepartmentProfile(user.departmentId);
    const professors = profile.data.professors;
    if (professors.some((faculty) => faculty.email?.toLowerCase() === email)) {
      throw new Error("Email already registered in this demo department.");
    }
    const professor = { id: Math.max(Date.now(), ...professors.map(({ id }) => id + 1)), fullName, name: fullName, email, role: "professor", status: "approved" };
    profile.data.professors = [...professors, professor].sort((a, b) => a.fullName.localeCompare(b.fullName));
    return { professor, emailAccepted: false };
  }


  const demoUser = JSON.parse(window.sessionStorage.getItem("elogbook-user") || "null");
  if (routePath === "/api/profile" && method === "GET") {
    const department = getDemoDepartmentProfile(demoUser?.departmentId).data.departmentCatalog;
    const resident = demoUser?.role === "student" ? getDemoResident(demoUser.studentProfileId) : null;
    return {
      user: {
        id: demoUser?.id ?? 999,
        fullName: demoUser?.fullName ?? demoUser?.name ?? "Demo User",
        email: demoUser?.email ?? "",
        role: demoUser?.role ?? "student",
        departmentId: demoUser?.departmentId ?? null,
        departmentName: department.department.name,
      },
      student: resident ? {
        id: resident.student.id,
        registrationNumber: resident.student.registrationNumber ?? null,
        kuhsId: resident.student.kuhsId ?? "",
        batch: resident.student.batch ?? null,
        dateOfJoining: resident.student.dateOfJoining ?? null,
      } : null,
      capabilities: { canEditName: false, readOnlyReason: "demo" },
    };
  }
  if (routePath === "/api/profile/name-history" && method === "GET") {
    return { items: [], hasMore: false, nextCursor: null };
  }
  if (routePath === "/api/notifications/name-changes" && method === "GET") {
    return { items: [], unreadCount: 0, hasMore: false, nextCursor: null };
  }
  if (/^\/api\/notifications\/name-changes\/[^/]+$/.test(routePath) && method === "GET") {
    throw new Error("Name-change notice not found in the demo inbox.");
  }
  if ((routePath === "/api/profile" && method === "PATCH") || (routePath.endsWith("/read") && routePath.startsWith("/api/notifications/name-changes/") && method === "POST")) {
    throw new Error("Profile editing is unavailable in the demo.");
  }

  if (method === "GET") {
    // In demo mode, /auth/me should just reflect back the already-stored demo session, 
    // since there's no real backend to verify against - this prevents App.tsx's 
    // session-refresh effect from overwriting a valid demo session with an empty fallback.
    if (path.match(/\/api\/auth\/me$/)) {
      const stored = window.sessionStorage.getItem("elogbook-user");
      return stored ? JSON.parse(stored) : null;
    }

    // Surgery dynamic procedure fields & groups
    if (routePath === "/api/admin/department/procedure-fields") {
      const catalog = demoData.departmentCatalog;
      const enabled = Boolean(catalog.config.enabledFeatures?.dynamicProcedureFields);
      return {
        enabled,
        readOnlyConfig: false,
        fields: enabled ? (catalog.procedureFields ?? []) : [],
      };
    }
    if (routePath === "/api/admin/department/procedure-groups") {
      const counts = new Map<string, number>();
      demoData.departmentCatalog.procedures.forEach((proc) => {
        counts.set(proc.group, (counts.get(proc.group) ?? 0) + 1);
      });
      return [...counts.entries()].map(([name, count]) => ({ id: name, name, count }));
    }
    const procUsageMatch = routePath.match(/^\/api\/admin\/department\/procedures\/(\d+)\/usage-count$/);
    if (procUsageMatch) {
      const procId = Number(procUsageMatch[1]);
      const proc = demoData.departmentCatalog.procedures.find((p) => p.id === procId);
      const residents = getActiveDemoProfile().residents || [];
      const count = proc
        ? residents.reduce((sum, r) => sum + r.logs.procedures.filter((l: any) => l.procedureName === proc.name).length, 0)
        : 0;
      return { count };
    }
    if (/^\/api\/admin\/department\/(?:procedure-groups|catalog)\/[^/]+\/usage-count$/.test(routePath)) {
      return { count: 0 };
    }

    // Configs & Meta
    if (path.includes("/config") || path.includes("/catalog") || path.includes("/procedures")) return demoData.departmentCatalog;
    if (path.includes("/departments/") && path.includes("/professors")) return demoData.professors;
    if (path.includes("/analytics")) return demoData.hodAnalytics;
    if (path.includes("/roster")) return buildDemoRoster();
    
    // Professor Review Queue
    if (path.match(/\/api\/professors\/\d+\/review-queue/)) {
      return buildReviewQueue();
    }
    
    // Student Sub-endpoints
    if (path.match(/\/api\/students\/\d+\/logs$/)) {
      const resident = getDemoResident(requestedStudentId(path));
      return {
        caseLogs: resident.logs.cases,
        procedureLogs: resident.logs.procedures,
        academicLogs: resident.logs.academics,
        clinicalWorkLogs: resident.logs.clinicalWorks,
        profile: {
          department: demoData.departmentCatalog.department.name,
          joiningYear: resident.studentProfile.enrollmentYear ? String(resident.studentProfile.enrollmentYear) : "",
          registrationNumber: resident.studentProfile.registrationNumber || "",
          dateOfJoining: resident.studentProfile.dateOfJoining || ""
        }
      };
    }
    if (path.match(/\/api\/students\/\d+\/progress$/)) return buildProgress(requestedStudentId(path));
    if (path.match(/\/api\/students\/\d+\/postings$/)) return { data: getDemoResident(requestedStudentId(path)).postings };
    if (path.match(/\/api\/students\/\d+\/thesis$/)) return { data: (demoData as any).thesis || null };
    if (path.match(/\/api\/students\/\d+\/certifications$/)) return (demoData as any).certifications || [];
    if (path.match(/\/api\/students\/\d+\/case-logs$/)) return getDemoResident(requestedStudentId(path)).logs.cases;
    if (path.match(/\/api\/students\/\d+\/procedure-logs$/)) return getDemoResident(requestedStudentId(path)).logs.procedures;
    if (path.match(/\/api\/students\/\d+\/academic-logs$/)) return getDemoResident(requestedStudentId(path)).logs.academics;
    if (path.match(/\/api\/students\/\d+\/clinical-works$/)) return getDemoResident(requestedStudentId(path)).logs.clinicalWorks;
    if (path.match(/\/api\/students\/\d+\/attendance$/)) {
      const resident = getDemoResident(requestedStudentId(path));
      return { data: resident.attendance || [] };
    }
    if (path.match(/\/api\/professors\/yearly-attendance/)) {
      const residents = getActiveDemoProfile().residents || [];
      const students = residents.map((r: any) => {
        const y1 = (r.attendance || []).find((a: any) => a.date === "YEAR_1");
        const y2 = (r.attendance || []).find((a: any) => a.date === "YEAR_2");
        const y3 = (r.attendance || []).find((a: any) => a.date === "YEAR_3");
        return {
          studentId: r.student.id,
          name: r.student.fullName || r.student.name,
          rollNumber: r.student.registrationNumber || r.student.rollNumber || `MB-2025-${r.student.id}`,
          year1: y1 ? { percentage: parseFloat(y1.clockIn || "0"), verifierName: y1.verifierName || "Dr. Vivek Menon" } : null,
          year2: y2 ? { percentage: parseFloat(y2.clockIn || "0"), verifierName: y2.verifierName || "Dr. Vivek Menon" } : null,
          year3: y3 ? { percentage: parseFloat(y3.clockIn || "0"), verifierName: y3.verifierName || "Dr. Vivek Menon" } : null,
        };
      });
      return { students };
    }
    if (path.match(/\/api\/professors\/attendance/)) {
      const url = new URL(path, "http://localhost");
      const date = url.searchParams.get("date") || new Date().toISOString().slice(0, 10);
      const residents = getActiveDemoProfile().residents || [];
      const students = residents.map((r: any) => {
        const att = (r.attendance || []).find((a: any) => a.date === date);
        return {
          studentId: r.student.id,
          name: r.student.fullName || r.student.name,
          rollNumber: r.student.registrationNumber || r.student.rollNumber || `MB-2025-${r.student.id}`,
          joinedYear: r.student.joinedYear || 2025,
          status: att?.status || null,
          clockIn: att?.clockIn || null,
          clockOut: att?.clockOut || null,
          attendanceId: att?.id || null,
        };
      });
      return { date, students };
    }
    if (path.match(/\/api\/students\/\d+\/leave-records$/)) return getDemoResident(requestedStudentId(path)).leaveRecords;
    if (path.match(/\/api\/students\/\d+\/leave-balance$/)) return demoData.leaveBalance;
    if (path.match(/\/api\/students\/\d+\/assessments$/)) return demoData.assessments;
    
    // Profile / Roster
    if (path.match(/\/api\/students\/\d+$/)) return getDemoResident(requestedStudentId(path)).studentProfile;
    if (path.includes("/admin/students/pending")) return [];
    if (path.includes("/admin/leaves/pending")) return demoData.leaveRecords.filter((leave: any) => leave.status === "pending").map((leave: any) => ({
      id: String(leave.id), number: String(leave.number), residentName: leave.residentName,
      type: leave.type, fromDate: leave.fromDate, toDate: leave.toDate,
      reason: leave.reason, status: leave.status, totalDays: leave.totalDays,
    }));
    
    if (path.match(/^\/api\/appraisals\/students$/)) {
      return demoData.students
        .filter((student: any) => !student.status || student.status === "approved")
        .map((student: any) => ({
          id: student.id,
          name: student.fullName ?? student.name,
          registrationNumber: student.registrationNumber,
          batch: student.batch ?? "",
        }));
    }
    
    if (path.match(/^\/api\/appraisals\/students\/\d+$/)) {
      return [];
    }
    
    return []; // Safe fallback
  }

  // Mutations (optimistic in-memory updates so UI feels responsive)
  if (method === "POST" || method === "PATCH") {
    if (path.includes("/api/arogya/ask") && body) {
      const q = (body.question || "").toLowerCase();
      if (q.includes("procedure") || q.includes("case") || q.includes("progress") || q.includes("target")) {
        const student = demoData.students.find((resident: any) => resident.id === getCurrentUser()?.studentProfileId) ?? demoData.students[0];
        const cases = student.targets.cases;
        const procs = student.targets.procedures;
        let reply = "";
        if (typeof student.overallCompletion === "number") {
          reply += `You have completed ${student.overallCompletion}% of your overall training targets. `;
        }
        if (cases != null) reply += `For clinical cases, you have verified ${student.verified.cases} out of ${cases}. `;
        if (procs != null) reply += `For procedures, you have verified ${student.verified.procedures} out of ${procs}. `;
        reply += "Keep up the good work!";
        return { reply: reply.trim() };
      }
      return { reply: "I can answer questions based on the sample data in this demo. Try asking me about your procedure or case progress!" };
    }

    if (path.includes("/api/arogya/progress-coach")) {
      const student = demoData.students.find((resident: any) => resident.id === getCurrentUser()?.studentProfileId) ?? demoData.students[0];
      const tips: string[] = [];
      if (typeof student.overallCompletion === "number") {
        tips.push(`You are at ${student.overallCompletion}% overall completion for your logbook targets.`);
      }
      if (student.targets.cases != null) {
        tips.push(`You have verified ${student.verified.cases} of your ${student.targets.cases} required clinical cases.`);
      }
      if (student.targets.procedures != null) {
        tips.push(`You have ${student.verified.procedures} verified procedures out of your target of ${student.targets.procedures}.`);
      }
      
      const resident = getDemoResident(student.id);
      const pendingCount = 
        resident.logs.cases.filter((l: any) => l.status === "pending").length +
        resident.logs.procedures.filter((l: any) => l.status === "pending").length +
        resident.logs.academics.filter((l: any) => l.status === "pending").length +
        resident.logs.clinicalWorks.filter((l: any) => l.status === "pending").length;
        
      if (pendingCount > 0) {
        tips.push(`Focus on getting your ${pendingCount} pending log${pendingCount === 1 ? "" : "s"} verified by your supervisor.`);
      }
      
      return { tips };
    }

    if (path.includes("/api/arogya/department-report") && body) {
      const stats = demoData.hodAnalytics;
      if (body.type === "falling_behind") {
        const atRiskCount = demoData.students.filter((s: any) => s.shortfallStatus === "at_risk" || s.shortfallStatus === "behind").length;
        if (atRiskCount === 0) {
          return { reply: "No residents are currently flagged as behind their targets in the sample data." };
        }
        return { reply: `There ${atRiskCount === 1 ? "is" : "are"} currently ${atRiskCount} student${atRiskCount === 1 ? "" : "s"} at risk of falling behind their required logging targets.` };
      }
      return { reply: `The department currently has ${stats.totalStudents} active residents. Across the department, there are ${stats.logStats.verified} verified logs and ${stats.logStats.pending} logs pending review. Average completion against targets is ${stats.avgCompletion}%.` };
    }

    const appraisalMatch = path.match(/\/api\/arogya\/appraisal-draft\/(\d+)/);
    if (appraisalMatch) {
      const studentId = Number(appraisalMatch[1]);
      const student = demoData.students.find((s: any) => s.id === studentId) || demoData.students[0];
      
      let remarks = "";
      if (typeof student.overallCompletion === "number") {
        remarks += `The resident has completed ${student.overallCompletion}% of their overall targets. `;
      }
      const verifiedList = [];
      if (student.targets.cases != null) verifiedList.push(`${student.verified.cases} verified cases`);
      if (student.targets.procedures != null) verifiedList.push(`${student.verified.procedures} verified procedures`);
      if (verifiedList.length > 0) {
        remarks += `They have ${verifiedList.join(" and ")}.`
      }
      
      return {
        facultyRemarks: remarks.trim() || "The resident is progressing through their clinical training.",
        remediationSuggestions: student.shortfallStatus === "behind" || student.shortfallStatus === "at_risk" 
          ? "The resident should focus on logging more clinical cases and procedures to meet the required targets." 
          : "No specific remediation required at this time. The resident is on track."
      };
    }

    const reviewMatch = path.match(/\/api\/logs\/(case|procedure|academic|clinical_work|clinical-work)\/(\d+)\/review$/);
    if (method === "PATCH" && reviewMatch && body) {
      const logKey = reviewMatch[1] === "case" ? "cases"
        : reviewMatch[1] === "procedure" ? "procedures"
        : reviewMatch[1] === "academic" ? "academics" : "clinicalWorks";
      const dbId = Number(reviewMatch[2]);
      const item = demoData.students
        .map((student: any) => getDemoResident(student.id).logs[logKey].find((entry: any) => entry.id === dbId))
        .find(Boolean);
      if (item) {
        item.status = body.status === "rejected" ? "rejected" : "verified";
        item.reviewedBy = getCurrentUser()?.id;
        item.reviewedAt = new Date().toISOString();
        item.reviewComments = body.comments || "";
        item.facultyRemarks = body.comments || null;
        if (reviewMatch[1] === "procedure" && body.facultyVerifiedLevel !== undefined) {
          item.facultyVerifiedLevel = body.facultyVerifiedLevel || null;
        }
        if (body.status !== "rejected") playDemoSound("success");
      }
      return { success: true, id: dbId };
    }

    if (method === "PATCH" && routePath === "/api/admin/department/procedure-fields" && body) {
      const catalog = demoData.departmentCatalog;
      const enabled = Boolean(catalog.config.enabledFeatures?.dynamicProcedureFields);
      if (!enabled) {
        throw new Error("Dynamic procedure entry fields are not enabled for this department");
      }
      const parsed = procedureFieldDefinitionsSchema.safeParse(body.fields);
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message || "Invalid procedure fields configuration");
      }
      const prevFields = catalog.procedureFields ?? [];
      const normalized = normalizeProcedureFieldDefinitions(parsed.data);
      const activeIdSet = new Set(normalized.map((f) => f.id));
      const prevIdSet = new Set(prevFields.map((f) => f.id));
      const toggledSet = new Set<string>(Array.isArray(body.toggledRequiredIds) ? body.toggledRequiredIds : []);
      const syncExisting = body.applyRequiredToExisting !== false;

      catalog.procedureFields = normalized;
      catalog.config.procedureLogFields = normalized;

      const roleField = normalized.find((f) => f.id === "competencyLevel");
      if (roleField && (roleField.type === "select" || roleField.type === "radio")) {
        catalog.competencyLevels = (roleField.options ?? []).map((opt, idx) => ({
          id: -(idx + 1),
          name: opt,
          value: opt,
          required: 0,
          period: "total",
        }));
      } else {
        catalog.competencyLevels = [];
      }

      catalog.procedures = catalog.procedures.map((proc) => {
        const existingReq = proc.requiredLogFields ?? [];
        let nextReq = existingReq.filter((id) => activeIdSet.has(id));
        if (syncExisting) {
          for (const field of normalized) {
            const isNew = !prevIdSet.has(field.id);
            const wasToggled = toggledSet.has(field.id);
            if ((isNew || wasToggled) && field.isRequired && !nextReq.includes(field.id)) {
              nextReq.push(field.id);
            } else if (wasToggled && !field.isRequired) {
              nextReq = nextReq.filter((id) => id !== field.id);
            }
          }
        }
        return { ...proc, requiredLogFields: [...new Set(nextReq)] };
      });

      playDemoSound("success");
      return { fields: normalized };
    }

    if (method === "POST" && routePath === "/api/admin/department/procedures" && body) {
      const catalog = demoData.departmentCatalog;
      const dynamicEnabled = Boolean(catalog.config.enabledFeatures?.dynamicProcedureFields);
      const activeFields = dynamicEnabled ? (catalog.procedureFields ?? []) : [];
      const activeIdSet = new Set(activeFields.map((f) => f.id));
      const reqFields = Array.isArray(body.requiredLogFields)
        ? body.requiredLogFields.filter((id: string) => !dynamicEnabled || activeIdSet.has(id))
        : (dynamicEnabled ? activeFields.filter((f) => f.isRequired).map((f) => f.id) : []);
      const created = {
        id: nextDemoId(),
        name: String(body.name || "").trim(),
        group: String(body.group || "").trim(),
        required: Number(body.required) || 0,
        requiredLogFields: [...new Set<string>(reqFields)],
      };
      catalog.procedures.push(created);
      catalog.config.requiredProcedures = catalog.procedures.reduce((sum, p) => sum + p.required, 0);
      playDemoSound("success");
      return created;
    }

    const adminProcPatchMatch = routePath.match(/^\/api\/admin\/department\/procedures\/(\d+)$/);
    if (method === "PATCH" && adminProcPatchMatch && body) {
      const catalog = demoData.departmentCatalog;
      const procId = Number(adminProcPatchMatch[1]);
      const target = catalog.procedures.find((p) => p.id === procId);
      if (!target) throw new Error("Procedure type not found");
      if (body.required !== undefined) target.required = Number(body.required) || 0;
      if (Array.isArray(body.requiredLogFields)) {
        const dynamicEnabled = Boolean(catalog.config.enabledFeatures?.dynamicProcedureFields);
        const activeIdSet = new Set((catalog.procedureFields ?? []).map((f) => f.id));
        target.requiredLogFields = [...new Set<string>(body.requiredLogFields.filter((id: string) => !dynamicEnabled || activeIdSet.has(id)))];
      }
      catalog.config.requiredProcedures = catalog.procedures.reduce((sum, p) => sum + p.required, 0);
      playDemoSound("success");
      return target;
    }

    if (path.includes("/clinical-works") && body) {
      const resident = getDemoResident(requestedStudentId(path));
      const newClinicalWork = {
        id: nextDemoId(),
        number: resident.logs.clinicalWorks.length + 1,
        date: body.date,
        category: body.category,
        subType: body.subType || null,
        patientAge: body.patientAge || "",
        patientSex: body.patientSex || "",
        caseNumber: body.caseNumber || "",
        supervisorId: Number(body.supervisorId),
        supervisorName: demoData.professors.find((professor) => professor.id === Number(body.supervisorId))?.name || "Dr. Vivek Menon",
        organSystem: body.organSystem || null,
        clinicalFindings: body.clinicalFindings || null,
        competency: body.competency || null,
        status: "pending",
      };
      resident.logs.clinicalWorks.unshift(newClinicalWork);
      playDemoSound("success");
      return { success: true, id: newClinicalWork.id };
    }

    const caseEditMatch = path.match(/\/api\/students\/(\d+)\/case-logs\/(\d+)$/);
    if (caseEditMatch && body) {
      const resident = getDemoResident(requestedStudentId(path));
      const editId = Number(caseEditMatch[2]);
      const existing = resident.logs.cases.find((c: any) => c.id === editId);
      if (existing) {
        Object.assign(existing, {
          date: body.date,
          patientUhid: body.patientUhid,
          age: body.patientAge || existing.age,
          gender: body.patientGender || existing.gender,
          patientAge: body.patientAge || existing.patientAge,
          patientGender: body.patientGender || existing.patientGender,
          category: body.category ?? existing.category,
          chiefComplaints: body.chiefComplaints || "",
          history: body.history || "",
          examination: body.examination || "",
          investigations: body.investigations || "",
          diagnosisProvisional: body.diagnosisProvisional || "",
          diagnosisFinal: body.diagnosisFinal || "",
          diagnosis: body.diagnosisFinal || body.diagnosisProvisional || existing.diagnosis,
          differentialDiagnosis: body.differentialDiagnosis || "",
          management: body.managementPlan || "",
          managementPlan: body.managementPlan || "", learningPoints: body.learningPoints || "",
          supervisorId: Number(body.supervisorId || existing.supervisorId),
          supervisorName: demoData.professors.find((person) => person.id === Number(body.supervisorId || existing.supervisorId))?.name ?? "",
          customFields: body.customFields ?? existing.customFields ?? {},
          status: "pending",
          facultyRemarks: null,
        });
        playDemoSound("success");
        return existing;
      }
    }

    if (path.includes("/case-logs") && body) {
      const resident = getDemoResident(requestedStudentId(path));
      const newCaseLog = {
        id: nextDemoId(),
        number: demoData.logs.cases.length + 1,
        date: body.date,
        patientUhid: body.patientUhid,
        age: body.patientAge || "Unknown",
        gender: body.patientGender || "Unknown",
        patientAge: body.patientAge || "Unknown",
        patientGender: body.patientGender || "Unknown",
        category: body.category || "",
        chiefComplaints: body.chiefComplaints || "",
        history: body.history || "",
        examination: body.examination || "",
        investigations: body.investigations || "",
        supervisorId: Number(body.supervisorId),
        supervisorName: demoData.professors.find((person) => person.id === Number(body.supervisorId))?.name ?? "",
        customFields: body.customFields ?? {},
        diagnosisProvisional: body.diagnosisProvisional || "",
        diagnosisFinal: body.diagnosisFinal || "",
        diagnosis: body.diagnosisFinal || body.diagnosisProvisional || "",
        differentialDiagnosis: body.differentialDiagnosis || "",
        management: body.managementPlan || "",
        managementPlan: body.managementPlan || "", outcome: body.outcome || "", learningPoints: body.learningPoints || "",
        status: "pending"
      };
      resident.logs.cases.unshift(newCaseLog as any);
      playDemoSound("success");
      return { success: true, id: newCaseLog.id };
    }

    const procEditMatch = routePath.match(/^\/api\/students\/(\d+)\/procedure-logs\/(\d+)$/);
    if (method === "PATCH" && procEditMatch && body) {
      const resident = getDemoResident(requestedStudentId(path));
      const editId = Number(procEditMatch[2]);
      const existing = resident.logs.procedures.find((p: any) => p.id === editId);
      if (existing) {
        const catalog = demoData.departmentCatalog;
        const dynamicEnabled = Boolean(catalog.config.enabledFeatures?.dynamicProcedureFields);
        const activeFields = dynamicEnabled ? (catalog.procedureFields ?? []) : [];
        const procReq = catalog.procedures.find((p) => p.name === (body.procedureName ?? existing.procedureName));
        const prevCustom = existing.customFields && typeof existing.customFields === "object" ? { ...existing.customFields } : {};
        if (body.customFields && typeof body.customFields === "object") {
          for (const [k, v] of Object.entries(body.customFields as Record<string, string | null>)) {
            if (v === null) delete prevCustom[k];
            else if (typeof v === "string" && v.trim()) prevCustom[k] = v.trim();
          }
        }
        const merged = {
          ...existing,
          date: body.date ?? existing.date,
          group: body.procedureGroup ?? existing.group,
          procedureGroup: body.procedureGroup ?? existing.procedureGroup,
          procedureName: body.procedureName ?? existing.procedureName,
          patientUhid: body.patientUhid ?? existing.patientUhid,
          patientAge: body.patientAge ?? existing.patientAge,
          age: body.patientAge ?? existing.age,
          sex: body.sex ?? existing.sex,
          diagnosis: body.diagnosis ?? existing.diagnosis,
          setting: body.setting !== undefined ? body.setting : existing.setting,
          competencyLevel: body.competencyLevel ?? existing.competencyLevel,
          experience: body.competencyLevel ?? existing.experience,
          supervisorId: body.supervisorId ? Number(body.supervisorId) : existing.supervisorId,
          customFields: prevCustom,
        };
        if (dynamicEnabled) {
          const err = validateDynamicProcedureLogFields({
            requiredFields: procReq?.requiredLogFields ?? [],
            fields: activeFields,
            entry: merged,
            previousEntry: existing,
          });
          if (err) throw new Error(err);
        }
        Object.assign(existing, merged, {
          supervisorId: Number(body.supervisorId || existing.supervisorId),
          customFields: body.customFields ?? existing.customFields ?? {},
          status: "pending",
          facultyRemarks: null,
          facultyVerifiedLevel: null,
        });
        playDemoSound("success");
        return existing;
      }
    }

    if (path.includes("/procedure-logs") && body) {
      const resident = getDemoResident(requestedStudentId(path));
      const catalog = demoData.departmentCatalog;
      const dynamicEnabled = Boolean(catalog.config.enabledFeatures?.dynamicProcedureFields);
      const activeFields = dynamicEnabled ? (catalog.procedureFields ?? []) : [];
      const customFieldIds = new Set(activeFields.filter((f) => !isBuiltInProcedureField(f.id)).map((f) => f.id));
      const cleanCustomFields = dynamicEnabled ? normalizeCustomProcedureFieldValues(body.customFields, customFieldIds) : {};
      if (dynamicEnabled) {
        const procReq = catalog.procedures.find((p) => p.name === body.procedureName);
        const err = validateDynamicProcedureLogFields({
          requiredFields: procReq?.requiredLogFields ?? [],
          fields: activeFields,
          entry: { ...body, customFields: cleanCustomFields },
        });
        if (err) throw new Error(err);
      }
      const newProcedureLog = {
        id: nextDemoId(),
        number: resident.logs.procedures.length + 1,
        date: body.date,
        group: body.procedureGroup,
        procedureGroup: body.procedureGroup,
        patientUhid: body.patientUhid ?? "N/A",
        procedureName: body.procedureName,
        patientAge: body.patientAge || "N/A",
        age: body.patientAge || "Unknown",
        sex: body.sex || "",
        diagnosis: body.diagnosis || "",
        setting: body.setting ?? null,
        competencyLevel: body.competencyLevel || "N/A",
        experience: body.competencyLevel || "assisted",
        supervisorId: Number(body.supervisorId),
        customFields: cleanCustomFields,
        verifiedCompetency: "No",
        status: "pending",
      };
      resident.logs.procedures.unshift(newProcedureLog as any);
      playDemoSound("success");
      return { success: true, id: newProcedureLog.id };
    }

    if (path.includes("/academic-logs") && body) {
      const resident = getDemoResident(requestedStudentId(path));
      const facultyObj = demoData.professors.find(p => p.id === Number(body.supervisorId));
      const newAcademicLog = {
        id: nextDemoId(),
        number: demoData.logs.academics.length + 1,
        date: body.date,
        type: body.activityType,
        activityType: body.activityType,
        presentationType: body.presentationType || "N/A",
        topic: body.topic,
        faculty: facultyObj ? facultyObj.name : "Dr. Vivek Menon",
        status: "pending"
      };
      resident.logs.academics.unshift(newAcademicLog as any);
      playDemoSound("success");
      return { success: true, id: newAcademicLog.id };
    }

    if (path.includes("/postings") && body) {
      const resident = getDemoResident(requestedStudentId(path));
      const facultyObj = demoData.professors.find(p => p.id === Number(body.supervisorId));
      const newPosting = {
        id: nextDemoId(),
        ward: body.ward,
        unit: body.ward,
        startDate: body.startDate,
        endDate: body.endDate,
        supervisorId: body.supervisorId,
        supervisorName: facultyObj ? facultyObj.name : "Dr. Vivek Menon",
        status: "completed"
      };
      resident.postings.unshift(newPosting as any);
      playDemoSound("success");
      return { success: true, id: newPosting.id };
    }

    if (path.includes("/assessments") && body) {
      const newAssessment = {
        id: nextDemoId(),
        number: demoData.assessments.length + 1,
        examName: body.examName,
        type: body.type,
        date: body.date,
        marks: Number(body.marks),
        maximum: 100,
        assessorId: 2,
        assessorName: "Dr. Vivek Menon",
        grade: Number(body.marks) >= 85 ? "A" : Number(body.marks) >= 70 ? "B" : "C"
      };
      demoData.assessments.unshift(newAssessment as any);
      return { success: true, id: newAssessment.id };
    }
    
    if (path.includes("/professors/yearly-attendance") && body) {
      const { records } = body;
      const residents = getActiveDemoProfile().residents || [];
      for (const rec of (records || [])) {
        const resident = residents.find((r: any) => r.student.id === rec.studentId);
        if (resident) {
          if (!resident.attendance) resident.attendance = [];
          const dateKey = `YEAR_${rec.year}`;
          const existingIndex = resident.attendance.findIndex((a: any) => a.date === dateKey);
          if (rec.percentage == null) {
            if (existingIndex >= 0) {
              resident.attendance.splice(existingIndex, 1);
            }
          } else {
            const attEntry = {
              id: existingIndex >= 0 ? resident.attendance[existingIndex].id : Date.now() + rec.studentId + Number(rec.year),
              studentId: rec.studentId,
              date: dateKey,
              status: "present",
              clockIn: String(rec.percentage),
              clockOut: null,
              verifiedBy: 2,
              verifierName: "Dr. Vivek Menon",
              createdAt: new Date().toISOString(),
            };
            if (existingIndex >= 0) {
              resident.attendance[existingIndex] = attEntry;
            } else {
              resident.attendance.push(attEntry);
            }
          }
        }
      }
      playDemoSound("success");
      return { success: true, count: records?.length || 0 };
    }
    if (path.includes("/professors/attendance") && body) {
      const { date, records } = body;
      const residents = getActiveDemoProfile().residents || [];
      for (const rec of (records || [])) {
        const resident = residents.find((r: any) => r.student.id === rec.studentId);
        if (resident) {
          if (!resident.attendance) resident.attendance = [];
          const existingIndex = resident.attendance.findIndex((a: any) => a.date === date);
          const attEntry = {
            id: existingIndex >= 0 ? resident.attendance[existingIndex].id : Date.now() + rec.studentId,
            studentId: rec.studentId,
            date,
            status: rec.status,
            clockIn: rec.clockIn || (rec.status === "present" || rec.status === "half_day" ? "08:30" : null),
            clockOut: rec.clockOut || (rec.status === "present" ? "16:30" : rec.status === "half_day" ? "13:00" : null),
            verifiedBy: 2,
            verifierName: "Dr. Vivek Menon",
            createdAt: new Date().toISOString(),
          };
          if (existingIndex >= 0) {
            resident.attendance[existingIndex] = attEntry;
          } else {
            resident.attendance.unshift(attEntry);
          }
        }
      }
      playDemoSound("success");
      return { success: true, count: records?.length || 0 };
    }

    if (path.includes("/leave-records") && body) {
      const resident = getDemoResident(requestedStudentId(path));
      const start = new Date(body.startDate);
      const end = new Date(body.endDate);
      const totalDays = Math.ceil((end.getTime() - start.getTime()) / (1000 * 3600 * 24)) + 1;
      
      const newLeave = {
        id: nextDemoId(),
        number: demoData.leaveRecords.length + 1,
        appliedOn: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        leaveType: body.leaveType,
        startDate: body.startDate,
        endDate: body.endDate,
        fromDate: body.startDate,
        toDate: body.endDate,
        totalDays: totalDays,
        reason: body.reason,
        approvedBy: "Pending",
        status: "pending"
      };
      resident.leaveRecords.unshift(newLeave as any);
      playDemoSound("success");
      return { success: true, id: newLeave.id };
    }

    if (path.includes("/thesis") && body) {
      (demoData as any).thesis = {
        thesisTitle: body.thesisTitle || "",
        guideId: body.guideId || null,
        coGuideId: body.coGuideId || null,
        protocolSubmissionDate: body.protocolSubmissionDate || null,
        iecClearanceDate: body.iecClearanceDate || null,
        dataCollectionStartDate: body.dataCollectionStartDate || null,
        dataCollectionEndDate: body.dataCollectionEndDate || null,
        submissionDate: body.submissionDate || null,
      };
      return { success: true, data: (demoData as any).thesis };
    }

    if (path.includes("/certifications") && body) {
      if (!(demoData as any).certifications) (demoData as any).certifications = [];
      const newCert = {
        id: nextDemoId(),
        title: body.title,
        provider: body.provider,
        issueDate: body.issueDate,
        expiryDate: body.expiryDate,
        certificateUrl: body.certificateUrl,
      };
      (demoData as any).certifications.unshift(newCert);
      return { success: true, id: newCert.id };
    }

    throw new Error("This action is not available in the demo.");
  }

  if (method === "DELETE") {
    const procDeleteMatch = routePath.match(/^\/api\/students\/(\d+)\/procedure-logs\/(\d+)$/);
    if (procDeleteMatch) {
      const resident = getDemoResident(requestedStudentId(path));
      const logId = Number(procDeleteMatch[2]);
      const idx = resident.logs.procedures.findIndex((p: any) => p.id === logId);
      if (idx >= 0) resident.logs.procedures.splice(idx, 1);
      return { success: true };
    }
    const adminProcDeleteMatch = routePath.match(/^\/api\/admin\/department\/procedures\/(\d+)$/);
    if (adminProcDeleteMatch) {
      const procId = Number(adminProcDeleteMatch[1]);
      const catalog = demoData.departmentCatalog;
      const idx = catalog.procedures.findIndex((p) => p.id === procId);
      if (idx >= 0) catalog.procedures.splice(idx, 1);
      catalog.config.requiredProcedures = catalog.procedures.reduce((sum, p) => sum + p.required, 0);
      return { success: true };
    }
    const adminGroupDeleteMatch = routePath.match(/^\/api\/admin\/department\/procedure-groups\/([^/]+)$/);
    if (adminGroupDeleteMatch) {
      const groupName = decodeURIComponent(adminGroupDeleteMatch[1]);
      const catalog = demoData.departmentCatalog;
      catalog.procedures = catalog.procedures.filter((p) => p.group !== groupName);
      catalog.config.requiredProcedures = catalog.procedures.reduce((sum, p) => sum + p.required, 0);
      return { success: true };
    }
  }

  throw new Error("This action is not available in the demo.");
}


/** A shared, disposable workspace for the demo's resident, faculty, and HOD roles. */
export async function handleDemoRequest(method: string, path: string, body?: any) {
  const requestedSession = getCurrentUser();
  if (!requestedSession?.isDemoMode) throw new Error("This demo session has ended.");
  await ensureDemoDepartmentsLoaded();
  const user = getCurrentUser();
  if (!user?.isDemoMode || user.id !== requestedSession.id || user.departmentId !== requestedSession.departmentId) throw new Error("The demo role or department changed. Please try again.");
  const route = path.split("?")[0];
  const changing = method !== "GET";
  if (route.startsWith("/api/admin/") && user.role !== "hod") throw new Error("Switch to the demo HOD to manage this department.");
  const studentMatch = route.match(/^\/api\/students\/(\d+)/);
  if (studentMatch) {
    const studentId = Number(studentMatch[1]);
    if (!getActiveDemoProfile().residents.some((resident) => resident.student.id === studentId)) throw new Error("Demo resident not found.");
    if (user.role === "student" && studentId !== user.studentProfileId) throw new Error("Switch to that demo resident to view their records.");
    if (changing && user.role !== "student" && !/\/(assessments|review)(?:\/|$)/.test(route)) throw new Error("Switch to the demo resident to submit this record.");
  }
  const departmentMatch = route.match(/^\/api\/departments\/(\d+)/);
  if (departmentMatch && Number(departmentMatch[1]) !== user.departmentId) throw new Error("Switch to that demo department first.");
  const review = route.match(/^\/api\/logs\/(case|procedure|academic|clinical_work|clinical-work|conference)\/(\d+)\/review$/);
  if (review) {
    const key = review[1] === "case" ? "cases" : review[1] === "procedure" ? "procedures" : review[1] === "academic" ? "academics" : "clinicalWorks";
    const item = getActiveDemoProfile().residents.flatMap((resident) => review[1] === "conference" ? resident.conferences : resident.logs[key]).find((log) => log.id === Number(review[2]));
    if (!item || user.role === "student" || (user.role === "professor" && item.supervisorId !== user.id)) throw new Error("This demo entry is not assigned to you.");
    if (!["verified", "rejected"].includes(body?.status)) throw new Error("Choose a review decision.");
  }
  let result = handleDemoSettings(method, route, body);
  if (result === DEMO_NOT_HANDLED) result = handleDemoResources(method, path, body);
  if (result === DEMO_NOT_HANDLED) result = await executeDemoRequest(method, path, body);
  if (changing && getCurrentUser()?.isDemoMode) persistDemoWorkspace();
  // React views get independent snapshots, rather than references that mutate underneath them.
  return structuredClone(result);
}
