import type { DemoConfiguration, DemoDepartmentSnapshot } from "../../../../lib/api-zod/src/demo-configuration";
import type { AcademicLogbookProfile } from "./academic-logbook";
import type { LogCustomFieldDefinition } from "./log-custom-fields";
import { resolveProcedureFieldDefinitions, type ProcedureFieldDefinition } from "./procedure-log-fields";
import { SESSION_CLEARED_EVENT } from "./session";
import { PSYCHIATRY_UNITS } from "../../../../lib/api-zod/src/psychiatry-short-cases";
import { computeMonthlyAssessmentTotal } from "../../../../lib/api-zod/src/monthly-assessments";

export const DEMO_DEPARTMENT_CHANGED_EVENT = "arogya-demo-department-changed";

export type DemoCatalogItem = {
  id: number;
  name: string;
  value: string;
  required: number;
  period?: "total" | "month";
  parentValue?: string | null;
};

export type DemoProfileData = {
  departmentCatalog: {
    department: { id: number; name: string; code: string };
    hod: { id: number; name: string; fullName: string };
    config: {
      requiredCases: number | null;
      requiredProcedures: number | null;
      requiredAcademic: number | null;
      enabledFeatures: Record<string, boolean>;
      procedureLogFields?: ProcedureFieldDefinition[] | null;
    };
    procedures: Array<{ id: number; name: string; group: string; required: number; requiredLogFields?: string[] }>;
    procedureFields?: ProcedureFieldDefinition[];
    academics: DemoCatalogItem[];
    postings: DemoCatalogItem[];
    caseCategories: DemoCatalogItem[];
    competencyLevels: DemoCatalogItem[];
    leaveTypes: DemoCatalogItem[];
    conferenceLevels: DemoCatalogItem[];
    clinicalWorkCategories: DemoCatalogItem[];
    clinicalWorkSubtypes: DemoCatalogItem[];
    postingSchedule: Array<{ trainingYear: number; postingValue: string; months: number }>;
    caseLogFields?: LogCustomFieldDefinition[];
    academicLogbook?: AcademicLogbookProfile | null;
    readOnlyConfig?: boolean;
    // Label overrides only, matching the migration backfill; no entry means the registry default.
    labels?: Record<string, string>;
  };
  students: any[];
  studentProfile: any;
  postings: any[];
  logs: { cases: any[]; procedures: any[]; academics: any[]; clinicalWorks: any[] };
  professors: any[];
  hodAnalytics: any;
  leaveBalance: Record<string, unknown>;
  leaveRecords: any[];
  attendance?: any[];
  assessments: any[];
  thesis: any | null;
  certifications: any[];
  residents: DemoResident[];
  catalogItems: Array<DemoCatalogItem & { kind: string }>;
  logbookSections: DemoDepartmentSnapshot["logbookSections"];
  labelRevisions: Record<string, number>;
  extras: Record<string, any>;
};

export type DemoResident = {
  assessments: any[];
  monthlyAssessments?: any[];
  certifications: any[];
  conferences: any[];
  awards: any[];
  thesis: any | null;
  student: any;
  studentProfile: any;
  postings: any[];
  logs: { cases: any[]; procedures: any[]; academics: any[]; clinicalWorks: any[] };
  leaveBalance: Record<string, unknown>;
  leaveRecords: any[];
  attendance?: any[];
};

export type DemoDepartmentProfile = {
  id: number;
  label: string;
  accent: string;
  data: DemoProfileData;
};


const WORKSPACE_KEY = "elogbook-demo-workspace";
export const DEMO_WORKSPACE_CHANGED_EVENT = "arogya-demo-workspace-changed";
export const DEMO_RESIDENT_CHANGED_EVENT = "arogya-demo-resident-changed";
const RESIDENT_KEY = "elogbook-demo-resident";
export const DEMO_RESIDENT_NAMES = ["Kavya Nair", "Arjun Menon", "Meera Krishnan"];
const hod = { id: 3, name: "Dr. Priya Sharma", fullName: "Dr. Priya Sharma", role: "hod", email: "priya.sharma.demo@example.com" };
const professors = [{ id: 2, fullName: "Dr. Vivek Menon", name: "Dr. Vivek Menon", email: "vivek.menon.demo@example.com", role: "professor", title: "Associate Professor" }];
export const demoDepartmentProfiles: DemoDepartmentProfile[] = [];
export let demoDepartmentOptions: Array<{ id: number; label: string; disabled: boolean }> = [];
let baseline: DemoConfiguration | null = null;
let loading: Promise<void> | null = null;
let generation = 0;

