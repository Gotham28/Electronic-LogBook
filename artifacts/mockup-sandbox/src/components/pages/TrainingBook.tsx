import { useState, useEffect, type FormEvent } from "react";
import { useLocation } from "wouter";
import {
  BookOpen,
  ChevronRight,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Paperclip,
  Plus,
  Printer,
  Trash2,
} from "lucide-react";
import {
  bookById,
  bookDays,
  bookInput,
  bookRegisters,
  portfolioCategories,
  reportCriteria,
  reportGrades,
  trainingAttachmentContentTypes,
  TRAINING_ATTACHMENT_MAX_COUNT,
  TRAINING_ATTACHMENT_MAX_IMAGE_BYTES,
  TRAINING_ATTACHMENT_MAX_PDF_BYTES,
  type BookEntry,
  type BookSummary,
  type Register,
  type PostingReport,
  type TrainingAttachment,
} from "@workspace/api-zod";
import { ApiError, apiDelete, apiGet, apiGetBlob, apiPatch, apiPost, apiPostFile } from "@/lib/apiClient";
import { getCurrentUser } from "@/lib/session";
import { VoiceLogRecorder } from "@/components/VoiceLogRecorder";
import { TrainingPrint } from "./TrainingPrint";
import "./training-book.css";

const base = "/api/training-book";
const root = "/training-book";
const fieldClass = "w-full min-h-11 rounded-xl border border-card-edge bg-card px-3 py-2 text-base text-ink";
const primary =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-forest px-4 py-2 font-semibold text-white";
const subtle =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-card-edge bg-card px-4 py-2 font-semibold text-forest";
const card = "fp-card min-w-0 rounded-2xl border border-card-edge bg-card p-4 sm:p-6";
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
type Reference = { patientName?: string; ipNumber?: string };
const message = (err: unknown) =>
  err instanceof ApiError ? err.message : "Unable to complete the request. Please retry.";

async function shrink(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) throw Error();
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    for (const size of [960, 720, 480, 320]) {
      const ratio = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.round(bitmap.width * ratio);
      canvas.height = Math.round(bitmap.height * ratio);
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const jpeg = canvas.toDataURL("image/jpeg", 0.78);
      if (jpeg.length <= 90000) return jpeg;
    }
    throw Error();
  } finally {
    bitmap.close();
  }
}

type StagedFile = { key: string; file: File; caption: string };
const allowedAttachmentTypes = new Set<string>(trainingAttachmentContentTypes);
const formatBytes = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
function attachmentValidationError(file: File): string | null {
  if (!allowedAttachmentTypes.has(file.type)) {
    return `${file.name}: choose a PDF, JPEG, PNG or WebP file.`;
  }
  const limit = file.type === "application/pdf" ? TRAINING_ATTACHMENT_MAX_PDF_BYTES : TRAINING_ATTACHMENT_MAX_IMAGE_BYTES;
  if (file.size === 0) return `${file.name}: file is empty.`;
  if (file.size > limit) {
    return `${file.name}: maximum size is ${file.type === "application/pdf" ? "10 MB" : "5 MB"}.`;
  }
  return null;
}
async function openAttachmentBlob(apiPath: string) {
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  try {
    const blob = await apiGetBlob(apiPath);
    const url = URL.createObjectURL(blob);
    if (tab) tab.location.href = url;
    else window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    tab?.close();
    throw err;
  }
}
function uploadTrainingAttachment(entryId: number, file: File, caption: string) {
  const trimmed = caption.trim();
  return apiPostFile<TrainingAttachment>(
    `${base}/entries/${entryId}/attachments`,
    file,
    trimmed ? { "X-File-Caption": encodeURIComponent(trimmed) } : undefined,
  );
}

