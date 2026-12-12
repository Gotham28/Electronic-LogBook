type EditorSection = { id: string; items: readonly unknown[] };

type SectionInput = {
  editors: readonly EditorSection[];
  minimumGroups: ReadonlyArray<{ items: readonly unknown[] }>;
  academicSections?: readonly unknown[];
  logTypeCount?: number;
  residentCount?: number;
};

export type HodDepartmentSectionId = "log-types" | "minimums" | "postings" | "members" | "academic";

type HodDepartmentSection = {
  id: HodDepartmentSectionId;
  title: string;
  editorIds: readonly string[];
  status?: string;
};

function countLabel(count: number, singular: string) {
  return `${count} ${count === 1 ? singular : singular + "s"}`;
}

export function hodDepartmentSections({ editors, minimumGroups, academicSections, logTypeCount, residentCount }: SectionInput): HodDepartmentSection[] {
  const logTypes = editors.filter(({ id }) => !["postings", "academic", "logbook"].includes(id));
  const postings = editors.find(({ id }) => id === "postings");
  const academics = editors.filter(({ id }) => id === "academic" || id === "logbook");
  const minimumCount = minimumGroups.reduce((total, group) => total + group.items.length, 0);
  return [
    {
      id: "log-types", title: "Log types", editorIds: logTypes.map(({ id }) => id),
      status: logTypeCount === undefined ? undefined : logTypeCount + " configured",
    },
    {
      id: "minimums", title: "Training minimums", editorIds: [],
      status: `${countLabel(minimumCount, "target")}, ${countLabel(minimumGroups.length, "group")}`,
    },
    ...(postings ? [{
      id: "postings" as const, title: "Postings", editorIds: [postings.id],
      status: `${postings.items.length} configured`,
    }] : []),
    {
      id: "members", title: "Members and roles", editorIds: [],
      status: residentCount === undefined ? undefined : countLabel(residentCount, "resident"),
    },
    {
      id: "academic", title: "Academic sections", editorIds: academics.map(({ id }) => id),
      status: academicSections ? countLabel(academicSections.length, "section") : undefined,
    },
  ];
}
