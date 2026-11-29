import type { AcademicLogbookField, AcademicLogbookProfile, AcademicLogbookSection } from "../academic-logbook.js";

const allYears = [1, 2, 3];
const participation = ["Attended", "Presented"];

function section(
  value: string,
  topicLabel: string,
  years = allYears,
  options: Partial<AcademicLogbookSection> = {}
): AcademicLogbookSection {
  return { value, years, topicLabel, fields: [], ...options };
}

// Field definitions aligned with the Forensic Medicine paper logbook index union.
// TODO(confirm-with-faculty): Field lists and target requirements are proposed and subject to faculty confirmation.

// 1. Experience before joining PG course
// TODO(confirm-with-faculty): Verify pre-PG experience fields
const experienceBeforePgFields: AcademicLogbookField[] = [
  { key: "institution", label: "Institution / Hospital", type: "text", maxLength: 160 },
  { key: "designation", label: "Designation / Role", type: "text", maxLength: 160 },
  { key: "fromDate", label: "From date", type: "date" },
  { key: "toDate", label: "To date", type: "date" },
  { key: "natureOfWork", label: "Nature of work / duties", type: "textarea", maxLength: 500 },
];

// 2. Dissertation / Research work (Stages A-D from paper index)
// TODO(confirm-with-faculty): Confirm thesis stage options and requirements
const dissertationWorkFields: AcademicLogbookField[] = [
  {
    key: "stage",
    label: "Stage / Milestone",
    type: "select",
    options: [
      "Methodology / Workshop",
      "Review of literature",
      "Data collection & statistical analysis",
      "Conclusion",
      "Thesis discussion",
    ],
  },
  { key: "details", label: "Progress details / findings", type: "textarea", maxLength: 1000 },
  { key: "supervisor", label: "Guide / Supervisor", type: "text", maxLength: 160 },
];

// 3. UG teaching (theory/practical)
// TODO(confirm-with-faculty): Confirm batch format and duration units with faculty
const ugTeachingFields: AcademicLogbookField[] = [
  { key: "teachingType", label: "Class type", type: "select", options: ["Theory", "Practical"] },
  { key: "classBatch", label: "Class / Batch", type: "text", maxLength: 160 },
  { key: "duration", label: "Duration", type: "text", maxLength: 60 },
];

// 4. Seminars / symposia (Presented & Attended)
// TODO(confirm-with-faculty): Confirm faculty / moderator field format
const seminarFields: AcademicLogbookField[] = [
  { key: "faculty", label: "Faculty / Moderator", type: "text", maxLength: 160 },
];

// 5. Journal clubs (Presented & Attended)
// TODO(confirm-with-faculty): Confirm journal citation requirements
const journalClubFields: AcademicLogbookField[] = [
  { key: "journal", label: "Journal name & citation", type: "text", maxLength: 200 },
];

// 6. Autopsy case presentation
// TODO(confirm-with-faculty): Confirm autopsy presentation details
const autopsyCasePresentationFields: AcademicLogbookField[] = [
  { key: "faculty", label: "Faculty / Moderator", type: "text", maxLength: 160 },
];

// 7. Practical examinations
// TODO(confirm-with-faculty): Confirm roles (Observer, Invigilator, etc.)
const practicalExamFields: AcademicLogbookField[] = [
  { key: "role", label: "Role", type: "text", maxLength: 100 },
];

// 8. Court duty attended
// TODO(confirm-with-faculty): Confirm court duty roles and case number format
const courtDutyFields: AcademicLogbookField[] = [
  { key: "caseOrCrimeNumber", label: "Case or crime number", type: "text", maxLength: 160 },
  { key: "role", label: "Role", type: "select", options: ["Observer", "Witness"] },
  { key: "remarks", label: "Remarks / Case summary", type: "textarea", maxLength: 500 },
];

// 9. Other medicolegal works attended
// TODO(confirm-with-faculty): Confirm medicolegal certificate types
const otherMedicolegalFields: AcademicLogbookField[] = [
  {
    key: "workType",
    label: "Work type",
    type: "select",
    options: ["Injury certificate", "Age estimation", "Sexual offence examination", "Other"],
  },
  { key: "details", label: "Details / Findings", type: "textarea", maxLength: 1000 },
];

// 10. Clinical forensic medicine (living persons)
// TODO(confirm-with-faculty): Confirm living person examination categories
const clinicalForensicLivingFields: AcademicLogbookField[] = [
  { key: "examinationType", label: "Examination type", type: "text", maxLength: 160 },
  { key: "details", label: "Details / Findings", type: "textarea", maxLength: 1000 },
];

// 11. Laboratory work / experiments
// TODO(confirm-with-faculty): Confirm laboratory experiment categories
const laboratoryWorkFields: AcademicLogbookField[] = [
  { key: "supervisor", label: "Supervisor / In-charge", type: "text", maxLength: 160 },
];

