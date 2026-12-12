import { psychiatryAssistantDestinations } from "@workspace/api-zod";
import type { WorkflowEntry } from "./types.js";

/**
 * Psychiatry workspace pages for residents. Each entry is available only when the department's
 * `psychiatryWorkspace` setting is on; the standard pages it replaces are switched off for those
 * departments in resident.ts, so a question about "case logs" lands here and not on /cases.
 */
const sources = ["lib/api-zod/src/psychiatry-assistant.ts", "artifacts/mockup-sandbox/src/components/pages/PsychiatryWorkspace.tsx"];

function stepsFor(destination: (typeof psychiatryAssistantDestinations)[number]): string[] {
  if (destination.id === "psychiatry-dashboard") return ["Open Dashboard to see your recent entries and what is waiting for verification."];
  if (destination.id === "psychiatry-logbook") return ["Open Logbook to see every entry you have saved.", "Use the filters to show one section group or one status."];
  if (destination.id === "psychiatry-profile") return ["Open My profile to see your account details."];
  if (destination.id.startsWith("psychiatry-group-")) return [`Open ${destination.title} in the sidebar to see its sections.`];
  if (destination.id === "psychiatry-summary") return ["Open Summary & print to see your full logbook report.", "Use Print to print it or save it as a PDF."];
  const where = destination.group ? `Open ${destination.title} from the ${destination.group} section of the sidebar.` : `Open ${destination.title}.`;
  return destination.add ? [where, `Choose "${destination.add}", fill in the form and save.`] : [where];
}

export const psychiatryWorkflows: readonly WorkflowEntry[] = psychiatryAssistantDestinations.map((destination) => ({
  id: destination.id,
  title: destination.title,
  roles: ["student"],
  aliases: destination.aliases,
  availability: { key: "psychiatryWorkspace", enabledWhen: true },
  href: destination.href,
  steps: stepsFor(destination),
  rules: ["The fields shown are set by your department's Psychiatry workspace."],
  blockers: [],
  sources,
}));
