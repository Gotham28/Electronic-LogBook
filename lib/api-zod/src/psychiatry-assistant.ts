import { PSYCHIATRY_BASE, psychiatryNavigation, psychiatryPages } from "./psychiatry-workspace.js";

/**
 * The Psychiatry workspace pages Mochi can point a resident to. The server turns these into
 * Mochi's workflow entries and the web app uses the same ids and links as its list of allowed
 * "Go to" buttons, so the two can never disagree. Used only when `psychiatryWorkspace` is on.
 */
export interface PsychiatryAssistantDestination {
  id: string;
  title: string;
  href: string;
  /** The sidebar group the page sits in; absent for pages outside the three groups. */
  group?: string;
  /** Words residents use for the page. */
  aliases: readonly string[];
  /** The page's add button text, when it has one. */
  add?: string;
}

const SECTION_ALIASES: Record<string, readonly string[]> = {
  opd: ["opd", "opd log", "opd logs", "outpatient", "out patient"],
  ward: ["ward", "ward log", "ward logs", "ward case", "inpatient", "in patient"],
  "short-cases": ["short case", "case log", "case logs", "my cases", "cases", "case"],
  long: ["long case", "long cases"],
  cl: ["consultation liaison", "liaison", "referral", "referrals"],
  emer: ["emergency", "emergencies", "psychiatric emergency", "psychiatric emergencies"],
  psy: ["clinical psychology", "psychology", "intervention", "interventions"],
  comm: ["community outreach", "outreach", "community"],
  proc: ["procedure", "procedures", "procedure log"],
  a_cp: ["case presentation", "case presentations", "presentation"],
  a_sem: ["seminar", "seminars", "lecture", "lectures"],
  a_jc: ["journal club", "journal clubs", "journal"],
  a_ug: ["ug teaching", "undergraduate teaching", "ug class", "teaching"],
  a_intern: ["intern training", "intern", "interns"],
  a_cme: ["cme", "conference", "conferences", "continuing medical education"],
  thesis: ["thesis"],
  research: ["research", "other research", "research project", "publication"],
  ach: ["achievement", "achievements", "award", "awards"],
  postings: ["posting", "postings", "rotation", "rotations"],
  rem: ["remark", "remarks"],
  summary: ["summary", "print", "print my logbook", "pdf", "download", "report", "export"],
};

const GROUP_IDS: Record<string, string> = { Clinical: "clinical", Academics: "academics", "Research & records": "records" };

/** Where a Psychiatry section opens (matches the web app's psychiatrySectionHref). */
function sectionHref(key: string) {
  return `${PSYCHIATRY_BASE}/${key}`;
}

export const psychiatryAssistantDestinations: readonly PsychiatryAssistantDestination[] = [
  { id: "psychiatry-dashboard", title: "Dashboard and progress", href: "/",
    aliases: ["dashboard", "home", "progress", "my progress", "how am i doing"] },
  { id: "psychiatry-logbook", title: "Logbook", href: "/logbook",
    aliases: ["logbook", "my logbook", "all entries", "my entries", "entries"] },
  { id: "psychiatry-profile", title: "My profile", href: "/profile",
    aliases: ["profile", "my profile", "my details", "details", "my information", "my info", "personal details", "account details"] },
  ...psychiatryNavigation.flatMap((group) => [
    { id: `psychiatry-group-${GROUP_IDS[group.label]}`, title: group.label, href: `${PSYCHIATRY_BASE}/group/${GROUP_IDS[group.label]}`,
      aliases: [group.label.toLowerCase(), `${group.label.toLowerCase()} section`] },
    ...group.links.filter(([key]) => key !== "home").map(([key, label]) => ({
      id: `psychiatry-${key}`,
      title: label,
      href: sectionHref(key),
      group: group.label,
      aliases: SECTION_ALIASES[key] ?? [label.toLowerCase()],
      add: Object.hasOwn(psychiatryPages, key) ? psychiatryPages[key].add : undefined,
    })),
  ]),
];

/** Mochi button id → the only link that button may open. */
export const psychiatryAssistantRoutes: Readonly<Record<string, string>> = Object.fromEntries(
  psychiatryAssistantDestinations.map((destination) => [destination.id, destination.href]),
);
