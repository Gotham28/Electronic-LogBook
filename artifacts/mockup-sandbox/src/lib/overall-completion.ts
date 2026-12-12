export type CompletionCategory = { key: string; label: string; logged: number; required: number; verified: number; href: string; hasTarget: boolean };
type Counts = { caseLogs?: any[]; procedureLogs?: any[]; clinicalWorkLogs?: any[]; academicLogs?: any[]; completion?: any };
type Config = { requiredCases?: number | null; requiredProcedures?: number | null; requiredAcademic?: number | null; enabledFeatures?: Record<string, unknown> } | null;

const count = (entries: any[] | undefined, predicate: (entry: any) => boolean) => entries?.filter(predicate).length || 0;

export function visibleCompletionCategories(logs: Counts, config: Config | undefined, clinicalWorkCategories: { period: string; required: number }[]): CompletionCategory[] {
  const features = config?.enabledFeatures ?? {};
  const clinicalTarget = clinicalWorkCategories.filter((item) => item.period === "total").reduce((sum, item) => sum + item.required, 0);
  const all: CompletionCategory[] = [
    { key: "cases", label: "Clinical cases", logged: count(logs.caseLogs, (l) => l.status !== "rejected"), required: config?.requiredCases ?? 0, verified: count(logs.caseLogs, (l) => l.status === "verified"), href: "/cases", hasTarget: config?.requiredCases !== null && config?.requiredCases !== undefined },
    logs.completion?.enrolled ? { key: "procedures", label: "Procedure target credit", logged: logs.completion.summary?.logged ?? 0, required: logs.completion.summary?.requiredTotal ?? 0, verified: logs.completion.summary?.creditedTowardTotal ?? 0, href: "/procedures", hasTarget: !!logs.completion.summary } : { key: "procedures", label: "Procedures", logged: count(logs.procedureLogs, (l) => l.status !== "rejected"), required: config?.requiredProcedures ?? 0, verified: count(logs.procedureLogs, (l) => l.status === "verified"), href: "/procedures", hasTarget: config?.requiredProcedures !== null && config?.requiredProcedures !== undefined },
    { key: "clinical-works", label: "Clinical work", logged: count(logs.clinicalWorkLogs, (l) => l.status !== "rejected"), required: clinicalTarget, verified: count(logs.clinicalWorkLogs, (l) => l.status === "verified"), href: "/clinical-works", hasTarget: clinicalTarget > 0 },
    { key: "academics", label: "Academic activities", logged: count(logs.academicLogs, (l) => l.status !== "rejected"), required: config?.requiredAcademic ?? 0, verified: count(logs.academicLogs, (l) => l.status === "verified"), href: "/academics", hasTarget: config?.requiredAcademic !== null && config?.requiredAcademic !== undefined },
  ];
  return all.filter((item) => item.href === "/cases" ? !features.hideCaseLogs : item.href === "/procedures" ? !features.hideProcedureLogs : item.href === "/clinical-works" ? !!features.clinicalWorks : true);
}

export function overallCompletion(categories: CompletionCategory[], enrolled: boolean, configured: boolean | undefined): number | null {
  const targets = categories.filter((item) => item.hasTarget && item.required > 0);
  return targets.length && !(enrolled && !configured) ? Math.round(targets.reduce((sum, item) => sum + Math.min(item.verified / item.required, 1), 0) / targets.length * 100) : null;
}
