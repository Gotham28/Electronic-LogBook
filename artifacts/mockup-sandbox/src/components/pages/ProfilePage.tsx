import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, KeyRound, LogOut, Pencil, Printer } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FreshFormSection } from "@/components/forms/FreshFormShell";
import { useIsMobile } from "@/hooks/use-mobile";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, acceptStudentDeclaration, apiGet, getOwnProfile, updateOwnDateOfJoining, updateOwnExtendedProfile, updateOwnName, type OwnProfile } from "@/lib/apiClient";
import { saveCurrentUser } from "@/lib/session";
import { OPEN_CHANGE_PASSWORD_EVENT, SIGN_OUT_EVENT } from "@/lib/mobile-ui";
import { ProfileNameHistory, emailStatusLabel } from "@/components/ProfileNameHistory";

const settingsRow = "flex min-h-12 w-full items-center gap-3 rounded-xl border border-line-soft bg-white px-3 text-left text-sm font-semibold hover:bg-mist";

function canonicalName(value: string): string {
  return value.trim();
}

function validateName(value: string): string | null {
  const canonical = canonicalName(value);
  if (!canonical) return "Enter your full name.";
  if (canonical.length > 160) return "Name must be 160 characters or fewer.";
  if (/[\u0000-\u001f\u007f-\u009f]/u.test(value)) return "Name cannot contain control characters or line breaks.";
  return null;
}

function normalizeDateInput(value: string | null | undefined): string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : "";
}

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return <div className="space-y-1"><dt className="text-xs font-semibold uppercase tracking-wide text-helper">{label}</dt><dd className="text-sm text-ink">{value || "Not available"}</dd></div>;
}