function createDepartmentProfile(snapshot: DemoDepartmentSnapshot): DemoDepartmentProfile {
  const source = structuredClone(snapshot);
  const options = (kind: string) => source.catalog.filter((item) => item.kind === kind);
  const features = source.config.enabledFeatures as Record<string, boolean>;
  const procedureFields = resolveProcedureFieldDefinitions(source.config.procedureLogFields, Boolean(features.dynamicProcedureFields));
  const roleField = procedureFields.find((field) => field.id === "competencyLevel");
  const competencyLevels = features.dynamicProcedureFields
    ? (roleField?.options ?? []).map((value, index) => options("competency_level").find((item) => item.value === value)
      ?? { id: -(index + 1), name: value, value, required: 0, period: "total" as const })
    : options("competency_level");
  return {
    id: source.department.id, label: source.department.name, accent: "var(--gothos-forest)",
    data: {
      departmentCatalog: {
        department: source.department, hod: structuredClone(hod), config: { ...source.config, enabledFeatures: features },
        procedures: source.procedures,
        procedureFields,
        caseLogFields: source.config.caseLogFields ?? [], academicLogbook: source.academicLogbook,
        academics: options("academic"), postings: options("posting"), caseCategories: options("case_category"),
        competencyLevels, leaveTypes: options("leave_type"), conferenceLevels: options("conference_level"),
        clinicalWorkCategories: options("clinical_work_category"), clinicalWorkSubtypes: options("clinical_work_subtype"),
        postingSchedule: source.postingSchedule, labels: source.labels, readOnlyConfig: false,
      },
      students: [], studentProfile: null, postings: [], logs: { cases: [], procedures: [], academics: [], clinicalWorks: [] },
      professors: structuredClone(professors), hodAnalytics: null, leaveBalance: {}, leaveRecords: [], attendance: [],
      assessments: [], thesis: null, certifications: [], residents: [], catalogItems: source.catalog,
      logbookSections: source.logbookSections, labelRevisions: {},
      extras: features.psychiatryWorkspace ? { unitChiefs: PSYCHIATRY_UNITS.map((unit) => ({ unit, userId: professors[0].id, name: professors[0].name })) } : {},
    },
  };
}

function updateOptions() {
  demoDepartmentOptions = demoDepartmentProfiles.map(({ id, label }) => ({ id, label, disabled: false }));
}

export function persistDemoWorkspace(): void {
  if (!baseline) return;
  // Derived dashboard aliases duplicate whole resident histories. Store the canonical
  // resident records only, keeping a many-department demo within browser session quota.
  const profiles = demoDepartmentProfiles.map((profile) => ({ ...profile, data: { ...profile.data,
    students: [], studentProfile: null, postings: [], logs: { cases: [], procedures: [], academics: [], clinicalWorks: [] },
    hodAnalytics: null, leaveRecords: [], attendance: [] } }));
  window.sessionStorage.setItem(WORKSPACE_KEY, JSON.stringify({ baseline, profiles }));
}

export function initializeDemoDepartments(configuration: DemoConfiguration): void {
  if (configuration?.sourceCollege?.code !== "kannur-medical-college" || !Array.isArray(configuration.departments)
      || !configuration.departments.length || configuration.departments.some((item) => !item.department?.id || !item.config
        || !Array.isArray(item.catalog) || !Array.isArray(item.procedures) || !item.logbookSections)) {
    throw new Error("Kannur demo settings could not be loaded. Please try again.");
  }
  baseline = structuredClone(configuration);
  demoDepartmentProfiles.splice(0, demoDepartmentProfiles.length, ...configuration.departments.map(createDepartmentProfile));
  demoDepartmentProfiles.forEach(buildYearOfActivity);
  updateOptions();
  persistDemoWorkspace();
}

export function clearDemoWorkspace(): void {
  generation++;
  loading = null;
  baseline = null;
  demoDepartmentProfiles.splice(0);
  demoDepartmentOptions = [];
  window.sessionStorage.removeItem(WORKSPACE_KEY);
  window.sessionStorage.removeItem(RESIDENT_KEY);
}