function AttachmentPanel({
  entryId,
  canEdit,
  onCountChange,
}: {
  entryId: number;
  canEdit: boolean;
  onCountChange: (count: number) => void;
}) {
  const [items, setItems] = useState<TrainingAttachment[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = `${base}/entries/${entryId}/attachments`;

  useEffect(() => {
    let live = true;
    apiGet<TrainingAttachment[]>(path)
      .then((list) => {
        if (live) {
          setItems(list);
          setLoaded(true);
          onCountChange(list.length);
        }
      })
      .catch((e) => {
        if (live) {
          setError(message(e));
          setLoaded(true);
        }
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  useEffect(() => {
    return () => {
      Object.values(previews).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [previews]);

  const toggleImage = async (item: TrainingAttachment) => {
    if (previews[item.id]) {
      URL.revokeObjectURL(previews[item.id]);
      setPreviews((old) => {
        const next = { ...old };
        delete next[item.id];
        return next;
      });
      return;
    }
    setBusy(true);
    setError("");
    try {
      const blob = await apiGetBlob(`${path}/${item.id}`);
      const url = URL.createObjectURL(blob);
      setPreviews((old) => ({ ...old, [item.id]: url }));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const openPdf = async (item: TrainingAttachment) => {
    setBusy(true);
    setError("");
    try {
      await openAttachmentBlob(`${path}/${item.id}`);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (item: TrainingAttachment) => {
    setBusy(true);
    setError("");
    try {
      await apiDelete(`${path}/${item.id}`);
      if (previews[item.id]) {
        URL.revokeObjectURL(previews[item.id]);
        setPreviews((old) => {
          const next = { ...old };
          delete next[item.id];
          return next;
        });
      }
      setItems((old) => {
        const next = old.filter((entry) => entry.id !== item.id);
        onCountChange(next.length);
        return next;
      });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const addFile = async (file: File) => {
    const invalid = attachmentValidationError(file);
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const created = await uploadTrainingAttachment(entryId, file, caption);
      setCaption("");
      setItems((old) => {
        const next = [...old, created];
        onCountChange(next.length);
        return next;
      });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 space-y-3 rounded-xl border border-card-edge bg-mist/60 p-3 print:hidden">
      {!loaded && <p className="text-sm text-helper">Loading attachments…</p>}
      {loaded && items.length === 0 && !error && <p className="text-sm text-helper">No files attached yet.</p>}
      {items.map((item) => {
        const isPdf = item.contentType === "application/pdf";
        return (
          <div key={item.id} className="space-y-2 rounded-lg border border-card-edge bg-card p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                {isPdf ? (
                  <FileText size={16} className="shrink-0 text-forest" aria-hidden="true" />
                ) : (
                  <ImageIcon size={16} className="shrink-0 text-forest" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{item.fileName}</p>
                  <p className="text-xs text-helper">
                    {formatBytes(item.byteSize)}
                    {item.caption ? ` · ${item.caption}` : ""}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {isPdf ? (
                  <button type="button" className={subtle} disabled={busy} onClick={() => openPdf(item)}>
                    <ExternalLink size={14} aria-hidden="true" />
                    Open PDF
                  </button>
                ) : (
                  <button type="button" className={subtle} disabled={busy} onClick={() => toggleImage(item)}>
                    {previews[item.id] ? "Hide" : "View"}
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    className={subtle}
                    disabled={busy}
                    aria-label={`Remove ${item.fileName}`}
                    onClick={() => remove(item)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    Remove
                  </button>
                )}
              </div>
            </div>
            {previews[item.id] && (
              <img src={previews[item.id]} className="max-h-72 rounded-lg" alt={item.caption ?? item.fileName} />
            )}
          </div>
        );
      })}
      {canEdit && loaded && items.length < TRAINING_ATTACHMENT_MAX_COUNT && (
        <div className="space-y-2 border-t border-card-edge pt-2">
          <p className="text-xs text-helper">
            Add images or PDFs ({items.length}/{TRAINING_ATTACHMENT_MAX_COUNT}). Keep patient names, IP numbers and
            identifiable faces out of captions, images and PDFs.
          </p>
          <input
            type="text"
            className={fieldClass}
            maxLength={240}
            disabled={busy}
            placeholder="Caption (optional, e.g., Poster PDF or Certificate)"
            aria-label="Attachment caption"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
          />
          <input
            type="file"
            className={fieldClass}
            disabled={busy}
            accept="application/pdf,image/jpeg,image/png,image/webp"
            aria-label="Attach image or PDF"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void addFile(file);
            }}
          />
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function Editor({
  section,
  summary,
  rows,
  editing,
  reference,
  initialCategory,
  done,
  cancel,
}: {
  section: Register;
  summary: BookSummary;
  rows: BookEntry[];
  editing?: BookEntry;
  reference?: Reference;
  initialCategory?: string;
  done: () => void;
  cancel: () => void;
}) {
  const [date, setDate] = useState(editing?.date ?? today());
  const [values, setValues] = useState<Record<string, string>>(() => {
    if (editing?.values) return editing.values;
    if (section.id === "portfolio" && initialCategory) return { category: initialCategory };
    return {};
  });
  const [patient, setPatient] = useState(reference?.patientName ?? "");
  const [ip, setIp] = useState(reference?.ipNumber ?? "");
  const [posting, setPosting] = useState(editing?.postingId ?? 0);
  const [photo, setPhoto] = useState<string>();
  const [staged, setStaged] = useState<StagedFile[]>([]);
  const [existingAttachmentCount, setExistingAttachmentCount] = useState(editing?.attachmentCount ?? 0);
  const [savedId, setSavedId] = useState<number | undefined>(editing?.id);
  const [savedRevision, setSavedRevision] = useState<number | undefined>(editing?.revision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reviewers = summary.staff.filter(
    (s) =>
      s.role === "hod" ||
      (section.signer !== "HOD" && (section.signer !== "Guide" || s.id === summary.profile?.mentorId)),
  );
  const people = section.staff ? summary.residents : reviewers;
  const [person, setPerson] = useState(
    editing ? (section.staff ? editing.studentId : editing.reviewerId) : people.length === 1 ? people[0].id : 0,
  );
  const maxNewFiles = Math.max(0, TRAINING_ATTACHMENT_MAX_COUNT - existingAttachmentCount);
  const patientFields = ["cases", "procedures"].includes(section.id);
  const set = (k: string, v: string) => setValues((old) => ({ ...old, [k]: v }));
  const entryAlreadyCreated = !editing && savedId !== undefined;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      let targetId = savedId;
      if (!entryAlreadyCreated) {
        const parsed = bookInput.safeParse({
          section: section.id,
          date,
          values,
          photo,
          ...(section.staff ? { studentId: person } : { reviewerId: person }),
          ...(patientFields ? { ipNumber: ip } : {}),
          ...(section.id === "cases" ? { patientName: patient } : {}),
          ...(section.id === "reflection" ? { postingId: posting } : {}),
        });
        if (!parsed.success) {
          setError(parsed.error.issues[0].message);
          setBusy(false);
          return;
        }
        if (editing) {
          await apiPatch(base + "/entries/" + editing.id, parsed.data, {
            headers: { "If-Match": String(savedRevision ?? editing.revision) },
          });
          targetId = editing.id;
          setSavedRevision((r) => (r ?? editing.revision) + 1);
        } else {
          const created = await apiPost<{ id: number }>(base + "/entries", parsed.data);
          targetId = created.id;
          setSavedId(created.id);
        }
      }
      if (section.attachments && targetId && staged.length > 0) {
        const remaining: StagedFile[] = [];
        let firstError = "";
        for (const item of staged) {
          try {
            await uploadTrainingAttachment(targetId, item.file, item.caption);
          } catch (uploadErr) {
            remaining.push(item);
            if (!firstError) firstError = `${item.file.name}: ${message(uploadErr)}`;
          }
        }
        setStaged(remaining);
        if (remaining.length > 0) {
          setError(
            `Record saved, but ${remaining.length} file(s) failed to upload (${firstError}). Click retry or remove them.`,
          );
          setBusy(false);
          return;
        }
      }
      done();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }
  const voiceTarget =
    section.fields.find(
      (f) => ["topic", "procedure", "diagnosis", "degree", "unit", "work"].includes(f.key) && !f.options,
    ) ?? section.fields.find((f) => f.type === "text");
  return (
    <form className={card + " space-y-5 print:hidden"} onSubmit={save} autoComplete="off">
      <h2 className="text-xl font-bold">{editing ? "Edit record" : "New record"}</h2>
      {!section.staff && (
        <>
          <p className="text-sm text-helper">
            Dictate the date and topic only. Keep names, IP numbers and other identifiers out of recordings and
            descriptions.
          </p>
          <VoiceLogRecorder
            studentId={getCurrentUser()?.studentProfileId}
            logType={section.posting ? "posting" : "academic"}
            disabled={busy}
            freshForm
            onExtracted={(draft) => {
              const fields = draft.fields as Record<string, unknown>;
              const when = fields.date ?? fields.startDate;
              if (typeof when === "string" && date === today()) setDate(when);
              if (section.posting && typeof fields.endDate === "string" && !values.end) set("end", fields.endDate);
              const value = fields.topic ?? fields.ward;
              if (voiceTarget && typeof value === "string" && !values[voiceTarget.key])
                set(voiceTarget.key, value);
              if (
                section.id === "units" &&
                typeof fields.ward === "string" &&
                section.fields[1].options?.includes(fields.ward)
              )
                set("unit", fields.ward);
            }}
          />
        </>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <label>
          {section.dateLabel ?? "Date"}
          <input
            className={fieldClass}
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label>
          {section.staff ? "Resident" : section.signer + " for verification"}
          <select
            className={fieldClass}
            required
            value={person || ""}
            onChange={(e) => setPerson(+e.target.value)}
          >
            <option value="">Select</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.role === "hod" ? " · HOD" : ""}
              </option>
            ))}
          </select>
        </label>
        {!people.length && (
          <p role="alert">No eligible {section.staff ? "residents" : "reviewers"} assigned. Contact the HOD.</p>
        )}
        {section.id === "reflection" && (
          <label className="sm:col-span-2">
            Posting
            <select
              className={fieldClass}
              required
              value={posting || ""}
              onChange={(e) => setPosting(+e.target.value)}
            >
              <option value="">Select a recorded posting</option>
              {rows
                .filter((row) => bookById(row.section)?.posting)
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.values.unit} · {row.date} – {row.values.end}
                  </option>
                ))}
            </select>
          </label>
        )}
        {section.id === "cases" && (
          <label>
            Patient name · private
            <input
              className={fieldClass}
              autoComplete="off"
              required
              maxLength={160}
              value={patient}
              onChange={(e) => setPatient(e.target.value)}
            />
          </label>
        )}
        {patientFields && (
          <label>
            IP number · private
            <input
              className={fieldClass}
              autoComplete="off"
              required
              maxLength={100}
              value={ip}
              onChange={(e) => setIp(e.target.value)}
            />
          </label>
        )}
        {section.fields.map((f) => {
          const attrs = {
            className: fieldClass,
            required: !f.optional,
            value: values[f.key] ?? "",
            onChange: (e: { target: { value: string } }) => set(f.key, e.target.value),
          };
          return (
            <label key={f.key} className={f.type === "textarea" ? "sm:col-span-2" : ""}>
              {f.label}
              {f.optional ? " (optional)" : ""}
              {f.options ? (
                <select {...attrs}>
                  <option value="">Select</option>
                  {f.options.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : f.type === "textarea" ? (
                <textarea {...attrs} rows={4} maxLength={6000} />
              ) : (
                <input
                  {...attrs}
                  type={f.type}
                  min={f.min}
                  max={f.max}
                  step={f.type === "number" ? "any" : undefined}
                  maxLength={320}
                />
              )}
            </label>
          );
        })}
      </div>
      {section.id === "appraisal" && <p>Score each area from 1 to 9. Scores under 4 require remediation.</p>}
      {section.photo && !section.attachments && (
        <label className="block">
          Attach photograph or artwork (optional, JPEG, PNG or WebP up to 8 MB)
          <input
            className={fieldClass}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={busy}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setBusy(true);
              setError("");
              setPhoto(undefined);
              try {
                setPhoto(await shrink(file));
              } catch {
                setError("Choose a smaller valid image.");
              } finally {
                setBusy(false);
              }
            }}
          />
          {photo && <img className="max-h-40" src={photo} alt="New attachment" />}
        </label>
      )}
      {section.attachments && (
        <div className="space-y-3 rounded-xl border border-card-edge bg-mist/50 p-4">
          <div className="space-y-1">
            <p className="font-semibold">Images &amp; PDFs (optional, up to {TRAINING_ATTACHMENT_MAX_COUNT} files total)</p>
            <p className="text-xs text-helper">
              {existingAttachmentCount > 0
                ? `${existingAttachmentCount} attached · ${staged.length} queued · ${Math.max(0, maxNewFiles - staged.length)} remaining. `
                : ""}
              JPEG, PNG or WebP up to 5 MB each; PDF up to 10 MB each. Keep patient names, IP numbers and identifiable
              faces out of descriptions, captions, images and PDFs.
            </p>
          </div>
          <input
            className={fieldClass}
            type="file"
            multiple
            accept="application/pdf,image/jpeg,image/png,image/webp"
            disabled={busy || staged.length >= maxNewFiles}
            aria-label="Attach images or PDFs"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (!files.length) return;
              const errors: string[] = [];
              const accepted: StagedFile[] = [];
              for (const file of files) {
                if (existingAttachmentCount + staged.length + accepted.length >= TRAINING_ATTACHMENT_MAX_COUNT) {
                  errors.push(`Maximum ${TRAINING_ATTACHMENT_MAX_COUNT} files per entry.`);
                  break;
                }
                const err = attachmentValidationError(file);
                if (err) errors.push(err);
                else accepted.push({ key: `${Date.now()}-${Math.random()}`, file, caption: "" });
              }
              if (accepted.length) setStaged((old) => [...old, ...accepted]);
              setError(errors.join(" "));
            }}
          />
          {staged.length > 0 && (
            <ul className="space-y-2">
              {staged.map((item) => (
                <li key={item.key} className="space-y-2 rounded-lg border border-card-edge bg-card p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold">
                      {item.file.name} · {formatBytes(item.file.size)}
                    </span>
                    <button
                      type="button"
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-card-edge px-2 text-sm text-forest"
                      disabled={busy}
                      onClick={() => setStaged((old) => old.filter((s) => s.key !== item.key))}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      Remove
                    </button>
                  </div>
                  <input
                    type="text"
                    className={fieldClass}
                    maxLength={240}
                    disabled={busy}
                    placeholder="Caption (optional)"
                    aria-label={`Caption for ${item.file.name}`}
                    value={item.caption}
                    onChange={(e) =>
                      setStaged((old) =>
                        old.map((s) => (s.key === item.key ? { ...s, caption: e.target.value } : s)),
                      )
                    }
                  />
                </li>
              ))}
            </ul>
          )}
          {editing && (
            <div className="space-y-1 border-t border-card-edge pt-2">
              <p className="text-sm font-semibold">Existing attachments</p>
              <AttachmentPanel entryId={editing.id} canEdit onCountChange={setExistingAttachmentCount} />
            </div>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={primary} disabled={busy || !person}>
          {busy
            ? "Please wait…"
            : entryAlreadyCreated
              ? "Retry file uploads"
              : section.staff
                ? "Save assessment"
                : "Submit for verification"}
        </button>
        <button type="button" className={subtle} onClick={entryAlreadyCreated ? done : cancel}>
          {entryAlreadyCreated ? "Finish without failed files" : "Cancel"}
        </button>
      </div>
    </form>
  );
}

function Confidential({ entry }: { entry: BookEntry }) {
  const [open, setOpen] = useState(false);
  const [exists, setExists] = useState(false);
  const [ratings, setRatings] = useState<string[]>([]);
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = base + "/entries/" + entry.id + "/report";
  const mine = getCurrentUser()?.id === entry.reviewerId;
  const toggle = async () => {
    if (open) {
      setOpen(false);
      setRatings([]);
      setRemarks("");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const data = await apiGet<PostingReport>(path);
      setRatings(data.ratings);
      setRemarks(data.remarks);
      setExists(true);
      setOpen(true);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        if (mine) {
          setExists(false);
          setOpen(true);
        } else setError("No report submitted yet.");
      } else setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 print:hidden">
      <button className={subtle} disabled={busy} onClick={toggle}>
        {open ? "Close confidential report" : "Confidential report"}
      </button>
      {open && (
        <form
          className="mt-3 space-y-3 rounded-xl bg-mist p-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              await apiPost(path, { ratings, remarks });
              setExists(true);
            } catch (e) {
              setError(message(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <p>
            Only the submitting faculty member and department HOD can read this report. Ratings are final after
            submission.
          </p>
          {reportCriteria.map((criterion, i) => (
            <label className="block" key={criterion}>
              {criterion}
              <select
                className={fieldClass}
                required
                disabled={exists}
                value={ratings[i] ?? ""}
                onChange={(e) => {
                  const next = [...ratings];
                  next[i] = e.target.value;
                  setRatings(next);
                }}
              >
                <option value="">Select</option>
                {reportGrades.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </label>
          ))}
          <label className="block">
            Overall remarks
            <textarea
              required
              className={fieldClass}
              maxLength={3000}
              readOnly={exists}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
            />
          </label>
          {exists ? (
            <p>Report submitted</p>
          ) : (
            <button className={primary} disabled={busy}>
              Submit confidential report
            </button>
          )}
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function Entry({
  row,
  student,
  refresh,
  edit,
  posting,
}: {
  row: BookEntry;
  student: boolean;
  refresh: () => void;
  edit: (ref?: Reference) => void;
  posting?: BookEntry;
}) {
  const section = bookById(row.section)!;
  const [ref, setRef] = useState<Reference>();
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState("");
  const [filesOpen, setFilesOpen] = useState(false);
  const [attachmentCount, setAttachmentCount] = useState<number | undefined>(row.attachmentCount);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = base + "/entries/" + row.id;
  const privateFields = ["cases", "procedures"].includes(row.section);
  const canEditAttachments = Boolean(section.attachments && student && row.status !== "verified");
  const showAttachmentsButton = Boolean(
    section.attachments && (attachmentCount === undefined || attachmentCount > 0 || canEditAttachments),
  );
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const review = (verify: boolean) =>
    run(async () => {
      await apiPost(path + "/review", { verify, note, revision: row.revision });
      refresh();
    });
  return (
    <article className={card + " space-y-3 break-words"}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-bold">{student ? section.title : row.resident + " · " + section.title}</h3>
            {section.id === "portfolio" && row.values.category && (
              <span className="rounded-full border border-card-edge bg-mist px-2.5 py-0.5 text-xs font-semibold text-forest">
                {row.values.category}
              </span>
            )}
          </div>
          <p className="text-sm text-helper">
            {row.date}
            {section.posting ? " · " + bookDays(row.date, row.values.end) + " days" : ""}
          </p>
        </div>
        <span className="rounded-full bg-mist px-3 py-1 text-sm font-semibold capitalize text-forest">
          {row.status}
        </span>
      </header>
      {posting && (
        <p>
          Posting · {posting.values.unit} ({posting.date} – {posting.values.end})
        </p>
      )}
      <dl className="grid gap-2 sm:grid-cols-2">
        {section.fields.map(
          (f) =>
            row.values[f.key] && (
              <div className={f.type === "textarea" ? "sm:col-span-2" : ""} key={f.key}>
                <dt className="text-xs text-helper">{f.label}</dt>
                <dd className="whitespace-pre-wrap">{row.values[f.key]}</dd>
              </div>
            ),
        )}
      </dl>
      <p className="text-sm text-helper">
        {section.signer} · {row.reviewer}
        {row.signedAt && " · " + row.signedBy + " · " + new Date(row.signedAt).toLocaleDateString("en-IN")}
      </p>
      {row.note && <p>Correction · {row.note}</p>}
      <div className="flex flex-wrap gap-2">
        {privateFields && (
          <button
            className={subtle}
            disabled={busy}
            onClick={() => run(async () => setRef(ref ? undefined : await apiGet(path + "/identifiers")))}
          >
            {ref ? "Hide" : "View"} patient details
          </button>
        )}
        {row.hasPhoto && (
          <button
            className={subtle}
            disabled={busy}
            onClick={() => run(async () => setPhoto(photo ? "" : (await apiGet(path + "/image")).jpeg))}
          >
            {photo ? "Hide" : "View"} image
          </button>
        )}
        {showAttachmentsButton && (
          <button
            className={subtle}
            disabled={busy}
            onClick={() => setFilesOpen((open) => !open)}
          >
            <Paperclip size={15} aria-hidden="true" />
            {filesOpen
              ? "Hide attachments"
              : attachmentCount === undefined
                ? "Attachments"
                : attachmentCount > 0
                  ? `Attachments (${attachmentCount})`
                  : "Attach files"}
          </button>
        )}
        {student && !section.staff && row.status !== "verified" && (
          <button
            className={subtle}
            disabled={busy}
            onClick={() =>
              run(async () => edit(privateFields ? (ref ?? (await apiGet(path + "/identifiers"))) : undefined))
            }
          >
            Edit record
          </button>
        )}
      </div>
      {ref && (
        <p className="print:hidden">
          {ref.patientName} · IP {ref.ipNumber}
        </p>
      )}
      {photo && <img src={photo} className="max-h-64" alt="Attached evidence" />}
      {filesOpen && (
        <AttachmentPanel
          entryId={row.id}
          canEdit={canEditAttachments}
          onCountChange={setAttachmentCount}
        />
      )}
      {!student && row.status === "pending" && (
        <div className="space-y-2">
          <input
            aria-label="Correction"
            className={fieldClass}
            placeholder="Correction if returning this record"
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <button className={primary} disabled={busy} onClick={() => review(true)}>
              Verify
            </button>
            <button className={subtle} disabled={busy || !note.trim()} onClick={() => review(false)}>
              Return for correction
            </button>
          </div>
        </div>
      )}
      {!student && section.posting && row.status === "verified" && row.values.end <= today() && (
        <Confidential entry={row} />
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

function pageOfEntries(filter: string, search: string) {
  return search
    ? apiPost<BookEntry[]>(base + "/search?" + filter, { search })
    : apiGet<BookEntry[]>(base + "/entries?" + filter);
}
async function fetchEntries(section = "", includeAttachments = false) {
  const rows: BookEntry[] = [];
  let end = "";
  const extra = includeAttachments ? "&includeAttachments=1" : "";
  for (;;) {
    const page = await apiGet<BookEntry[]>(base + "/entries?section=" + section + extra + end);
    rows.push(...page);
    if (page.length < 100) return rows;
    end = "&before=" + page[page.length - 1].id;
  }
}

export default function TrainingBook({
  role,
  path,
  print,
}: {
  role: "Student" | "Faculty" | "HOD";
  path: string;
  print: boolean;
}) {
  const [, go] = useLocation();
  const student = role === "Student";
  const [summary, setSummary] = useState<BookSummary>();
  const [rows, setRows] = useState<BookEntry[]>([]);
  const [overviewError, setOverviewError] = useState("");
  const [entriesError, setEntriesError] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [portfolioHeading, setPortfolioHeading] = useState("");
  const [counts, setCounts] = useState<Array<{ section: string; status: string; total: number }>>([]);
  const [postings, setPostings] = useState<BookEntry[]>([]);
  const [more, setMore] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [version, setVersion] = useState(0);
  const [entriesVersion, setEntriesVersion] = useState(0);
  const [editor, setEditor] = useState<{ row?: BookEntry; reference?: Reference } | null>(
    path.endsWith("/new") ? {} : null,
  );
  const key = path.split("/")[2];
  const section = bookById(editor?.row?.section ?? key);
  const filter = new URLSearchParams({ section: bookById(key)?.id ?? "", status }).toString();
  const refresh = () => {
    setSummary(undefined);
    setOverviewError("");
    setEntriesError("");
    setVersion((v) => v + 1);
  };
  const retryEntries = () => {
    setEntriesError("");
    setEntriesVersion((v) => v + 1);
  };
  useEffect(() => {
    let current = true;
    setOverviewError("");
    Promise.all([
      apiGet<BookSummary>(base + "/overview"),
      print ? [] : apiGet<Array<{ section: string; status: string; total: number }>>(base + "/entries?counts=1"),
      student && !print ? Promise.all([fetchEntries("units"), fetchEntries("external")]) : [],
    ])
      .then(([profile, stats, linked]) => {
        if (current) {
          setSummary(profile);
          setCounts(stats);
          setPostings(linked.flat());
        }
      })
      .catch((e) => {
        if (current) setOverviewError(message(e));
      });
    return () => {
      current = false;
    };
  }, [version, print, student]);
  useEffect(() => {
    let current = true;
    setFetching(true);
    setEntriesError("");
    (print ? fetchEntries("", true) : pageOfEntries(filter, query))
      .then((entries) => {
        if (current) {
          setRows(entries);
          setMore(entries.length === 100);
        }
      })
      .catch((e) => {
        if (current) {
          setRows([]);
          setMore(false);
          setEntriesError(message(e));
        }
      })
      .finally(() => {
        if (current) setFetching(false);
      });
    return () => {
      current = false;
    };
  }, [version, entriesVersion, filter, query, print]);
  if (overviewError)
    return (
      <div role="alert" className={card}>
        {overviewError}{" "}
        <button className={subtle} onClick={refresh}>
          Retry
        </button>
      </div>
    );
  if (print && entriesError)
    return (
      <div role="alert" className={card}>
        {entriesError}{" "}
        <button className={subtle} onClick={refresh}>
          Retry
        </button>
      </div>
    );
  if (!summary)
    return (
      <p role="status" className="p-6">
        Loading training records…
      </p>
    );
  if (print && summary.profile) {
    return fetching ? (
      <p role="status" className="p-6">
        Loading training records…
      </p>
    ) : (
      <TrainingPrint rows={rows} profile={summary.profile} />
    );
  }
  const canAdd =
    section && (student ? !section.staff : section.staff && (role === "HOD" || section.signer !== "HOD"));
  const count = (register?: string, state?: string) =>
    counts.reduce(
      (sum, item) =>
        sum + ((!register || register === item.section) && (!state || state === item.status) ? item.total : 0),
      0,
    );
  const loadMore = async () => {
    setFetching(true);
    setEntriesError("");
    try {
      const page = await pageOfEntries(filter + "&before=" + rows[rows.length - 1].id, query);
      setRows((old) => old.concat(page));
      setMore(page.length === 100);
    } catch (e) {
      setEntriesError(message(e));
    } finally {
      setFetching(false);
    }
  };
  const close = () => {
    setEditor(null);
    if (path.endsWith("/new")) go(root + "/" + key);
  };
  return (
    <main className="fp-shared-page training-book mx-auto max-w-5xl space-y-5 px-4 py-5 pb-28 text-ink print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {section && (
            <button
              className="min-h-11 text-forest"
              onClick={() => {
                setEditor(null);
                go(root);
              }}
            >
              ← All registers
            </button>
          )}
          <p className="text-xs font-bold uppercase tracking-widest text-forest">MD Paediatrics</p>
          <h1 className="text-2xl font-bold">
            {section?.title ?? (student ? "Training logbook" : "Resident reviews")}
          </h1>
        </div>
        {canAdd && !editor && !(section.id === "course" && count("course")) && (
          <button className={primary} onClick={() => setEditor({})}>
            <Plus size={18} />
            Add record
          </button>
        )}
        {student && !section && (
          <button className={primary} onClick={() => go("/print")}>
            <Printer size={18} />
            Print logbook
          </button>
        )}
      </div>
      {section && canAdd && editor ? (
        <Editor
          section={section}
          summary={summary}
          rows={postings}
          editing={editor.row}
          reference={editor.reference}
          initialCategory={section.id === "portfolio" ? portfolioHeading || undefined : undefined}
          cancel={close}
          done={() => {
            close();
            refresh();
          }}
        />
      ) : (
        <>
          {section?.id === "portfolio" && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Portfolio headings">
                {["", ...portfolioCategories].map((heading) => {
                  const active = portfolioHeading === heading;
                  const headingCount = heading
                    ? rows.filter((r) => r.values.category === heading).length
                    : rows.length;
                  return (
                    <button
                      key={heading || "all"}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={active ? primary : subtle}
                      onClick={() => setPortfolioHeading(heading)}
                    >
                      {heading || "All headings"}
                      {headingCount > 0 ? ` (${headingCount})` : ""}
                    </button>
                  );
                })}
              </div>
              {more && (
                <p className="text-xs text-helper">
                  Heading tabs and counts reflect loaded records only. Use Show more below to include older entries.
                </p>
              )}
            </div>
          )}
          {!section && (
            <>
              <div className="rounded-2xl bg-forest p-5 text-white">
                <BookOpen aria-hidden="true" />
                <p className="mt-3 text-xl font-semibold">{summary.profile?.name ?? "Department registers"}</p>
                <p className="mt-1">
                  {count()} records · {count(undefined, "pending")} pending · {count(undefined, "verified")}{" "}
                  verified
                </p>
                {!student && (
                  <p className="mt-2 text-sm">
                    Open a completed, verified posting to access its confidential report.
                  </p>
                )}
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {bookRegisters.map((s, i) => (
                  <button
                    key={s.id}
                    className="flex min-h-16 items-center gap-2 rounded-2xl border border-card-edge bg-card p-3 text-left hover:bg-mist"
                    onClick={() => go(root + "/" + s.id)}
                  >
                    <span className="min-w-7 text-sm font-bold text-forest">
                      {i > 0 && i < 23 ? String(i).padStart(2, "0") : "•"}
                    </span>
                    <span className="flex-1 font-semibold">{s.title}</span>
                    <span className="text-sm text-helper">{count(s.id)}</span>
                    <ChevronRight size={15} />
                  </button>
                ))}
              </div>
              {student && (
                <button className={subtle} onClick={() => go("/training-archive")}>
                  Earlier logbook records
                </button>
              )}
            </>
          )}
          {section?.staff && student && <p>Your faculty or HOD records these assessments.</p>}
          <div className="flex flex-wrap gap-2">
            <form
              className="flex flex-1 gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setQuery(String(new FormData(e.currentTarget).get("q") ?? ""));
              }}
            >
              <input
                name="q"
                maxLength={120}
                disabled={fetching}
                type="search"
                className={fieldClass + " flex-1 min-w-32"}
                placeholder="Topic, date, resident"
                aria-label="Search records"
                defaultValue={query}
              />
              <button disabled={fetching} className={subtle}>
                Search
              </button>
            </form>
            <select
              disabled={fetching}
              className={fieldClass + " sm:w-auto"}
              aria-label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="pending">Pending</option>
              <option value="verified">Verified</option>
              <option value="returned">Returned</option>
            </select>
          </div>
          {entriesError ? (
            <div role="alert" className={card + " flex flex-wrap items-center justify-between gap-2"}>
              <span>{entriesError}</span>
              <button className={subtle} onClick={retryEntries}>
                Retry
              </button>
            </div>
          ) : section?.id === "portfolio" ? (
            (() => {
              const visible = portfolioHeading
                ? rows.filter((r) => r.values.category === portfolioHeading)
                : rows;
              if (!visible.length) return <p className={card}>No matching records.</p>;
              if (portfolioHeading) {
                return visible.map((row) => (
                  <Entry
                    key={row.id}
                    row={row}
                    student={student}
                    refresh={refresh}
                    posting={row.postingId ? postings.find((p) => p.id === row.postingId) : undefined}
                    edit={(reference) => {
                      setEditor({ row, reference });
                      document.querySelector(".training-book")?.scrollIntoView();
                    }}
                  />
                ));
              }
              const groups = [
                ...portfolioCategories.map((heading) => ({
                  heading,
                  items: visible.filter((r) => r.values.category === heading),
                })),
                {
                  heading: "Earlier entries",
                  items: visible.filter(
                    (r) => !portfolioCategories.includes(r.values.category as (typeof portfolioCategories)[number]),
                  ),
                },
              ].filter((group) => group.items.length > 0);
              return groups.map((group) => (
                <section key={group.heading} className="space-y-3">
                  <h2 className="text-lg font-bold text-forest">{group.heading}</h2>
                  {group.items.map((row) => (
                    <Entry
                      key={row.id}
                      row={row}
                      student={student}
                      refresh={refresh}
                      posting={row.postingId ? postings.find((p) => p.id === row.postingId) : undefined}
                      edit={(reference) => {
                        setEditor({ row, reference });
                        document.querySelector(".training-book")?.scrollIntoView();
                      }}
                    />
                  ))}
                </section>
              ));
            })()
          ) : (
            <>
              {!rows.length && <p className={card}>No matching records.</p>}
              {rows.map((row) => (
                <Entry
                  key={row.id}
                  row={row}
                  student={student}
                  refresh={refresh}
                  posting={row.postingId ? postings.find((p) => p.id === row.postingId) : undefined}
                  edit={(reference) => {
                    setEditor({ row, reference });
                    document.querySelector(".training-book")?.scrollIntoView();
                  }}
                />
              ))}
            </>
          )}
          {more && (
            <button className={subtle} disabled={fetching} onClick={loadMore}>
              Show more
            </button>
          )}
        </>
      )}
    </main>
  );
}
