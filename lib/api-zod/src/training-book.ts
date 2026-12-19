// One definition drives the resident form, API validation and printed columns.
import { z } from "zod";

export type BookField = {
  key: string;
  label: string;
  type: "text" | "textarea" | "date" | "number" | "select" | "month";
  options?: string[];
  optional?: boolean;
  max?: number;
  min?: number;
};
const field = (key: string, label: string, type: BookField["type"] = "text", optional = false): BookField => ({
  key,
  label,
  type,
  optional,
});
const select = (key: string, label: string, options: string[]): BookField => ({
  key,
  label,
  type: "select",
  options,
});
const number = (key: string, label: string, max = 100, min = 0): BookField => ({
  key,
  label,
  type: "number",
  min,
  max,
});
const year = select("year", "Training year", ["1", "2", "3"]);
const topic = field("topic", "Topic");
const presented = select("participation", "Participation", ["Presented", "Attended"]);
const progress = select("progress", "Progress", ["Good", "Satisfactory", "Unsatisfactory"]);
const level = select("level", "Level", ["Local", "State", "Regional", "National"]);
const end = field("end", "To", "date");
const place = field("place", "Place");
const remarks = field("remarks", "Remarks", "textarea", true);
const roles = ["O · Observed", "A · Assisted", "PA · Performed with assistance", "PI · Performed independently"];
export const appraisalAreas = [
  "Journal / recent advances",
  "Patient / laboratory / skill learning",
  "Self-directed learning and teaching",
  "Departmental and interdepartmental learning",
  "External and outreach activities / CME",
  "Thesis / research",
  "Logbook maintenance",
];
export const reportCriteria = ["Punctuality", "Communication skills", "Academic standard", "Dress code"];
export const reportGrades = ["Good", "Average", "Poor"] as const;
export const postingReportSchema = z
  .object({
    ratings: z.array(z.enum(reportGrades)).length(reportCriteria.length),
    remarks: z.string().trim().min(1).max(3000),
  })
  .strict();