export async function ensureDemoDepartmentsLoaded(fresh = false): Promise<void> {
  if (!fresh && demoDepartmentProfiles.length) return;
  if (!fresh && loading) return loading;
  if (!fresh) {
    try {
      const stored = JSON.parse(window.sessionStorage.getItem(WORKSPACE_KEY) || "null");
      if (stored?.baseline?.sourceCollege?.code === "kannur-medical-college" && Array.isArray(stored.profiles) && stored.profiles.length) {
        baseline = stored.baseline;
        demoDepartmentProfiles.splice(0, demoDepartmentProfiles.length, ...stored.profiles);
        demoDepartmentProfiles.forEach(refreshDerivedData);
        updateOptions();
        return;
      }
    } catch { window.sessionStorage.removeItem(WORKSPACE_KEY); }
  }
  const requestGeneration = generation;
  const request = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(`${import.meta.env?.VITE_API_URL || ""}/api/demo/departments`, {
        credentials: "omit", cache: "no-store", signal: controller.signal,
      });
      if (!response.ok) throw new Error("Kannur demo settings are unavailable. Please try again.");
      const configuration: DemoConfiguration = await response.json();
      if (requestGeneration !== generation) throw new Error("This demo session has ended.");
      initializeDemoDepartments(configuration);
    } finally { clearTimeout(timeout); }
  })();
  loading = request;
  try { await request; } finally { if (loading === request) loading = null; }
}

export function resetDemoWorkspace(): void {
  if (!baseline) throw new Error("Kannur demo settings are not loaded.");
  initializeDemoDepartments(baseline);
  window.dispatchEvent(new CustomEvent(DEMO_WORKSPACE_CHANGED_EVENT));
}

if (typeof window !== "undefined") window.addEventListener(SESSION_CLEARED_EVENT, clearDemoWorkspace);

type ResidentSeed = { id: number; joinedYear: number; caseCount: number; procedureCount: number; academicCount: number; clinicalCount: number };
const residentSeeds: ResidentSeed[] = [
  { id: 1, joinedYear: 2024, caseCount: 132, procedureCount: 70, academicCount: 50, clinicalCount: 72 },
  { id: 4, joinedYear: 2025, caseCount: 64, procedureCount: 32, academicCount: 24, clinicalCount: 42 },
  { id: 7, joinedYear: 2025, caseCount: 18, procedureCount: 10, academicCount: 7, clinicalCount: 15 },
];

function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function activityDate(index: number, count: number, random: () => number): string {
  const now = new Date();
  const month = Math.floor(index * 12 / Math.max(count, 1));
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + month, 1));
  const day = Math.floor(random() * 23) + 2;
  date.setUTCDate(Math.min(day, month === 11 ? now.getUTCDate() : 28));
  return date.toISOString().slice(0, 10);
}

function activityStatus(index: number, seed: number, forcePending = false): "verified" | "pending" | "rejected" {
  if (forcePending) return "pending";
  const value = (index + seed) % 19;
  return value === 0 ? "rejected" : value === 5 ? "pending" : "verified";
}

