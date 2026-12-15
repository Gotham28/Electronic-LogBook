import * as React from "react";
import { Award, PlusCircle, Edit3 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatLogbookDate } from "@/lib/logbook-config";
import { statusBadgeClasses } from "@/lib/status-styles";
import { apiGet, apiPost, apiPatch, apiPutFile, openCertificateFile } from "@/lib/apiClient";
import { compressImage, MAX_PDF_BYTES } from "@/lib/compressImage";
import { getCurrentUser, isDemoMode } from "@/lib/session";
import { useDepartment } from "@/lib/department-context";
import { isLogCreateEligible, useLogCreateIntent } from "@/lib/log-create-navigation";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { voiceLogAiFillableKeys, type VoiceLogExtractResponse } from "@workspace/api-zod";
import { VoiceLogRecorder } from "@/components/VoiceLogRecorder";
import { FreshFormNavigation, FreshFormSection } from "@/components/forms/FreshFormShell";
import { useIsMobile } from "@/hooks/use-mobile";
import { mergeGenericVoiceFields } from "@/lib/voiceLogMerge";

type Certificate = { id: string; title: string; provider: string | null; issueDate: string; expiryDate: string; certificateUrl: string | null; certificateFileType?: string | null; certificateFileName?: string | null };
const emptyCertificate = { title: "", provider: "", issueDate: "", expiryDate: "", certificateUrl: "" };

const CERTIFICATION_SECTIONS = [
  { id: "certification-form-details", label: "Details" },
  { id: "certification-form-attachment", label: "Attachment" },
] as const;