export type PostingReport = z.infer<typeof postingReportSchema>;
export const portfolioCategories = [
  "Clinical Cases",
  "Posters & Paper Presentation",
  "Achievements",
  "Certificates",
  "Mini-CEX Rating Forms",
] as const;
export type PortfolioCategory = (typeof portfolioCategories)[number];
export const TRAINING_ATTACHMENT_MAX_COUNT = 10;
export const TRAINING_ATTACHMENT_MAX_PDF_BYTES = 10 * 1024 * 1024;
export const TRAINING_ATTACHMENT_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const trainingAttachmentContentTypes = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export type TrainingAttachmentContentType = (typeof trainingAttachmentContentTypes)[number];
export type TrainingAttachment = {
  id: string;
  fileName: string;
  contentType: TrainingAttachmentContentType;
  byteSize: number;
  caption: string | null;
  createdAt: string;
};
export type Register = {
  id: string;
  title: string;
  signer: string;
  fields: BookField[];
  staff?: boolean;
  photo?: boolean;
  attachments?: boolean;
  posting?: boolean;
  dateLabel?: string;
};
const register = (
  id: string,
  title: string,
  fields: BookField[],
  signer = "Moderator",
  options: Partial<Register> = {},
): Register => ({ id, title, fields, signer, ...options });
const event = [place, field("type", "Type"), topic, level];
export const bookRegisters: Register[] = [
  register(
    "course",
    "Course record and education",
    [
      field("degree", "PG degree / diploma"),
      field("period", "Academic years"),
      field("mbbs", "MBBS period"),
      field("college", "MBBS college"),
      field("medals", "Prizes / medals", "text", true),
      field("other", "Other degrees / diplomas", "text", true),
      field("affiliation", "Professional affiliations", "text", true),
      field("service", "NGO / social service", "text", true),
    ],
    "Guide",
    { photo: true },
  ),
  register(
    "units",
    "Clinical postings",
    [
      end,
      select("unit", "Unit / speciality", [
        "P1",
        "P2",
        "P3",
        "P4",
        "PICU",
        "NICU",
        "Hemato-Oncology",
        "Casualty",
        "District Residency Programme",
        "Other",
      ]),
      field("other", "Other unit, if applicable", "text", true),
    ],
    "Unit head / MO",
    { posting: true, dateLabel: "From" },
  ),
  register(
    "external",
    "Postings in other departments",
    [end, field("unit", "Unit / speciality clinic")],
    "Unit head / MO",
    { posting: true, dateLabel: "From" },
  ),
  register(
    "attendance",
    "Attendance and leave details",
    [
      year,
      number("percent", "Attendance %"),
      number("days", "Total leave days", 366),
      field("from", "Leave from", "date", true),
      field("end", "Leave to", "date", true),
      field("type", "Leave type", "text", true),
      remarks,
    ],
    "HOD",
    { staff: true },
  ),
  register("cases", "Case presentations", [field("diagnosis", "Diagnosis / case"), presented], "Moderator", {
    dateLabel: "Presentation date",
  }),
  register("panels", "Panel / group discussions", [field("topic", "Diagnosis / topic"), presented]),
  register("journal", "Journal clubs", [
    field("journal", "Journal"),
    field("volume", "Volume"),
    field("issue", "Issue"),
    field("topic", "Article title"),
    presented,
  ]),
  register("seminars", "Clinical seminars", [topic, presented]),
  register("lectures", "Lecture / theory classes", [topic, field("speaker", "Staff member")], "Staff"),
  register("cpc", "CPC / interdepartmental meetings", [topic, field("department", "Department"), presented]),
  register(
    "teaching",
    "UG teaching by PG students",
    [field("topic", "Topic taught"), select("term", "Term", ["III", "IV", "VI", "VII", "VIII", "IX"])],
    "HOD",
  ),
  register("guest", "Peditalk / guest lectures", [topic, field("speaker", "Guest speaker")], "HOD"),
  register(
    "camps",
    "Field visits / camps",
    [place, field("topic", "Outreach activity"), number("count", "Patients attended", 100000)],
    "Staff",
  ),
  register("events", "Meetings, symposia, CME, workshops and conferences", event, "HOD"),
  register("papers", "Scientific papers, posters and publications", event, "HOD"),
  register(
    "thesis",
    "Thesis progress and review",
    [
      select("work", "Work", [
        "Protocol / synopsis (within 6 months)",
        "Literature review (within 12 months)",
        "Results and observations (within 24 months)",
        "Analysis (within 27 months)",
        "Final submission (before 30 months)",
      ]),
      progress,
    ],
    "Guide",
  ),
  register(
    "monthly",
    "Monthly thesis progress",
    [field("month", "Month and year", "month"), field("topic", "Work / presentation / submission"), progress],
    "Guide",
  ),
  register(
    "methods",
    "Research methodology / biostatistics",
    [field("topic", "Workshop / session"), progress],
    "Guide",
  ),
  register(
    "marks",
    "Internal assessment",
    [field("period", "Period"), number("theory", "Theory %"), number("clinical", "Clinical %")],
    "HOD",
    { staff: true },
  ),
  register("procedures", "Paediatric procedure skills", [
    field("procedure", "Procedure"),
    select("role", "Category", roles),
  ]),
  register(
    "statistics",
    "Statistics, mortality and miscellaneous activities",
    [field("topic", "Particulars / module"), select("competency", "Remarks", ["K", "KH", "SH", "PS", "PI"])],
    "Staff",
  ),
  register(
    "appraisal",
    "Postgraduate student appraisal",
    [
      end,
      field("unit", "Department / unit"),
      ...appraisalAreas.map((label, i) => number("score" + i, label, 9, 1)),
      select("publications", "Publications", ["Yes", "No"]),
      remarks,
      field("remediation", "Remediation for any score below 4", "textarea", true),
    ],
    "Consultant / HOD",
    { staff: true, dateLabel: "From" },
  ),
  register(
    "reflection",
    "Reflections",
    [
      year,
      select("kind", "Reflection", ["Posting", "Critical incident"]),
      field("topic", "What happened?", "textarea"),
      field("meaning", "Why was it significant?", "textarea"),
      field("next", "What will you change?", "textarea"),
    ],
    "Guide",
    { photo: true },
  ),
  register(
    "portfolio",
    "Portfolio",
    [
      select("category", "Portfolio heading", [...portfolioCategories]),
      field("topic", "Title / topic"),
      field("subtitle", "Event, venue, journal or assessor", "text", true),
      field("diagnosis", "Diagnosis, award or rating", "text", true),
      field("details", "Summary / details", "textarea"),
    ],
    "Guide",
    { photo: true, attachments: true },
  ),
];
export const bookById = (id: string) => bookRegisters.find((section) => section.id === id);
export const bookDate = z
  .string()
  .regex(/^\d{4}-\d\d-\d\d$/)
  .refine((value) => {
    const d = new Date(value + "T00:00:00Z");
    return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === value;
  });