function buildYearOfActivity(profile: DemoDepartmentProfile) {
  const catalog = profile.data.departmentCatalog;
  const features = catalog.config.enabledFeatures;
  const hasCases = !features.hideCaseLogs;
  const hasProcedures = !features.hideProcedureLogs;
  const hasClinicalWork = Boolean(features.clinicalWorks);
  const now = new Date();
  const residents: DemoResident[] = residentSeeds.map((seed, residentIndex) => {
    const random = seededRandom(profile.id * 1000 + seed.id);
    const name = DEMO_RESIDENT_NAMES[residentIndex];
    const departmentName = catalog.department.name;
    const registrationNumber = "DEMO-" + String(profile.id).padStart(2, "0") + "-" + String(residentIndex + 1).padStart(2, "0");
    const targetCases = catalog.config.requiredCases;
    const targetProcedures = catalog.config.requiredProcedures;
    const targetAcademics = catalog.config.requiredAcademic;
    const stageScale = residentIndex === 0 ? 1 : residentIndex === 1 ? 0.5 : 0.14;
    const caseCount = hasCases ? Math.round(Math.min(targetCases ?? 80, 160) * 0.8 * stageScale) : 0;
    const procedureCount = hasProcedures ? Math.round(Math.min(targetProcedures ?? 48, 100) * 0.7 * stageScale) : 0;
    const academicCount = Math.round(Math.min(targetAcademics ?? 30, 60) * 0.8 * stageScale);
    const clinicalCount = hasClinicalWork ? seed.clinicalCount : 0;

    const cases = Array.from({ length: caseCount }, (_, index) => {
      const labCaseFields = Boolean(features.microbiologyCaseFields);
      const sampleCategories = ["Blood culture", "Sputum examination", "Urine C/S", "Stool microscopy", "Pus aspirate", "CSF analysis"];
      const microProvisional = ["Enteric fever workup", "Pulmonary tuberculosis suspect", "Urinary tract infection (E. coli suspect)", "Acute bacterial meningitis", "Staphylococcal wound infection"];
      const sampleProcessing = "Sample inoculated onto 5% Sheep Blood agar and MacConkey agar. Incubated aerobically at 37°C for 24 hours. Gram stain performed showing Gram-negative bacilli. Biochemical testing (catalase, oxidase, citrate, TSI) initiated for species identification and Kirby-Bauer disc diffusion for antimicrobial susceptibility.";

      return {
        id: profile.id * 100000 + seed.id * 100 + index + 1,
        number: index + 1,
        supervisorId: professors[0].id, supervisorName: professors[0].name, customFields: {},
        date: activityDate(index, caseCount, random),
        patientUhid: "",
        patientAge: labCaseFields ? "28 years" : "",
        patientGender: labCaseFields ? (index % 2 === 0 ? "Male" : "Female") : "",
        age: labCaseFields ? "28 years" : "Sample",
        gender: labCaseFields ? (index % 2 === 0 ? "Male" : "Female") : "Sample",
        chiefComplaints: labCaseFields ? "" : "Generic sample summary for interface preview.",
        history: labCaseFields ? "" : "Sample entry.",
        examination: labCaseFields ? "" : "Sample entry.",
        investigations: labCaseFields ? sampleProcessing : "",
        diagnosisProvisional: labCaseFields ? microProvisional[index % microProvisional.length] : "Sample case entry " + String(index + 1).padStart(3, "0"),
        diagnosisFinal: labCaseFields ? microProvisional[index % microProvisional.length] : "Sample case entry " + String(index + 1).padStart(3, "0"),
        diagnosis: labCaseFields ? microProvisional[index % microProvisional.length] : "",
        differentialDiagnosis: "",
        management: labCaseFields ? sampleProcessing : "",
        category: labCaseFields ? sampleCategories[index % sampleCategories.length] : catalog.caseCategories[index % Math.max(catalog.caseCategories.length, 1)]?.value ?? null,
        status: activityStatus(index, seed.id, residentIndex === 0 && index === caseCount - 1),
      };
    });

    const procedures = Array.from({ length: procedureCount }, (_, index) => {
      const item = catalog.procedures[index % Math.max(catalog.procedures.length, 1)];
      const genericName = features.freeTextProcedures ? "Sample procedure activity" : "Sample procedure entry";
      const roleVal = catalog.competencyLevels[index % Math.max(catalog.competencyLevels.length, 1)]?.value ?? "assisted";
      const settingOptions = ["Ward", "Casualty", "OT", "NICU"];
      return {
        id: profile.id * 200000 + seed.id * 100 + index + 1,
        number: index + 1,
        date: activityDate(index, procedureCount, random),
        group: item?.group ?? "Sample activity",
        procedureGroup: item?.group ?? "Sample activity",
        patientUhid: features.dynamicProcedureFields ? `SRG-DEMO-${seed.id}${String(index + 1).padStart(2, "0")}` : "",
        procedureName: item?.name ?? genericName,
        patientAge: features.dynamicProcedureFields ? `${24 + (index * 7) % 45} years` : "Sample",
        age: features.dynamicProcedureFields ? `${24 + (index * 7) % 45} years` : "Sample",
        sex: features.dynamicProcedureFields ? (index % 2 === 0 ? "Male" : "Female") : undefined,
        diagnosis: features.dynamicProcedureFields ? "Surgical presentation / indication (demo sample)" : undefined,
        setting: features.dynamicProcedureFields ? settingOptions[index % settingOptions.length] : undefined,
        competencyLevel: roleVal,
        experience: roleVal,
        supervisorId: professors[0].id,
        supervisorName: professors[0].name,
        verifiedCompetency: "No",
        customFields: {},
        status: activityStatus(index, seed.id + 3, residentIndex === 0 && index === procedureCount - 1),
      };
    });

    const academics = Array.from({ length: academicCount }, (_, index) => {
      const activity = catalog.academics[index % Math.max(catalog.academics.length, 1)];
      return {
        id: profile.id * 300000 + seed.id * 100 + index + 1,
        number: index + 1,
        date: activityDate(index, academicCount, random),
        type: activity?.name ?? "Academic activity",
        activityType: activity?.name ?? "Academic activity",
        presentationType: "Sample presentation",
        topic: "Sample activity " + String(index + 1).padStart(2, "0"),
        description: "Generic sample activity for interface preview.",
        faculty: professors[0].name, supervisorId: professors[0].id, supervisorName: professors[0].name,
        status: activityStatus(index, seed.id + 7),
      };
    });

    const clinicalWorks = Array.from({ length: clinicalCount }, (_, index) => {
      const category = catalog.clinicalWorkCategories[index % Math.max(catalog.clinicalWorkCategories.length, 1)];
      const subtypes = catalog.clinicalWorkSubtypes.filter((item) => !item.parentValue || item.parentValue === category?.value);
      const subtype = subtypes.length ? subtypes[index % subtypes.length] : undefined;
      return {
        id: profile.id * 400000 + seed.id * 100 + index + 1,
        number: index + 1,
        date: activityDate(index, clinicalCount, random),
        category: category?.value ?? "Sample activity",
        categoryName: category?.name ?? "Sample activity",
        subType: subtype?.value ?? null,
        patientAge: "",
        patientSex: "",
        caseNumber: "",
        supervisorId: professors[0].id,
        supervisorName: professors[0].name,
        organSystem: null,
        clinicalFindings: "Generic sample summary for interface preview.",
        competency: catalog.competencyLevels[0]?.value ?? null,
        status: activityStatus(index, seed.id + 11),
      };
    });

    const postings = Array.from({ length: 3 }, (_, index) => {
      const posting = catalog.postings[index % Math.max(catalog.postings.length, 1)];
      const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + index * 4, 1));
      const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 3, 0));
      const unit = posting?.name ?? (features.freeTextPostingUnit ? "Sample rotation" : "Sample posting");
      return {
        id: profile.id * 500000 + seed.id * 10 + index + 1,
        ward: unit,
        unit,
        postingValue: posting?.value,
        startDate: start.toISOString().slice(0, 10),
        endDate: end.toISOString().slice(0, 10),
        supervisorId: professors[0].id,
        supervisorName: professors[0].name,
        status: "completed",
      };
    });

    const targets = [targetCases, targetProcedures, targetAcademics];
    const counts = [
      cases.filter((item) => item.status === "verified").length,
      procedures.filter((item) => item.status === "verified").length,
      academics.filter((item) => item.status === "verified").length,
    ];
    const configured = targets.map((target, index) => target === null ? null : target > 0 ? Math.min(counts[index] / target, 1) : 0).filter((value): value is number => value !== null);
    const completion = configured.length ? Math.round(configured.reduce((sum, value) => sum + value, 0) / configured.length * 100) : null;
    const student: any = {
      id: seed.id, userId: 1000 + seed.id,
      registrationNumber,
      fullName: name,
      name,
      email: "resident" + (residentIndex + 1) + ".demo@example.com",
      batch: String(seed.joinedYear),
      completion,
      overallCompletion: completion,
      status: "approved",
      shortfallStatus: completion === null ? "not_tracked" : completion >= 75 ? "on_track" : completion >= 40 ? "at_risk" : "behind",
      department: departmentName,
      departmentId: profile.id,
      mentorId: professors[0].id,
      verified: {
        cases: counts[0],
        procedures: counts[1],
        academics: counts[2],
        clinicalWork: clinicalWorks.filter((item) => item.status === "verified").length,
      },
      mentorName: professors[0].name,
      targets: { cases: targetCases, procedures: targetProcedures, academics: targetAcademics, clinicalWork: null },
    };
    const studentProfile = {
      id: seed.id,
      userId: 1000 + seed.id, mentorId: professors[0].id, mentorName: professors[0].name,
      user: { id: 1000 + seed.id, fullName: name, name, email: student.email, role: "student" },
      enrollmentYear: seed.joinedYear,
      completionStatus: student.shortfallStatus,
      departmentId: profile.id,
      registrationNumber,
      dateOfJoining: String(seed.joinedYear) + "-07-01T00:00:00Z",
    };
    const conferenceDate = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    const conferenceEnd = new Date(conferenceDate.getTime() + 24 * 60 * 60 * 1000);
    const leaveRecords = residentIndex === 0 ? [{
      id: profile.id * 10 + seed.id,
      number: 1,
      residentId: seed.id,
      residentName: name,
      appliedOn: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      leaveType: "academic",
      type: "academic",
      startDate: conferenceDate.toISOString().slice(0, 10),
      endDate: conferenceEnd.toISOString().slice(0, 10),
      fromDate: conferenceDate.toISOString().slice(0, 10),
      toDate: conferenceEnd.toISOString().slice(0, 10),
      totalDays: 2,
      reason: "Conference",
      approvedBy: "Pending",
      status: "pending",
    }] : [];

    for (const entries of [cases, procedures, academics, clinicalWorks]) {
      for (const entry of entries) Object.assign(entry, { createdAt: `${entry.date}T08:00:00Z` });
    }
    cases.sort((a, b) => b.date.localeCompare(a.date));
    procedures.sort((a, b) => b.date.localeCompare(a.date));
    academics.sort((a, b) => b.date.localeCompare(a.date));
    clinicalWorks.sort((a, b) => b.date.localeCompare(a.date));

    const attendance: any[] = [];
    // Yearly attendance is a department setting, not something the department's code decides.
    if (profile.data.departmentCatalog.config?.enabledFeatures?.yearlyAttendance) {
      attendance.push({
        id: profile.id * 1000 + seed.id * 100 + 1,
        studentId: seed.id,
        date: "YEAR_1",
        status: "present",
        clockIn: "88",
        clockOut: null,
        verifiedBy: 2,
        verifierName: "Dr. Vivek Menon",
        createdAt: "2025-06-30T10:00:00Z"
      });
      attendance.push({
        id: profile.id * 1000 + seed.id * 100 + 2,
        studentId: seed.id,
        date: "YEAR_2",
        status: "present",
        clockIn: "92",
        clockOut: null,
        verifiedBy: 2,
        verifierName: "Dr. Vivek Menon",
        createdAt: "2026-06-30T10:00:00Z"
      });
      attendance.push({
        id: profile.id * 1000 + seed.id * 100 + 3,
        studentId: seed.id,
        date: "YEAR_3",
        status: "present",
        clockIn: "95",
        clockOut: null,
        verifiedBy: 2,
        verifierName: "Dr. Vivek Menon",
        createdAt: "2026-10-15T10:00:00Z"
      });
    } else {
      const today = new Date();
      for (let dayOffset = 0; dayOffset < 30; dayOffset++) {
        const d = new Date(today.getTime() - dayOffset * 24 * 60 * 60 * 1000);
        if (d.getDay() === 0) continue;
        const dateStr = d.toISOString().slice(0, 10);
        const roll = (seed.id * 17 + dayOffset * 7) % 20;
        const status = roll === 0 ? "absent" : roll === 1 ? "leave" : roll === 2 ? "half_day" : "present";
        attendance.push({
          id: profile.id * 1000 + seed.id * 100 + dayOffset,
          studentId: seed.id,
          date: dateStr,
          status,
          clockIn: status === "present" || status === "half_day" ? "08:30" : null,
          clockOut: status === "present" ? "16:30" : status === "half_day" ? "13:00" : null,
          verifiedBy: 2,
          verifierName: "Dr. Vivek Menon",
          createdAt: `${dateStr}T08:35:00Z`
        });
      }
    }

    const monthlyAssessments: any[] = [];
    if (features.monthlyAssessment && residentIndex < 2) {
      const sampleMonths = residentIndex === 0
        ? [
            { month: 9, year: 2026, assessmentDate: "2026-09-30", offset: 0, remarks: "Consistent participation in medicolegal autopsy work and departmental seminars." },
            { month: 10, year: 2026, assessmentDate: "2026-10-31", offset: 1, remarks: "Strong communication and scene documentation skills." },
          ]
        : [
            { month: 10, year: 2026, assessmentDate: "2026-10-31", offset: 0, remarks: "Good initial adaptation to forensic postings." },
          ];
      for (const sample of sampleMonths) {
        const scores = {
          attitudeScore: 3 + ((residentIndex + sample.offset) % 2),
          conductScore: 4,
          integrityWorkingPotentialScore: 3 + (sample.offset % 2),
          interactionSupportingStaffScore: 3,
          interactionFacultyScore: 3 + (sample.offset % 2),
          groupWorkingPotentialScore: 3,
          dependentInWorkScore: 2 + (sample.offset % 2),
          participationDepartmentWorkScore: 3 + (sample.offset % 2),
          communicationSkillScore: 3 + ((residentIndex + sample.offset) % 2),
        };
        monthlyAssessments.push({
          id: `00000000-0000-4000-8000-${String(profile.id * 1000 + seed.id * 10 + sample.month).padStart(12, "0")}`,
          studentId: seed.id,
          evaluatorId: professors[0].id,
          month: sample.month,
          year: sample.year,
          assessmentDate: sample.assessmentDate,
          ...scores,
          totalScore: computeMonthlyAssessmentTotal(scores),
          remarks: sample.remarks,
          createdAt: `${sample.assessmentDate}T10:00:00Z`,
          updatedAt: `${sample.assessmentDate}T10:00:00Z`,
          studentName: name,
          registrationNumber,
          batch: String(seed.joinedYear),
          departmentName,
          evaluatorName: professors[0].name,
        });
      }
    }

    return { student, studentProfile, postings, logs: { cases, procedures, academics, clinicalWorks }, leaveBalance: {}, leaveRecords, attendance, assessments: [], monthlyAssessments, certifications: [], conferences: [], awards: [], thesis: null };
  });

  profile.data.residents = residents;
  profile.data.students = residents.map(({ student }) => student);
  profile.data.studentProfile = residents[0].studentProfile;
  profile.data.postings = residents[0].postings;
  profile.data.logs = residents[0].logs;
  profile.data.leaveBalance = residents[0].leaveBalance;
  profile.data.leaveRecords = residents.flatMap(({ leaveRecords }) => leaveRecords);
  profile.data.attendance = residents.flatMap(({ attendance }) => attendance || []);
  profile.data.hodAnalytics = createAnalytics(profile);
}

