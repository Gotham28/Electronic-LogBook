export type SemanticStatusTone = "verified" | "pending" | "rejected" | "info" | "neutral";

const STATUS_BADGE_CLASSES: Record<SemanticStatusTone, string> = {
  verified: "border-emerald-300 bg-emerald-100 text-emerald-900",
  pending: "border-amber-300 bg-amber-100 text-amber-900",
  rejected: "border-rose-300 bg-rose-100 text-rose-900",
  info: "border-blue-300 bg-blue-100 text-blue-900",
  neutral: "border-slate-300 bg-slate-100 text-slate-700",
};

/** Maps common logbook, attendance, and shortfall statuses to Editorial Jewel & Earth badge classes. */
export function statusBadgeClasses(status: string): string {
  switch (status) {
    case "verified":
    case "present":
    case "on_track":
    case "approved":
    case "resolved":
    case "sent":
      return STATUS_BADGE_CLASSES.verified;
    case "rejected":
    case "absent":
    case "at_risk":
    case "failed":
      return STATUS_BADGE_CLASSES.rejected;
    case "pending":
    case "half_day":
    case "behind":
    case "in_progress":
    case "reopened":
      return STATUS_BADGE_CLASSES.pending;
    case "not_tracked":
      return STATUS_BADGE_CLASSES.neutral;
    default:
      return STATUS_BADGE_CLASSES.info;
  }
}

export type CategoryAccent = {
  iconBg: string;
  badge: string;
  barIndicator: string;
  barTrack: string;
  ringStroke: string;
  text: string;
  cardTint: string;
};

/** Editorial Jewel & Earth accents keyed by logbook category slug or label. */
export const CATEGORY_ACCENTS: Record<string, CategoryAccent> = {
  cases: {
    iconBg: "bg-emerald-800 text-white",
    badge: "border-emerald-300 bg-emerald-100 text-emerald-900",
    barIndicator: "bg-emerald-700",
    barTrack: "bg-emerald-100",
    ringStroke: "stroke-emerald-700",
    text: "text-emerald-800",
    cardTint: "border-t-4 border-t-emerald-700 bg-emerald-50/45",
  },
  procedures: {
    iconBg: "bg-emerald-500 text-white",
    badge: "border-emerald-300 bg-emerald-50 text-emerald-800",
    barIndicator: "bg-emerald-500",
    barTrack: "bg-emerald-100",
    ringStroke: "stroke-emerald-500",
    text: "text-emerald-600",
    cardTint: "border-t-4 border-t-emerald-500 bg-emerald-50/35",
  },
  "clinical-works": {
    iconBg: "bg-teal-600 text-white",
    badge: "border-teal-300 bg-teal-100 text-teal-900",
    barIndicator: "bg-teal-600",
    barTrack: "bg-teal-100",
    ringStroke: "stroke-teal-600",
    text: "text-teal-700",
    cardTint: "border-t-4 border-t-teal-500 bg-teal-50/40",
  },
  academics: {
    iconBg: "bg-green-600 text-white",
    badge: "border-green-300 bg-green-100 text-green-900",
    barIndicator: "bg-green-600",
    barTrack: "bg-green-100",
    ringStroke: "stroke-green-600",
    text: "text-green-700",
    cardTint: "border-t-4 border-t-green-500 bg-green-50/40",
  },
  conferences: {
    iconBg: "bg-fuchsia-600 text-white",
    badge: "border-fuchsia-300 bg-fuchsia-100 text-fuchsia-900",
    barIndicator: "bg-fuchsia-600",
    barTrack: "bg-fuchsia-100",
    ringStroke: "stroke-fuchsia-600",
    text: "text-fuchsia-700",
    cardTint: "border-t-4 border-t-fuchsia-500 bg-fuchsia-50/45",
  },
  awards: {
    iconBg: "bg-orange-500 text-white",
    badge: "border-orange-300 bg-orange-100 text-orange-900",
    barIndicator: "bg-orange-500",
    barTrack: "bg-orange-100",
    ringStroke: "stroke-orange-500",
    text: "text-orange-700",
    cardTint: "border-t-4 border-t-orange-500 bg-orange-50/45",
  },
  certifications: {
    iconBg: "bg-teal-600 text-white",
    badge: "border-teal-300 bg-teal-100 text-teal-900",
    barIndicator: "bg-teal-600",
    barTrack: "bg-teal-100",
    ringStroke: "stroke-teal-600",
    text: "text-teal-700",
    cardTint: "border-t-4 border-t-teal-500 bg-teal-50/45",
  },
  milestones: {
    iconBg: "bg-indigo-600 text-white",
    badge: "border-indigo-300 bg-indigo-100 text-indigo-900",
    barIndicator: "bg-indigo-600",
    barTrack: "bg-indigo-100",
    ringStroke: "stroke-indigo-600",
    text: "text-indigo-700",
    cardTint: "border-t-4 border-t-indigo-500 bg-indigo-50/45",
  },
  postings: {
    iconBg: "bg-amber-500 text-white",
    badge: "border-amber-300 bg-amber-100 text-amber-900",
    barIndicator: "bg-amber-500",
    barTrack: "bg-amber-100",
    ringStroke: "stroke-amber-500",
    text: "text-amber-700",
    cardTint: "border-t-4 border-t-amber-500 bg-amber-50/45",
  },
  attendance: {
    iconBg: "bg-sky-600 text-white",
    badge: "border-sky-300 bg-sky-100 text-sky-900",
    barIndicator: "bg-sky-600",
    barTrack: "bg-sky-100",
    ringStroke: "stroke-sky-600",
    text: "text-sky-700",
    cardTint: "border-t-4 border-t-sky-500 bg-sky-50/45",
  },
  thesis: {
    iconBg: "bg-rose-600 text-white",
    badge: "border-rose-300 bg-rose-100 text-rose-900",
    barIndicator: "bg-rose-600",
    barTrack: "bg-rose-100",
    ringStroke: "stroke-rose-600",
    text: "text-rose-700",
    cardTint: "border-t-4 border-t-rose-500 bg-rose-50/45",
  },
};

const DEFAULT_ACCENT: CategoryAccent = {
  iconBg: "bg-forest text-white",
  badge: "border-line-soft bg-mist text-forest",
  barIndicator: "bg-forest",
  barTrack: "bg-sage",
  ringStroke: "stroke-forest",
  text: "text-forest",
  cardTint: "border-t-2 border-t-forest",
};

export function getCategoryAccent(key: string): CategoryAccent {
  return CATEGORY_ACCENTS[key] ?? DEFAULT_ACCENT;
}
