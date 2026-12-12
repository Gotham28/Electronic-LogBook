import { useEffect, useState } from "react";
import { Link, useParams } from "wouter";
import { ArrowLeft, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getNameChangeNotification, markNameChangeNotificationRead, type NameChangeNoticeDetail } from "@/lib/apiClient";
import { emailStatusLabel } from "@/components/ProfileNameHistory";
import { NAME_CHANGE_NOTIFICATIONS_CHANGED_EVENT } from "@/hooks/use-name-change-notifications";

function dateLabel(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "short", timeZoneName: "short" }).format(new Date(value));
}

export function NameChangeNotificationPage({ notificationId: explicitId }: { notificationId?: string }) {
  const params = useParams<{ notificationId: string }>();
  const notificationId = explicitId ?? params.notificationId;
  const [notice, setNotice] = useState<NameChangeNoticeDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    setReadError(null);
    try {
      const result = await getNameChangeNotification(notificationId);
      setNotice(result);
      setLoading(false);
      if (!result.readAt) await acknowledge(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "This notice could not be loaded.");
      setLoading(false);
    }
  };

  const acknowledge = async (target: NameChangeNoticeDetail) => {
    if (target.readAt) return;
    setReading(true);
    setReadError(null);
    try {
      const result = await markNameChangeNotificationRead(target.id);
      setNotice((current) => current ? { ...current, readAt: result.readAt, readByUserId: result.readByUserId } : current);
      window.dispatchEvent(new CustomEvent(NAME_CHANGE_NOTIFICATIONS_CHANGED_EVENT));
    } catch (cause) {
      setReadError(cause instanceof Error ? cause.message : "The notice is open, but its read status could not be saved.");
    } finally {
      setReading(false);
    }
  };

  useEffect(() => { void load(); }, [notificationId]);

  if (loading) return <main className="fp-name-change-page fp-shared-page fp-policy-page mx-auto max-w-3xl p-2"><p role="status" className="fp-card fp-policy-block text-sm text-helper">Loading notice…</p></main>;
  if (!notice) return <main className="fp-name-change-page fp-shared-page fp-policy-page mx-auto max-w-3xl space-y-4 p-2"><Link href="/notifications" className="inline-flex items-center gap-2 text-sm font-semibold text-forest hover:underline"><ArrowLeft className="h-4 w-4" />Back to notifications</Link><Card className="fp-card"><CardContent className="space-y-3 p-6"><h1 className="fp-section-title text-xl font-bold">Notice could not be loaded</h1><p role="alert" className="text-sm text-status-foreground">{error || "This notice is unavailable."}</p><Button className="fp-btn" onClick={() => void load()}>Retry</Button></CardContent></Card></main>;

  return <main className="fp-name-change-page fp-shared-page fp-policy-page mx-auto w-full max-w-3xl space-y-5 p-1 sm:p-2">
    <Link href="/notifications" className="inline-flex items-center gap-2 text-sm font-semibold text-forest hover:underline"><ArrowLeft className="h-4 w-4" />Back to notifications</Link>
    <header className="fp-shared-heading"><p className="text-xs font-bold uppercase tracking-[0.18em] text-forest">{notice.departmentName}</p><h1 className="fp-section-title mt-1 text-3xl font-bold text-ink">Resident profile name updated</h1><p className="mt-2 text-sm text-soft-ink">A resident in your department has updated their profile name.</p></header>
    {readError ? <p role="alert" className="rounded-xl border border-status-border bg-status p-3 text-sm text-status-foreground">The notice is open, but its read status could not be saved. {readError}<Button variant="link" className="ml-1 h-auto p-0" disabled={reading} onClick={() => void acknowledge(notice)}>Retry</Button></p> : null}
    <Card className="fp-card rounded-2xl border-line-soft shadow-sm"><CardHeader><CardTitle className="fp-section-title text-lg">Name update</CardTitle></CardHeader><CardContent className="space-y-5">
      <dl className="grid gap-5 sm:grid-cols-2"><div><dt className="text-xs font-semibold uppercase tracking-wide text-helper">Previous name</dt><dd className="mt-1 font-medium text-ink">{notice.previousName}</dd></div><div><dt className="text-xs font-semibold uppercase tracking-wide text-helper">Updated name</dt><dd className="mt-1 font-medium text-ink">{notice.newName}</dd></div>
        {notice.registrationNumber ? <div><dt className="text-xs font-semibold uppercase tracking-wide text-helper">Registration number</dt><dd className="mt-1 text-sm text-ink">{notice.registrationNumber}</dd></div> : null}
        <div><dt className="text-xs font-semibold uppercase tracking-wide text-helper">KUHS ID</dt><dd className="mt-1 text-sm text-ink">{notice.kuhsId}</dd></div>
        <div><dt className="text-xs font-semibold uppercase tracking-wide text-helper">Updated on</dt><dd className="mt-1 text-sm text-ink">{dateLabel(notice.changedAt)}</dd></div>
        <div><dt className="text-xs font-semibold uppercase tracking-wide text-helper">Current account name</dt><dd className="mt-1 text-sm text-ink">{notice.currentStudentName}</dd></div>
      </dl>
      <p className="rounded-lg bg-mist p-3 text-sm text-soft-ink">This notice records a resident's profile update. No action is required.</p>
      <div className="flex items-center gap-2 text-xs text-helper">{notice.readAt ? <><Check className="h-4 w-4 text-status-foreground" />Read {dateLabel(notice.readAt)}</> : reading ? "Saving read status…" : "Unread"}</div>
      {notice.emailStatus ? <p className="text-xs text-helper">Email status: {emailStatusLabel(notice.emailStatus)}</p> : null}
    </CardContent></Card>
  </main>;
}