function createAnalytics(profile: DemoDepartmentProfile) {
  const residents = profile.data.residents;
  const allLogs = residents.flatMap(({ logs }) => [...logs.cases, ...logs.procedures, ...logs.academics, ...logs.clinicalWorks]);
  const procedureCounts = new Map<string, number>();
  residents.flatMap(({ logs }) => logs.procedures).forEach((item) => procedureCounts.set(item.procedureName, (procedureCounts.get(item.procedureName) ?? 0) + 1));
  const tracked = residents.map(({ student }) => student.completion).filter((value): value is number => value !== null);
  return {
    totalStudents: residents.length,
    avgCompletion: tracked.length ? Math.round(tracked.reduce((sum, value) => sum + value, 0) / tracked.length) : 0,
    logStats: {
      pending: allLogs.filter((item) => item.status === "pending").length,
      verified: allLogs.filter((item) => item.status === "verified").length,
      rejected: allLogs.filter((item) => item.status === "rejected").length,
    },
    topProcedures: [...procedureCounts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 5),
    students: residents.map(({ student }, index) => ({
      number: index + 1,
      name: student.fullName,
      department: student.department,
      registrationNumber: student.registrationNumber,
      dateOfJoining: String(residentSeeds[index].joinedYear) + "-07-01T00:00:00Z",
      status: "Active",
    })),
  };
}