// 12. Interdepartmental Academic Participation
// TODO(confirm-with-faculty): Confirm interdepartmental activity types
const interdepartmentalFields: AcademicLogbookField[] = [
  { key: "department", label: "Department", type: "text", maxLength: 160 },
];

// 13. Contribution to the Department museum
// TODO(confirm-with-faculty): Confirm museum contribution categories
const museumContributionFields: AcademicLogbookField[] = [
  { key: "natureOfContribution", label: "Nature of contribution", type: "text", maxLength: 200 },
];

// 14. Departmental meetings
// TODO(confirm-with-faculty): Confirm departmental meeting fields (topic only by default)
const departmentalMeetingFields: AcademicLogbookField[] = [];

// 15. Miscellaneous
// TODO(confirm-with-faculty): Confirm miscellaneous activity fields
const miscellaneousFields: AcademicLogbookField[] = [
  { key: "details", label: "Details", type: "textarea", maxLength: 1000 },
];

export const forensicLogbook: AcademicLogbookProfile = {
  id: "forensic",
  title: "Forensic Medicine logbook",
  navigationCategories: [
    {
      id: "autopsies-medicolegal",
      title: "Autopsies & Medicolegal Work",
      icon: "practicals",
      sectionValues: [
        "Autopsy case presentation",
        "Court duty / appearance",
        "Other medicolegal works",
        "Clinical forensic medicine (living persons)",
      ],
      relatedPages: [
        { title: "Clinical Work Logs", href: "/clinical-works" },
      ],
    },
    {
      id: "teaching-academics",
      title: "Teaching & Academic Activities",
      icon: "teaching",
      sectionValues: [
        "UG teaching",
        "Seminars / symposia",
        "Journal clubs",
        "Departmental meetings",
        "Interdepartmental academic participation",
      ],
    },
    {
      id: "research-dissertation",
      title: "Research & Postings",
      icon: "research",
      sectionValues: [
        "Dissertation / Research work",
        "Laboratory work / experiments",
        "Practical examinations",
        "Contribution to department museum",
      ],
      relatedPages: [
        { title: "Postings & Rotations", href: "/postings" },
        { title: "Thesis", href: "/thesis" },
        { title: "Conferences & CME", href: "/conferences" },
      ],
    },
    {
      id: "experience-general",
      title: "Experience & General",
      icon: "daily",
      sectionValues: [
        "Experience before PG",
        "Miscellaneous",
      ],
    },
  ],
  sections: [
    section("Experience before PG", "Institution / Organization", allYears, {
      name: "Experience before joining PG course",
      fields: experienceBeforePgFields,
    }),
    section("Dissertation / Research work", "Topic / Milestone title", allYears, {
      name: "Dissertation / Research work",
      fields: dissertationWorkFields,
    }),
    section("UG teaching", "Topic taught", allYears, {
      name: "UG teaching (theory / practical)",
      fields: ugTeachingFields,
    }),
    section("Seminars / symposia", "Seminar / symposium title", allYears, {
      name: "Seminars presented / attended",
      participation,
      fields: seminarFields,
    }),
    section("Journal clubs", "Article title", allYears, {
      name: "Journal clubs presented / attended",
      participation,
      fields: journalClubFields,
    }),
    section("Autopsy case presentation", "Case title / PM reference", allYears, {
      name: "Autopsy case presentation",
      fields: autopsyCasePresentationFields,
    }),
    section("Practical examinations", "Examination title", allYears, {
      name: "Practical examinations",
      fields: practicalExamFields,
    }),
    section("Court duty / appearance", "Court name / location", allYears, {
      name: "Court duty attended",
      fields: courtDutyFields,
    }),
    section("Other medicolegal works", "Work title / Case reference", allYears, {
      name: "Other medicolegal works attended",
      fields: otherMedicolegalFields,
    }),
    section("Clinical forensic medicine (living persons)", "Examination title / Case reference", allYears, {
      name: "Clinical forensic medicine (living persons)",
      fields: clinicalForensicLivingFields,
    }),
    section("Laboratory work / experiments", "Experiment / test name", allYears, {
      name: "Laboratory work / experiments",
      fields: laboratoryWorkFields,
    }),
    section("Interdepartmental academic participation", "Activity / Topic", allYears, {
      name: "Interdepartmental Academic Participation",
      fields: interdepartmentalFields,
    }),
    section("Contribution to department museum", "Museum specimen / item", allYears, {
      name: "Contribution to the Department museum",
      fields: museumContributionFields,
    }),
    section("Departmental meetings", "Meeting topic / Agenda", allYears, {
      name: "Departmental meetings",
      fields: departmentalMeetingFields,
    }),
    section("Miscellaneous", "Activity title", allYears, {
      name: "Miscellaneous",
      fields: miscellaneousFields,
    }),
  ],
};