export function ProfilePage({ adminShell = false }: { adminShell?: boolean }) {
  const mobile = useIsMobile();
  const [profile, setProfile] = useState<OwnProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [emailStatus, setEmailStatus] = useState<string | null>(null);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [editingJoiningDate, setEditingJoiningDate] = useState(false);
  const [joiningDateDraft, setJoiningDateDraft] = useState("");
  const [savingJoiningDate, setSavingJoiningDate] = useState(false);
  const [joiningDateError, setJoiningDateError] = useState<string | null>(null);
  const joiningDateEditButtonRef = useRef<HTMLButtonElement>(null);
  const joiningDateInputRef = useRef<HTMLInputElement>(null);
  const [editingExtended, setEditingExtended] = useState(false);
  const [councilRegDraft, setCouncilRegDraft] = useState("");
  const [contactPhoneDraft, setContactPhoneDraft] = useState("");
  const [savingExtended, setSavingExtended] = useState(false);
  const [acceptingDeclaration, setAcceptingDeclaration] = useState(false);
  const requestIdRef = useRef(0);

  const loadProfile = useCallback(async (initial = false) => {
    const requestId = ++requestIdRef.current;
    if (initial) setLoading(true);
    setLoadError(null);
    try {
      const result = await getOwnProfile();
      if (requestId !== requestIdRef.current) return result;
      setProfile(result);
      if (!editing) setDraft(result.user.fullName);
      if (!editingJoiningDate) setJoiningDateDraft(normalizeDateInput(result.student?.dateOfJoining));
      if (!editingExtended) {
        setCouncilRegDraft(result.student?.councilRegistrationNumber ?? "");
        setContactPhoneDraft(result.student?.contactPhone ?? "");
      }
      return result;
    } catch (cause) {
      if (requestId === requestIdRef.current) setLoadError(cause instanceof Error ? cause.message : "Your profile could not be loaded.");
      return null;
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [editing, editingJoiningDate, editingExtended]);

  useEffect(() => { void loadProfile(true); }, []);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") {
        void loadProfile(false);
        setHistoryRefresh((value) => value + 1);
      }
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      requestIdRef.current += 1;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadProfile]);

  useEffect(() => { if (editing) nameInputRef.current?.focus(); }, [editing]);
  useEffect(() => { if (editingJoiningDate) joiningDateInputRef.current?.focus(); }, [editingJoiningDate]);

  const beginEdit = () => {
    if (!profile) return;
    setDraft(profile.user.fullName);
    setMessage(null);
    setErrorMessage(null);
    setNameError(null);
    setEditing(true);
  };
  const cancelEdit = () => {
    setDraft(profile?.user.fullName ?? "");
    setNameError(null);
    setErrorMessage(null);
    setEditing(false);
    window.requestAnimationFrame(() => editButtonRef.current?.focus());
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!profile || saving) return;
    const validationError = validateName(draft);
    setNameError(validationError);
    setErrorMessage(null);
    setMessage(null);
    setEmailStatus(null);
    if (validationError) return;
    const name = canonicalName(draft);
    if (name === profile.user.fullName) return;

    setSaving(true);
    try {
      const result = await updateOwnName(name, profile.user.fullName);
      saveCurrentUser(result.session);
      setProfile(result.profile);
      setDraft(result.profile.user.fullName);
      setEditing(false);
      setHistoryRefresh((value) => value + 1);
      setMessage(result.changed && result.profile.user.role === "student"
        ? "Name updated. A notification has been saved for your department HOD."
        : result.changed ? "Your name has been updated." : "Your name is already up to date.");
      if (result.notification) setEmailStatus(emailStatusLabel(result.notification.emailStatus));
      window.requestAnimationFrame(() => editButtonRef.current?.focus());
    } catch (cause) {
      if (cause instanceof ApiError && cause.data?.code === "PROFILE_NAME_CONFLICT") {
        const latest = await loadProfile(false);
        if (latest?.user.fullName === name) {
          const currentSession = await apiGet("/api/auth/me").catch(() => null);
          if (currentSession) saveCurrentUser(currentSession);
          setDraft(latest.user.fullName);
          setEditing(false);
          setHistoryRefresh((value) => value + 1);
          setMessage("Your name is already saved.");
          window.requestAnimationFrame(() => editButtonRef.current?.focus());
        } else if (latest) setErrorMessage("Your profile name changed elsewhere. The latest saved name is shown; review your draft and save again if you still want this change.");
        else setErrorMessage("Your profile name changed elsewhere, but the latest name could not be loaded. Retry the profile load before saving again.");
      } else if (cause instanceof ApiError && cause.status === 400) {
        setNameError(cause.message || "Please enter a valid name.");
      } else {
        // The server may have committed before the response was lost. Reconcile before showing
        // a retryable error so a second submission cannot create a duplicate history event.
        const [latest, currentSession] = await Promise.all([
          getOwnProfile().catch(() => null),
          apiGet("/api/auth/me").catch(() => null),
        ]);
        if (latest?.user.fullName === name) {
          if (currentSession) saveCurrentUser(currentSession);
          setProfile(latest);
          setDraft(latest.user.fullName);
          setEditing(false);
          setHistoryRefresh((value) => value + 1);
          setMessage("Your name is already saved.");
          window.requestAnimationFrame(() => editButtonRef.current?.focus());
        } else {
          if (latest) setProfile(latest);
          setErrorMessage(cause instanceof Error ? cause.message : "Your name could not be saved. Your draft is still here.");
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const beginJoiningDateEdit = () => {
    if (!profile?.student) return;
    setJoiningDateDraft(normalizeDateInput(profile.student.dateOfJoining));
    setJoiningDateError(null);
    setMessage(null);
    setErrorMessage(null);
    setEditingJoiningDate(true);
  };
  const cancelJoiningDateEdit = () => {
    setJoiningDateDraft(normalizeDateInput(profile?.student?.dateOfJoining));
    setJoiningDateError(null);
    setErrorMessage(null);
    setEditingJoiningDate(false);
    window.requestAnimationFrame(() => joiningDateEditButtonRef.current?.focus());
  };
  const handleSaveJoiningDate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!profile?.student || savingJoiningDate) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(joiningDateDraft)) {
      setJoiningDateError("Enter a valid joining date.");
      return;
    }
    const currentDate = normalizeDateInput(profile.student.dateOfJoining);
    if (joiningDateDraft === currentDate) {
      setEditingJoiningDate(false);
      setMessage("Your joining date is already up to date.");
      return;
    }

    setSavingJoiningDate(true);
    setJoiningDateError(null);
    setMessage(null);
    setErrorMessage(null);
    try {
      const result = await updateOwnDateOfJoining(joiningDateDraft);
      setProfile(result.profile);
      setJoiningDateDraft(normalizeDateInput(result.profile.student?.dateOfJoining));
      setEditingJoiningDate(false);
      setMessage(result.changed ? "Institution joining date updated." : "Your joining date is already up to date.");
      window.requestAnimationFrame(() => joiningDateEditButtonRef.current?.focus());
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 400) {
        setJoiningDateError(cause.message || "Enter a valid joining date.");
      } else {
        setErrorMessage(cause instanceof Error ? cause.message : "Your joining date could not be saved. Your draft is still here.");
      }
    } finally {
      setSavingJoiningDate(false);
    }
  };

  if (loading && !profile) return <div role="status" className="fp-profile-page fp-shared-page mx-auto max-w-4xl p-6 text-sm text-helper">Loading your profile…</div>;
  if (!profile) return <main className="fp-profile-page fp-shared-page mx-auto max-w-4xl p-6"><Card className="fp-card"><CardContent className="space-y-3 p-6"><h1 className="text-xl font-bold">Your profile could not be loaded</h1><p role="alert" className="text-sm text-status-foreground">{loadError || "Please try again."}</p><Button onClick={() => void loadProfile(true)}>Retry</Button></CardContent></Card></main>;

  const readOnlyText = profile.capabilities.readOnlyReason === "impersonation"
    ? "Name changes are unavailable while viewing an account through impersonation."
    : profile.capabilities.readOnlyReason === "demo" ? "Profile editing is unavailable in the demo." : null;
  const initials = profile.user.fullName.split(/\s+/).map((part) => part[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();

  return <main className="fp-profile-page fp-shared-page mx-auto w-full max-w-4xl space-y-6 p-1 sm:p-2">
    {adminShell ? <Link href="/" className="inline-flex items-center gap-2 text-sm font-semibold text-forest hover:underline"><ArrowLeft className="h-4 w-4" />Back to portal</Link> : null}
    <header className="fp-shared-heading"><p className="text-xs font-bold uppercase tracking-[0.18em] text-forest">Account</p><h1 className="fp-section-title mt-1 text-3xl font-bold text-ink">My Profile</h1><p className="mt-2 text-sm text-soft-ink">View your account details and manage the name shown in your logbook.</p></header>
    {loadError ? <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-status-border bg-status p-3 text-sm text-status-foreground">Profile refresh failed: {loadError}<Button variant="link" className="h-auto p-0" onClick={() => void loadProfile(false)}>Retry</Button></div> : null}
    {message ? <p role="status" aria-live="polite" className="rounded-xl border border-status-border bg-status p-3 text-sm text-status-foreground">{message}</p> : null}
    {emailStatus ? <p role="status" className="rounded-xl border border-line-soft bg-white p-3 text-sm text-ink">{emailStatus}</p> : null}
    {errorMessage ? <p role="alert" aria-live="assertive" className="rounded-xl border border-status-border bg-status p-3 text-sm text-status-foreground">{errorMessage}</p> : null}
    <Card className="fp-card rounded-2xl border-line-soft shadow-sm">
      <CardHeader className="fp-profile-card-header flex flex-row items-center justify-between gap-4 space-y-0"><CardTitle className="fp-section-title text-lg">Account details</CardTitle>
        {!editing && profile.capabilities.canEditName ? <Button className="fp-btn fp-btn--ghost" ref={editButtonRef} variant="outline" onClick={beginEdit}><Pencil className="mr-2 h-4 w-4" />Edit name</Button> : null}
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="fp-profile-identity flex items-center gap-4 rounded-xl bg-mist p-4"><div aria-label={`Initials ${initials}`} className="grid h-12 w-12 place-items-center rounded-full bg-sage text-sm font-bold text-forest">{initials}</div><div><p className="text-xs font-semibold uppercase tracking-wide text-helper">Name</p><p className="text-lg font-semibold text-ink">{profile.user.fullName}</p></div></div>
        {editing ? <form onSubmit={handleSave} className="space-y-3" noValidate>
          <FreshFormSection mobile={mobile}>
            <div className="space-y-2"><Label htmlFor="profile-full-name">Full name</Label><Input ref={nameInputRef} id="profile-full-name" name="fullName" autoComplete="name" maxLength={200} value={draft} aria-invalid={!!nameError} aria-describedby={nameError ? "profile-name-error" : "profile-name-help"} onChange={(event) => { setDraft(event.target.value); setNameError(null); }} />
              {nameError ? <p id="profile-name-error" role="alert" className="text-sm text-status-foreground">{nameError}</p> : null}
              <p id="profile-name-help" className="text-xs text-soft-ink">{profile.user.role === "student" ? "Your updated name will appear in your logbook. Your department HOD will be notified." : "Your updated name will appear throughout your account."}</p>
            </div>
          </FreshFormSection>
          <div className="flex flex-wrap gap-2"><Button className="fp-btn" type="submit" disabled={saving || !!validateName(draft) || canonicalName(draft) === profile.user.fullName}>{saving ? "Saving…" : "Save changes"}</Button><Button className="fp-btn fp-btn--ghost" type="button" variant="outline" disabled={saving} onClick={cancelEdit}>Cancel</Button></div>
        </form> : readOnlyText ? <p className="text-sm text-soft-ink">{readOnlyText}</p> : null}
        <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2"><Field label="Email" value={profile.user.email} /><Field label="Role" value={profile.user.role[0]?.toUpperCase() + profile.user.role.slice(1)} /><Field label="Department" value={profile.user.departmentName} /></dl>
      </CardContent>
    </Card>
    {profile.student ? <Card className="fp-card rounded-2xl border-line-soft shadow-sm">
      <CardHeader className="fp-profile-card-header flex flex-row items-center justify-between gap-4 space-y-0">
        <CardTitle className="fp-section-title text-lg">Academic details</CardTitle>
        {!editingJoiningDate && profile.capabilities.canEditName ? <Button className="fp-btn fp-btn--ghost" ref={joiningDateEditButtonRef} variant="outline" onClick={beginJoiningDateEdit}><Pencil className="mr-2 h-4 w-4" />Edit joining date</Button> : null}
      </CardHeader>
      <CardContent className="space-y-6">
        {editingJoiningDate ? <form onSubmit={handleSaveJoiningDate} className="space-y-3" noValidate>
          <FreshFormSection mobile={mobile}>
            <div className="space-y-2">
              <Label htmlFor="profile-date-of-joining">Institution joining date</Label>
              <Input ref={joiningDateInputRef} id="profile-date-of-joining" name="dateOfJoining" type="date" value={joiningDateDraft} aria-invalid={!!joiningDateError} aria-describedby={joiningDateError ? "profile-joining-date-error" : "profile-joining-date-help"} onChange={(event) => { setJoiningDateDraft(event.target.value); setJoiningDateError(null); }} required />
              {joiningDateError ? <p id="profile-joining-date-error" role="alert" className="text-sm text-status-foreground">{joiningDateError}</p> : null}
              <p id="profile-joining-date-help" className="text-xs text-soft-ink">Enter your institution joining date (not your e-logbook registration date).</p>
            </div>
          </FreshFormSection>
          <div className="flex flex-wrap gap-2"><Button className="fp-btn" type="submit" disabled={savingJoiningDate || !joiningDateDraft || joiningDateDraft === normalizeDateInput(profile.student.dateOfJoining)}>{savingJoiningDate ? "Saving…" : "Save changes"}</Button><Button className="fp-btn fp-btn--ghost" type="button" variant="outline" disabled={savingJoiningDate} onClick={cancelJoiningDateEdit}>Cancel</Button></div>
        </form> : null}
        <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2"><Field label="Registration number" value={profile.student.registrationNumber} /><Field label="KUHS ID" value={profile.student.kuhsId} /><Field label="Batch" value={profile.student.batch} /><Field label="Date of joining" value={profile.student.dateOfJoining} /></dl>
      </CardContent>
    </Card> : null}
    {profile.student && profile.capabilities.extendedStudentProfile ? <Card className="fp-card rounded-2xl border-line-soft shadow-sm">
      <CardHeader className="fp-profile-card-header flex flex-row items-center justify-between gap-4 space-y-0">
        <CardTitle className="fp-section-title text-lg">Registration &amp; Declaration</CardTitle>
        {!editingExtended && profile.capabilities.canEditName ? (
          <Button className="fp-btn fp-btn--ghost"
            variant="outline"
            onClick={() => {
              setCouncilRegDraft(profile.student?.councilRegistrationNumber ?? "");
              setContactPhoneDraft(profile.student?.contactPhone ?? "");
              setEditingExtended(true);
              setMessage(null);
              setErrorMessage(null);
            }}
          >
            <Pencil className="mr-2 h-4 w-4" />Edit details
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-6">
        {editingExtended ? (
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              setSavingExtended(true);
              setMessage(null);
              setErrorMessage(null);
              try {
                const res = await updateOwnExtendedProfile({
                  councilRegistrationNumber: councilRegDraft.trim() || null,
                  contactPhone: contactPhoneDraft.trim() || null,
                });
                setProfile(res.profile);
                setEditingExtended(false);
                setMessage(res.changed ? "Registration and contact details updated." : "No changes made.");
              } catch (cause) {
                setErrorMessage(cause instanceof ApiError ? cause.message : "Could not update registration details.");
              } finally {
                setSavingExtended(false);
              }
            }}
            className="space-y-4"
            noValidate
          >
            <FreshFormSection mobile={mobile}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="profile-council-reg">NMC / State Medical Council Reg. No.</Label>
                  <Input id="profile-council-reg" maxLength={100} value={councilRegDraft} onChange={(e) => setCouncilRegDraft(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="profile-contact-phone">Contact phone</Label>
                  <Input id="profile-contact-phone" maxLength={30} value={contactPhoneDraft} onChange={(e) => setContactPhoneDraft(e.target.value)} />
                </div>
              </div>
            </FreshFormSection>
            <div className="flex flex-wrap gap-2">
              <Button className="fp-btn" type="submit" disabled={savingExtended}>{savingExtended ? "Saving…" : "Save changes"}</Button>
              <Button className="fp-btn fp-btn--ghost" type="button" variant="outline" disabled={savingExtended} onClick={() => setEditingExtended(false)}>Cancel</Button>
            </div>
          </form>
        ) : null}
        <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          <Field label="NMC / State Medical Council Reg. No." value={profile.student.councilRegistrationNumber} />
          <Field label="Contact phone" value={profile.student.contactPhone} />
          <Field label="Co-guide" value={profile.student.coGuideName} />
          <Field
            label="Student declaration"
            value={profile.student.declarationAcceptedAt
              ? `Accepted on ${new Date(profile.student.declarationAcceptedAt).toLocaleDateString("en-IN", { year: "numeric", month: "short", day: "numeric" })}`
              : "Pending acceptance"}
          />
        </dl>
        {!profile.student.declarationAcceptedAt && profile.capabilities.canEditName ? (
          <div className="rounded-xl border border-line-soft bg-mist p-4 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-helper">Data Responsibility and Liability Disclaimer</p>
            <p className="text-xs text-soft-ink">Confirm acceptance of the eLogbook Data Responsibility and Liability Disclaimer shown at first login to record it on your profile.</p>
            <Button
              type="button"
              disabled={acceptingDeclaration}
              onClick={async () => {
                setAcceptingDeclaration(true);
                setMessage(null);
                setErrorMessage(null);
                try {
                  const res = await acceptStudentDeclaration();
                  setProfile(res.profile);
                  setMessage("Student declaration recorded.");
                } catch (cause) {
                  setErrorMessage(cause instanceof ApiError ? cause.message : "Could not record student declaration.");
                } finally {
                  setAcceptingDeclaration(false);
                }
              }}
            >
              {acceptingDeclaration ? "Recording…" : "I Accept and Agree"}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card> : null}
    <ProfileNameHistory refreshKey={historyRefresh} />
    {!adminShell ? <Card className="fp-card rounded-2xl border-line-soft shadow-sm">
      <CardHeader><CardTitle className="fp-section-title text-lg">Account &amp; settings</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {profile.user.role === "student" ? <button type="button" className={settingsRow} onClick={() => window.open('/print', '_blank')}><Printer className="h-5 w-5 text-forest" aria-hidden="true" />Print logbook</button> : null}
        <button type="button" className={settingsRow} onClick={() => window.dispatchEvent(new Event(OPEN_CHANGE_PASSWORD_EVENT))}><KeyRound className="h-5 w-5 text-forest" aria-hidden="true" />Change password</button>
        <button type="button" className={`${settingsRow} text-status-foreground`} onClick={() => window.dispatchEvent(new Event(SIGN_OUT_EVENT))}><LogOut className="h-5 w-5" aria-hidden="true" />Sign out</button>
      </CardContent>
    </Card> : null}
  </main>;
}