function refreshDerivedData(profile: DemoDepartmentProfile) {
  const config = profile.data.departmentCatalog.config;
  for (const resident of profile.data.residents) {
    const student = resident.student;
    const counts = [
      resident.logs.cases.filter((item) => item.status === "verified").length,
      resident.logs.procedures.filter((item) => item.status === "verified").length,
      resident.logs.academics.filter((item) => item.status === "verified").length,
    ];
    const targets = [config.requiredCases, config.requiredProcedures, config.requiredAcademic];
    student.verified = {
      cases: counts[0], procedures: counts[1], academics: counts[2],
      clinicalWork: resident.logs.clinicalWorks.filter((item) => item.status === "verified").length,
    };
    const progress = targets.map((target, index) => target === null ? null : target > 0 ? Math.min(counts[index] / target, 1) : 0)
      .filter((value): value is number => value !== null);
    student.completion = progress.length ? Math.round(progress.reduce((sum, value) => sum + value, 0) / progress.length * 100) : null;
    student.overallCompletion = student.completion;
    student.shortfallStatus = student.completion === null ? "not_tracked" : student.completion >= 75 ? "on_track" : student.completion >= 40 ? "at_risk" : "behind";
  }
  profile.data.students = profile.data.residents.map(({ student }) => student);
  profile.data.hodAnalytics = createAnalytics(profile);
}