export function CertificationsPage() {
  const isMobile = useIsMobile();
  const user = getCurrentUser()!;
  const { config, academicLogbook } = useDepartment();
  const base = `/api/students/${user.studentProfileId}`;
  const [certificates, setCertificates] = React.useState<Certificate[]>([]);
  const [certificate, setCertificate] = React.useState(emptyCertificate);
  const [certificateOpen, setCertificateOpen] = React.useState(false);
  useLogCreateIntent(["certification"], () => {
    setEditId(null);
    setCertificate(emptyCertificate);
    setCertificateOpen(true);
  }, {
    targetPath: "/certifications",
    open: certificateOpen,
    ready: Boolean(config),
    eligible: isLogCreateEligible({
      action: "certification",
      targetPath: "/certifications",
      isStudent: user?.role === "student",
      config,
      demoMode: isDemoMode(),
      academicLogbook,
    }),
  });
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [editId, setEditId] = React.useState<string | null>(null);
  
  const load = React.useCallback(async () => {
    setLoading(true); setError("");
    try {
      const training = await apiGet<Certificate[]>(`${base}/certifications`);
      setCertificates(training);
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to load certifications"); }
    finally { setLoading(false); }
  }, [base]);
  React.useEffect(() => { void load(); }, [load]);

  const [mode, setMode] = React.useState<"file" | "link">("file");
  const [file, setFile] = React.useState<{ blob: Blob; name: string; size: number } | null>(null);
  const [fileError, setFileError] = React.useState("");
  React.useEffect(() => { if (!certificateOpen) { setFile(null); setFileError(""); setMode("file"); } }, [certificateOpen]);

  const [preparing, setPreparing] = React.useState(false);
  const storedFileOnEdit = Boolean(editId && certificates.find((item) => item.id === editId)?.certificateFileType);
  React.useEffect(() => { if (storedFileOnEdit) setMode("file"); }, [storedFileOnEdit]);

  async function chooseFile(input: File | undefined) {
    setFileError(""); setFile(null);
    if (!input) return;
    setPreparing(true);
    try {
      if (input.type === "application/pdf") {
        if (input.size > MAX_PDF_BYTES) throw new Error("A PDF must be 2 MB or smaller");
        setFile({ blob: input, name: input.name, size: input.size });
      } else if (["image/jpeg", "image/png", "image/webp"].includes(input.type)) {
        const { blob, size } = await compressImage(input);
        setFile({ blob, name: input.name.replace(/\.[^.]+$/, "") + ".jpg", size });
      } else throw new Error("Choose a JPG, PNG, WebP or PDF file");
    } catch (err) { setFileError(err instanceof Error ? err.message : "Could not read this file"); }
    finally { setPreparing(false); }
  }

  function viewFile(certId: string) {
    openCertificateFile(user.studentProfileId!, certId).catch((err) => toast.error(err instanceof Error ? err.message : "Unable to open certificate"));
  }

  function applyMochiDraft(result: VoiceLogExtractResponse, earlierDraft: Readonly<Record<string, string>>) {
    if (result.logType !== "certification") return;
    setCertificate(mergeGenericVoiceFields(certificate, result.fields, voiceLogAiFillableKeys("certification"), earlierDraft).next);
  }

  async function saveCertificate(event: React.FormEvent) {
    event.preventDefault();
    if (preparing) return;
    const hasStoredFile = Boolean(editId && certificates.find((item) => item.id === editId)?.certificateFileType);
    if (mode === "file" && !file && !hasStoredFile) { setFileError("Choose a file to upload"); return; }
    const { certificateUrl: _url, ...fields } = certificate;
    const payload = mode === "link" ? certificate : fields;
    setBusy(true);
    try {
      let savedId = editId;
      try {
        if (editId) {
          await apiPatch(`${base}/certifications/${editId}`, payload);
        } else {
          const created = await apiPost(`${base}/certifications`, payload);
          savedId = created.id; setEditId(created.id);
        }
      } catch (err) { toast.error(err instanceof Error ? err.message : "Unable to save certificate"); return; }
      if (mode === "file" && file) {
        try { await apiPutFile(`${base}/certifications/${savedId}/file`, file.blob, file.name); }
        catch (err) {
          setFileError(`Certificate saved, but the file was not uploaded${err instanceof Error ? ` (${err.message})` : ""}. Press Save to try again.`);
          await load(); return;
        }
      }
      setCertificateOpen(false); setCertificate(emptyCertificate); toast.success("Certificate saved"); await load();
      setEditId(null);
    } finally { setBusy(false); }
  }
  return <div className="space-y-6 pb-12">
    <div><p className="page-eyebrow">Training</p><h2 className="page-title mt-1">Certifications</h2>
      <p className="mt-2 text-sm text-helper">Record your completed training and certifications.</p></div>
    {error && (
      <MochiFetchError
        title="Unable to load certifications"
        message={error}
        onRetry={load}
        retrying={loading}
        scope="certifications"
        className="min-h-0"
      />
    )}
    {loading ? <p role="status">Loading certifications…</p> : !error && <>
      <Card className="border-card-edge bg-card">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
          <CardTitle className="flex items-center gap-2 text-lg"><Award className="h-5 w-5 text-forest" /> Certifications</CardTitle>
          <Button size="sm" onClick={() => { setCertificate(emptyCertificate); setCertificateOpen(true); }}><PlusCircle className="h-4 w-4" /> Add certificate</Button>
        </CardHeader>
        <CardContent>
          {!certificates.length ? <p className="text-sm text-helper">No certificates recorded yet.</p> : <Table>
            <TableHeader><TableRow>{["Certificate", "Issuing body", "Date issued", "Expiry", "Status", ""].map((label) => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{certificates.map((item) => <TableRow key={item.id}>
              <TableCell className="font-semibold">{item.title}
                <div className="mt-0.5 text-xs font-normal">
                  {item.certificateFileType
                    ? <button type="button" className="text-forest hover:underline" onClick={() => viewFile(item.id)}>View certificate ↗</button>
                    : item.certificateUrl
                      ? <a href={item.certificateUrl} target="_blank" rel="noopener noreferrer" className="text-forest hover:underline">View certificate ↗</a>
                      : <span className="text-helper">No file attached</span>}
                </div>
              </TableCell><TableCell>{item.provider || "Not recorded"}</TableCell>
              <TableCell>{formatLogbookDate(item.issueDate)}</TableCell><TableCell>{formatLogbookDate(item.expiryDate)}</TableCell>
              <TableCell>
                <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusBadgeClasses((item as any).status)}`}>
                  {(item as any).status === "verified" ? "Verified" : (item as any).status === "rejected" ? "Rejected" : "Pending review"}
                </span>
                {(item as any).facultyRemarks && (
                  <p className="mt-0.5 text-[10px] text-helper italic">{(item as any).facultyRemarks}</p>
                )}
              </TableCell>
              <TableCell className="text-right">
                {(item as any).status === "pending" && (
                  <Button variant="ghost" size="sm" className="text-forest hover:text-forest hover:bg-mist" onClick={() => {
                    setEditId(item.id);
                    setMode(!item.certificateFileType && item.certificateUrl ? "link" : "file");
                    setCertificate({ title: item.title, provider: item.provider || "", issueDate: item.issueDate.split('T')[0], expiryDate: item.expiryDate.split('T')[0], certificateUrl: item.certificateUrl || "" });
                    setCertificateOpen(true);
                  }}>
                    <Edit3 className="h-4 w-4" />
                  </Button>
                )}
              </TableCell>
            </TableRow>)}</TableBody>
          </Table>}
        </CardContent>
      </Card>
    </>}
    <Dialog open={certificateOpen} onOpenChange={(open) => { if (!busy) { setCertificateOpen(open); if (!open) { setCertificate(emptyCertificate); setEditId(null); } } }}>
      <DialogContent data-mobile-form={isMobile || undefined} onInteractOutside={(event) => event.preventDefault()} className="fp-form-dialog fp-form-entry max-h-[90vh] overflow-y-auto bg-white">
        <DialogHeader><DialogTitle>{editId ? "Edit certificate" : "Add certificate"}</DialogTitle><DialogDescription>Record a completed course and attach a photo or PDF of its certificate, or paste a secure link.</DialogDescription></DialogHeader>
        <form onSubmit={saveCertificate} className="space-y-4">
          {user.studentProfileId ? (
            <VoiceLogRecorder studentId={user.studentProfileId} logType="certification" disabled={busy} onExtracted={applyMochiDraft} freshForm={isMobile} />
          ) : null}
          <FreshFormNavigation mobile={isMobile} sections={CERTIFICATION_SECTIONS} />
          <FreshFormSection mobile={isMobile} section={CERTIFICATION_SECTIONS[0]}>
            {(["title", "provider", "issueDate", "expiryDate"] as const).map((key) => <Field key={key} label={{ title: "Certificate", provider: "Issuing body", issueDate: "Date issued", expiryDate: "Expiry date" }[key]}>
              <Input required maxLength={160} type={key.endsWith("Date") ? "date" : "text"} value={certificate[key]} onChange={(e) => setCertificate({ ...certificate, [key]: e.target.value })} />
            </Field>)}
          </FreshFormSection>
          <FreshFormSection mobile={isMobile} section={CERTIFICATION_SECTIONS[1]}>
            <div className="flex gap-2" role="group" aria-label="Certificate source">
              <Button type="button" size="sm" variant={mode === "file" ? "default" : "outline"} onClick={() => setMode("file")}>Upload file</Button>
              <Button type="button" size="sm" variant={mode === "link" ? "default" : "outline"} disabled={storedFileOnEdit} onClick={() => setMode("link")}>Paste link</Button>
            </div>
            {storedFileOnEdit && <p className="text-xs text-soft-ink">This certificate already has a stored file, so the stored file is what will be shown. Pasting a link is not available. Choose a new file below to replace it.</p>}
            {mode === "link"
              ? <Field label="Certificate URL (HTTPS)"><Input required maxLength={2000} type="url" value={certificate.certificateUrl} onChange={(e) => setCertificate({ ...certificate, certificateUrl: e.target.value })} /></Field>
              : <><Field label="Certificate file (JPG, PNG, WebP or PDF)"><Input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => void chooseFile(e.target.files?.[0])} /></Field>
                <p className="text-xs text-helper">Images are compressed before upload and may be up to 1 MB. PDFs may be up to 2 MB.</p></>}
            {mode === "file" && preparing && <p role="status" className="text-xs text-soft-ink">Preparing file…</p>}
            {mode === "file" && file && !preparing && <p className="text-xs text-soft-ink">{file.name} — {(file.size / 1024).toFixed(0)} KB{file.blob.type === "application/pdf" ? "" : " after compression"}</p>}
            {fileError && <p role="alert" className="text-sm text-status-foreground">{fileError}</p>}
          </FreshFormSection>
          <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setCertificateOpen(false)}>Cancel</Button><Button type="submit" disabled={busy || preparing}>{busy ? "Saving…" : preparing ? "Preparing file…" : "Save certificate"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}

function Field({ label, children }: { label: string; children: React.ReactElement }) {
  const id = React.useId();
  return <div className="space-y-2"><Label htmlFor={id}>{label}</Label>{React.cloneElement(children as React.ReactElement<{ id: string }>, { id })}</div>;
}
