export type ProcedureTargetRule = {
  targetKey: string;
  procedureTypeId?: number;
  group: string;
  name: string;
  required: number;
  acceptedRoles: string[];
};

export type ProcedureEvidence = {
  procedureTypeId?: number | null;
  group: string;
  name: string;
  status: "pending" | "verified" | "rejected";
  deleted: boolean;
  reviewerId: number | null;
  confirmedRole: string | null;
};

export type ProcedureTargetProgress = ProcedureTargetRule & {
  logged: number;
  verified: number;
  credited: number;
  remaining: number;
  status: "met" | "in_progress";
  unresolved: number;
};

export function calculateProcedureCompletion(rules: ProcedureTargetRule[], evidence: ProcedureEvidence[]) {
  const positiveRules = rules.filter((rule) => Number.isInteger(rule.required) && rule.required > 0);
  if (positiveRules.length === 0) return { configured: false as const, targets: [] as ProcedureTargetProgress[], summary: null };

  const active = evidence.filter(entry => !entry.deleted);
  const byType = new Map(rules.map(rule => [rule.procedureTypeId, rule]));
  const byLabel = new Map<string, ProcedureTargetRule | null>();
  for (const rule of rules) {
    const key = JSON.stringify([rule.group, rule.name]);
    byLabel.set(key, byLabel.has(key) ? null : rule);
  }
  let unmapped = 0;
  const grouped = new Map<string, ProcedureEvidence[]>();
  for (const entry of active) {
    const rule = entry.procedureTypeId != null ? byType.get(entry.procedureTypeId) : byLabel.get(JSON.stringify([entry.group, entry.name]));
    if (rule) {
      const matches = grouped.get(rule.targetKey) ?? [];
      matches.push(entry);
      grouped.set(rule.targetKey, matches);
    } else { unmapped++; }
  }
  const targets = positiveRules.map((rule) => {
    const matching = grouped.get(rule.targetKey) ?? [];
    const verifiedEntries = matching.filter((entry) => entry.status === "verified");
    const credited = verifiedEntries.filter((entry) => entry.reviewerId !== null && entry.confirmedRole !== null && rule.acceptedRoles.includes(entry.confirmedRole)).length;
    const remaining = Math.max(rule.required - credited, 0);
    return {
      ...rule,
      logged: matching.length,
      verified: verifiedEntries.length,
      credited,
      remaining,
      pending: matching.filter(entry=>entry.status==="pending").length,
      rejected: matching.filter(entry=>entry.status==="rejected").length,
      roleCounts: Object.fromEntries([...new Set(verifiedEntries.map(e=>e.confirmedRole).filter((r): r is string => !!r))].map(role=>[role,verifiedEntries.filter(e=>e.confirmedRole===role).length])),
      status: (credited >= rule.required ? "met" : "in_progress") as "met" | "in_progress",
      unresolved: verifiedEntries.filter(entry => !entry.reviewerId || !entry.confirmedRole).length,
    };
  });

  return {
    configured: true as const,
    targets,
    unmapped,
    optional: rules.filter(r=>r.required===0).map(r=>({group:r.group,name:r.name,logged:grouped.get(r.targetKey)?.length??0})),
    summary: {
      targetsMet: targets.filter((target) => target.status === "met").length,
      creditedTowardTotal: targets.reduce((sum, target) => sum + Math.min(target.credited, target.required), 0),
      requiredTotal: targets.reduce((sum, target) => sum + target.required, 0),
      remainingTotal: targets.reduce((sum, target) => sum + target.remaining, 0),
      logged: active.length,
      verified: active.filter(entry => entry.status === "verified").length,
    },
  };
}