export function getDemoDepartmentProfile(id: number | null | undefined): DemoDepartmentProfile {
  const profile = demoDepartmentProfiles.find((item) => item.id === id) ?? demoDepartmentProfiles[0];
  if (!profile) throw new Error("Kannur demo settings are not loaded.");
  return profile;
}

export function getActiveDemoDepartmentId(): number {
  try {
    const user = JSON.parse(window.sessionStorage.getItem("elogbook-user") || "null");
    if (user?.isDemoMode && demoDepartmentProfiles.some((profile) => profile.id === Number(user.departmentId))) return Number(user.departmentId);
  } catch { /* An old session can select the first loaded department. */ }
  return demoDepartmentProfiles[0]?.id ?? 0;
}

export function getSelectedDemoResident(): DemoResident {
  const requested = Number(window.sessionStorage.getItem(RESIDENT_KEY));
  return getDemoResident(requested);
}

export function setSelectedDemoResident(id: number): boolean {
  const resident = getActiveDemoProfile().residents.find((item) => item.student.id === id);
  if (!resident) return false;
  window.sessionStorage.setItem(RESIDENT_KEY, String(id));
  const user = JSON.parse(window.sessionStorage.getItem("elogbook-user") || "null");
  if (user?.isDemoMode && user.role === "student") {
    Object.assign(user, { id: resident.student.userId, studentProfileId: id, name: resident.student.fullName,
      fullName: resident.student.fullName, email: resident.student.email });
    window.sessionStorage.setItem("elogbook-user", JSON.stringify(user));
  }
  window.dispatchEvent(new CustomEvent(DEMO_RESIDENT_CHANGED_EVENT));
  window.dispatchEvent(new CustomEvent(DEMO_DEPARTMENT_CHANGED_EVENT));
  return true;
}