export const bookInput = z
  .object({
    section: z.string(),
    date: bookDate,
    values: z.record(z.string(), z.string().trim().max(6000)),
    studentId: z.number().int().positive().optional(),
    reviewerId: z.number().int().positive().optional(),
    postingId: z.number().int().positive().optional(),
    patientName: z.string().trim().min(1).max(160).optional(),
    ipNumber: z.string().trim().min(1).max(100).optional(),
    photo: z
      .string()
      .max(90000)
      .regex(/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/)
      .optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const section = bookById(data.section);
    const error = (message: string) => ctx.addIssue({ code: "custom", message });
    if (!section) return error("Unknown register");
    const v = data.values;
    if (Object.keys(v).some((k) => !section.fields.some((f) => f.key === k))) return error("Unexpected field");
    for (const f of section.fields) {
      const val = v[f.key];
      if (!val && f.optional) continue;
      if (
        !val ||
        (f.type !== "textarea" && val.length > 320) ||
        (f.options && !f.options.includes(val)) ||
        (f.type === "date" && !bookDate.safeParse(val).success) ||
        (f.type === "month" && !/^\d{4}-(0[1-9]|1[0-2])$/.test(val)) ||
        (f.type === "number" &&
          (!/^\d+(\.\d{1,2})?$/.test(val) ||
            +val < f.min! ||
            +val > f.max! ||
            (!["theory", "clinical", "percent"].includes(f.key) && !Number.isInteger(+val))))
      )
        return error("Check " + f.label);
    }
    if (v.end && v.end < (v.from || data.date)) error("End date precedes start date");
    if (section.id === "attendance" && Boolean(v.from) !== Boolean(v.end)) error("Supply both leave dates");
    if (v.unit === "Other" && !v.other) error("Enter a unit");
    if (section.id === "appraisal" && appraisalAreas.some((_, i) => +v["score" + i] < 4) && !v.remediation)
      error("Add remediation");
    if (
      (section.id === "cases") !== Boolean(data.patientName) ||
      ["cases", "procedures"].includes(section.id) !== Boolean(data.ipNumber)
    )
      error("Check patient fields");
    if ((section.id === "reflection") !== Boolean(data.postingId)) error("Check the linked posting");
    if (data.photo && !section.photo) error("Images unavailable here");
  });
export type BookInput = z.infer<typeof bookInput>;
export type BookEntry = Pick<BookInput, "section" | "date" | "values" | "postingId"> & {
  id: number;
  studentId: number;
  resident: string;
  reviewerId: number;
  reviewer: string;
  status: "pending" | "verified" | "returned";
  signedBy: string | null;
  signedAt: string | null;
  note: string | null;
  revision: number;
  hasPhoto: boolean;
  attachmentCount?: number;
};
export type BookPerson = { id: number; name: string; role: string; mentorId?: number | null };
export type BookSummary = {
  staff: BookPerson[];
  residents: BookPerson[];
  profile: null | {
    name: string;
    batch: string;
    joined: string;
    registration: string | null;
    guide: string | null;
    mentorId: number | null;
    college: string;
  };
};
export function bookDays(from: string, to: string) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
}