export function setActiveDemoDepartmentId(id: number): boolean {
  if (!demoDepartmentProfiles.some((profile) => profile.id === id)) return false;
  const user = JSON.parse(window.sessionStorage.getItem("elogbook-user") || "null");
  if (!user?.isDemoMode) return false;
  user.departmentId = id;
  user.departmentName = getDemoDepartmentProfile(id).data.departmentCatalog.department.name;
  window.sessionStorage.setItem("elogbook-user", JSON.stringify(user));
  setSelectedDemoResident(getDemoDepartmentProfile(id).data.residents[0].student.id);
  window.dispatchEvent(new CustomEvent(DEMO_DEPARTMENT_CHANGED_EVENT, { detail: id }));
  return true;
}

export function setDemoDepartmentFeature(key: string, value: boolean): boolean {
  if (JSON.parse(window.sessionStorage.getItem("elogbook-user") || "null")?.role !== "hod") return false;
  const catalog = getActiveDemoProfile().departmentCatalog;
  catalog.config.enabledFeatures[key] = value;
  if (key === "dynamicProcedureFields") {
    catalog.procedureFields = resolveProcedureFieldDefinitions(catalog.config.procedureLogFields, value);
    const options = catalog.procedureFields.find((field) => field.id === "competencyLevel")?.options ?? [];
    catalog.competencyLevels = value ? options.map((option, index) => ({ id: -(index + 1), name: option, value: option, required: 0, period: "total" }))
      : getActiveDemoProfile().catalogItems.filter((item) => item.kind === "competency_level");
  }
  persistDemoWorkspace();
  return true;
}

export function resetDemoDepartmentFeatures(): boolean {
  const original = baseline?.departments.find((item) => item.department.id === getActiveDemoDepartmentId());
  if (!original) return false;
  getActiveDemoProfile().departmentCatalog.config.enabledFeatures = structuredClone(original.config.enabledFeatures) as Record<string, boolean>;
  persistDemoWorkspace();
  return true;
}

export function getActiveDemoProfile() { return getDemoDepartmentProfile(getActiveDemoDepartmentId()).data; }
export function getDemoResident(studentId?: number | string): DemoResident {
  const residents = getActiveDemoProfile().residents;
  return residents.find(({ student }) => student.id === Number(studentId)) ?? residents[0];
}

export const demoData = {
  get departmentCatalog() { return getActiveDemoProfile().departmentCatalog; },
  get students() { const profile = getDemoDepartmentProfile(getActiveDemoDepartmentId()); refreshDerivedData(profile); return profile.data.students; },
  get studentProfile() { return getSelectedDemoResident().studentProfile; },
  get postings() { return getSelectedDemoResident().postings; },
  get logs() { return getSelectedDemoResident().logs; },
  get professors() { return [...getActiveDemoProfile().professors, getActiveDemoProfile().departmentCatalog.hod]; },
  get hodAnalytics() { const profile = getDemoDepartmentProfile(getActiveDemoDepartmentId()); refreshDerivedData(profile); return profile.data.hodAnalytics; },
  get leaveBalance() { return getSelectedDemoResident().leaveBalance; },
  get leaveRecords() { return getActiveDemoProfile().residents.flatMap((resident) => resident.leaveRecords); },
  get attendance() { return getSelectedDemoResident().attendance ?? []; },
  get assessments() { return getSelectedDemoResident().assessments; },
  get monthlyAssessments() { return getSelectedDemoResident().monthlyAssessments ?? []; },
  get thesis() { return getSelectedDemoResident().thesis; },
  set thesis(value: any) { getSelectedDemoResident().thesis = value; },
  get certifications() { return getSelectedDemoResident().certifications; },
};
