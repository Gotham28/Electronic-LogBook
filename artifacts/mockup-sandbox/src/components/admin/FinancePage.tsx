// Admin → Finance. Read-only view of /api/superadmin/finance/*. A failed call shows an
// error, never a zero or a stand-in figure (AGENTS.md section 7).
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useSearch } from "wouter";
import { apiGet } from "@/lib/apiClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const PERIODS = [
  ["today", "Today"], ["week", "This week (Mon–Sun)"], ["month", "This month"], ["last_month", "Last month"],
  ["quarter", "This quarter"], ["fy", "Financial year (Apr–Mar)"], ["year", "Calendar year"], ["custom", "Custom dates"],
] as const;
const REFRESH_MS = 60_000;
// The unconnected sources that would supply costs. Razorpay's payments API and the bank statement do not.
const COST_SOURCES = new Set(["razorpay_settlements", "neon_billing", "render_billing", "cloudflare_r2", "openai_costs", "resend"]);

type Amount = { currency: string; amountPaise: number };
type CurrencyTotal = Amount & { count: number };
type Bucket = { seats: number; amounts: Amount[] };
type Change = { absolute: number; pct: number | null };
type Metrics = {
  gross: { inrPaise: number; byCurrency: CurrencyTotal[] };
  seats: number;
  mix: {
    purpose: Array<Bucket & { key: string }>;
    years: Array<Bucket & { key: string }>;
    plans: Array<Bucket & { planId: number; name: string }>;
    affiliations: Array<Bucket & { departmentId: number | null; departmentName: string | null; collegeName: string | null }>;
  };
  testExcluded: { count: number; byCurrency: CurrencyTotal[] };
  refunds: { count: number; amountPaise: null; amountLabel: string; undatedCount: number };
  coverage: { inrPaise: number; byCurrency: CurrencyTotal[]; missingDatesCount: number };
  localOrders: { createdCount: number; failedCount: number; label: string };
};
type Summary = {
  period: { label: string; open: boolean };
  comparison: { label: string; clamped: boolean; basis: "equal_elapsed" | "full_previous" | "unfinished_previous" };
  current: Metrics;
  previous: Metrics;
  delta: { grossInrPaise: Change; seats: Change; coverageInrPaise: Change | null };
  dataThrough: string | null;
  sources: Array<{ id: string; name: string; status: "connected" | "not_connected"; note: string; dataThrough: string | null }>;
};
type Payment = {
  id: number; razorpayOrderId: string; razorpayPaymentId: string | null; amountPaise: number; currency: string;
  status: string; refundStatus: string | null; purpose: string; years: number; planName: string; paidAt: string | null;
  periodStart: string | null; periodEnd: string | null; userId: number; collegeName: string | null;
  departmentName: string | null; isTest: boolean;
};
type PaymentDetail = { monthlySchedule: Array<{ month: string; days: number; amountPaise: number }> | null; allocationMethod: string };

const money = (paise: number, currency = "INR") => new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(paise / 100);
const amounts = (list: Amount[]) => list.length ? list.map((a) => money(a.amountPaise, a.currency)).join(" · ") : "None";
const istTime = (value: string | null) => value
  ? new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST"
  : "—";
const dataThroughText = (value: string | null) => value ? `Data through ${istTime(value)}` : "No payment rows recorded yet";
const BASIS_TEXT = { equal_elapsed: "equal elapsed", full_previous: "full previous period", unfinished_previous: "previous period not finished" };
const years = (key: string | number) =>`${key} year${String(key) === "1" ? "" : "s"}`;
const errorText = (error: unknown) => error instanceof Error ? error.message : "Request failed";

function changeText(change: Change, format: (value: number) => string) {
  const sign = change.absolute > 0 ? "+" : change.absolute < 0 ? "−" : "";
  const pct = change.pct === null ? "no percentage: previous was zero" : `${change.pct > 0 ? "+" : ""}${change.pct}%`;
  return `${sign}${format(Math.abs(change.absolute))} (${pct})`;
}

function LoadError({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="space-y-2 rounded-xl border border-destructive bg-white p-4">
      <p className="text-sm font-semibold text-ink">{title}</p>
      <p className="break-words text-sm text-helper">{message}</p>
      <Button variant="outline" onClick={onRetry}>Try again</Button>
    </div>
  );
}

function Kpi({ title, value, children }: { title: string; value: string; children: ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardContent className="space-y-1.5 p-3 sm:p-4">
        <p className="text-xs font-bold uppercase tracking-wider text-forest">{title}</p>
        <p className="break-words font-display text-lg font-bold text-ink sm:text-2xl">{value}</p>
        <div className="space-y-1 break-words text-xs text-helper">{children}</div>
      </CardContent>
    </Card>
  );
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardHeader className="p-4 pb-2">
        <CardTitle className="text-base text-ink">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-2 overflow-x-auto p-4 pt-0 text-sm text-ink">{children}</CardContent>
    </Card>
  );
}

function MixTable({ heading, rows }: { heading: string; rows: Array<{ id: string; name: string; seats: number; amounts: Amount[] }> }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{heading}</TableHead>
          <TableHead className="text-right">Seats</TableHead>
          <TableHead className="text-right">Collected</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && <TableRow><TableCell colSpan={3} className="text-helper">No captured payments in this period.</TableCell></TableRow>}
        {rows.map((row) => (
          <TableRow key={row.id}>
            <TableCell className="break-words">{row.name}</TableCell>
            <TableCell className="text-right">{row.seats}</TableCell>
            <TableCell className="text-right">{amounts(row.amounts)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function PaymentSchedule({ paymentId, currency }: { paymentId: number; currency: string }) {
  const [detail, setDetail] = useState<PaymentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    apiGet<PaymentDetail>(`/api/superadmin/finance/payments/${paymentId}`, { signal: controller.signal })
      .then(setDetail)
      .catch((err) => { if (!controller.signal.aborted) setError(errorText(err)); });
    return () => controller.abort();
  }, [paymentId, attempt]);

  if (error) return <LoadError title="This payment's schedule could not be loaded." message={error} onRetry={() => setAttempt((value) => value + 1)} />;
  if (!detail) return <p role="status" className="text-sm text-helper">Loading schedule…</p>;
  if (!detail.monthlySchedule) return <p className="text-sm text-helper">No schedule: this row is not a captured payment with term dates.</p>;
  return (
    <div className="space-y-2">
      <p className="text-xs text-helper">{detail.allocationMethod}</p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4 lg:grid-cols-6">
        {detail.monthlySchedule.map((row) => (
          <li key={row.month} className="flex justify-between gap-2"><span>{row.month}</span><span>{money(row.amountPaise, currency)}</span></li>
        ))}
      </ul>
    </div>
  );
}

function Payments({ query }: { query: string }) {
  const [items, setItems] = useState<Payment[] | null>(null);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  const version = useRef(0);

  const load = useCallback((cursor: number | null) => {
    const current = ++version.current;
    setLoading(true);
    setError(null);
    apiGet<{ items: Payment[]; nextCursor: number | null }>(`/api/superadmin/finance/payments?${query}${cursor ? `&cursor=${cursor}` : ""}`)
      .then((page) => {
        if (current !== version.current) return;
        setItems((previous) => cursor && previous ? [...previous, ...page.items] : page.items);
        setNextCursor(page.nextCursor);
        if (!cursor) setLoadedAt(new Date().toISOString());
      })
      .catch((err) => {
        if (current !== version.current) return;
        if (!cursor) setItems(null);
        setError(errorText(err));
      })
      .finally(() => { if (current === version.current) setLoading(false); });
  }, [query]);

  useEffect(() => {
    setItems(null);
    setOpenId(null);
    load(null);
    return () => { version.current++; };
  }, [load]);

  return (
    <Section title="Payments" description="Local payment rows for this period, test departments excluded. Open a row for its monthly schedule.">
      {items && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-helper">List loaded {istTime(loadedAt)}. It does not refresh with the figures above.</p>
          <Button variant="outline" size="sm" disabled={loading} onClick={() => { setOpenId(null); load(null); }}>Refresh list</Button>
        </div>
      )}
      {error && <LoadError title={items ? "More payments could not be loaded. The list below is incomplete or out of date." : "The payments list could not be loaded."}
        message={error} onRetry={() => load(items ? nextCursor : null)} />}
      {loading && !items && <p role="status" className="text-helper">Loading payments…</p>}
      {items && items.length === 0 && <p className="text-helper">No payment rows in this period.</p>}
      {items && items.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Payment</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Captured</TableHead>
              <TableHead>Current affiliation</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((row) => (
              <Fragment key={row.id}>
                <TableRow>
                  <TableCell>
                    <Button variant="outline" size="sm" aria-expanded={openId === row.id} onClick={() => setOpenId(openId === row.id ? null : row.id)}>
                      #{row.id}
                    </Button>
                    <p className="mt-1 whitespace-nowrap text-xs text-helper">{row.razorpayPaymentId ?? row.razorpayOrderId}</p>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right">{money(row.amountPaise, row.currency)}</TableCell>
                  <TableCell>{row.status}{row.refundStatus ? ` (refund: ${row.refundStatus})` : ""}<p className="text-xs text-helper">{row.purpose} · {years(row.years)} · {row.planName}</p></TableCell>
                  <TableCell>{istTime(row.paidAt)}</TableCell>
                  <TableCell>{row.departmentName ?? "No department"}<p className="text-xs text-helper">{row.collegeName ?? "No college"} · user {row.userId}</p></TableCell>
                </TableRow>
                {openId === row.id && (
                  <TableRow>
                    <TableCell colSpan={5}><PaymentSchedule paymentId={row.id} currency={row.currency} /></TableCell>
                  </TableRow>
                )}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      )}
      {items && nextCursor !== null && (
        <Button variant="outline" disabled={loading} onClick={() => load(nextCursor)}>{loading ? "Loading…" : "Load more"}</Button>
      )}
    </Section>
  );
}

function Report({ data }: { data: Summary }) {
  const { current, delta, comparison, dataThrough } = data;
  const versus = `vs ${comparison.label} (${BASIS_TEXT[comparison.basis]})`;
  const missing = data.sources.filter((source) => source.status === "not_connected" && COST_SOURCES.has(source.id));
  const otherGross = current.gross.byCurrency.filter((total) => total.currency !== "INR");
  const otherCoverage = current.coverage.byCurrency.filter((total) => total.currency !== "INR");
  return (
    <>
      <p className="text-xs text-helper">
        Period {data.period.label} (Asia/Kolkata). Compared {versus}.
        {comparison.clamped && " The previous period is shorter, so all of it is used."}
      </p>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi title="Gross collections" value={money(current.gross.inrPaise)}>
          <p>{changeText(delta.grossInrPaise, (value) => money(value))} {versus}</p>
          <p>{current.seats} purchased seat{current.seats === 1 ? "" : "s"}: {changeText(delta.seats, String)}</p>
          {otherGross.length > 0 && <p>Also, not converted: {amounts(otherGross)}</p>}
          <p>Source: E-Logbook payments table · by capture date</p>
          <p>{dataThroughText(dataThrough)}</p>
        </Kpi>
        <Kpi title="Earned revenue" value="Policy pending">
          <p>Entitlement coverage (straight-line, tax basis pending): <span className="font-semibold text-ink">{money(current.coverage.inrPaise)}</span></p>
          <p>{delta.coverageInrPaise
            ? <>Change{data.period.open ? " to date (whole days)" : ""}: {changeText(delta.coverageInrPaise, (value) => money(value))} {versus}</>
            : comparison.basis === "unfinished_previous"
              ? "Change: not available. This period has not started."
              : "Change: not available until one whole day of this period has passed."}</p>
          {otherCoverage.length > 0 && <p>Also, not converted: {amounts(otherCoverage)}</p>}
          <p>Basis: captured term payments spread by day over the whole selected period.</p>
          <p>{dataThroughText(dataThrough)}</p>
        </Kpi>
        <Kpi title="Recorded costs" value="Not connected">
          <p>Missing sources: {missing.map((source) => source.name).join(", ")}.</p>
          <p>Basis: no cost source feeds this page yet.</p>
          <p>Data through: none</p>
        </Kpi>
        <Kpi title="Operating result" value="Unavailable: cost sources not connected">
          <p>Basis: needs earned revenue and recorded costs. Neither is available.</p>
          <p>Data through: none</p>
        </Kpi>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Section title="Signup and renewal mix" description="One captured payment is one purchased seat.">
          <MixTable heading="Purpose" rows={current.mix.purpose.map((row) => ({ ...row, id: row.key, name: row.key === "renewal" ? "Renewal" : "Signup" }))} />
          <MixTable heading="Duration" rows={current.mix.years.map((row) => ({ ...row, id: row.key, name: years(row.key) }))} />
          <MixTable heading="Plan" rows={current.mix.plans.map((row) => ({ ...row, id: String(row.planId) }))} />
        </Section>

        <Section title="College and department" description="Current affiliation of each payer, not the affiliation at the time of sale.">
          <MixTable heading="Current affiliation" rows={current.mix.affiliations.map((row) => ({
            ...row, id: String(row.departmentId), name: row.departmentName ? `${row.collegeName} · ${row.departmentName}` : "No current affiliation",
          }))} />
        </Section>

        <Section title="Excluded test payments" description="Captured payments from users now in a test department. Not part of any total above.">
          <p>{current.testExcluded.count} payment{current.testExcluded.count === 1 ? "" : "s"} excluded: {amounts(current.testExcluded.byCurrency)}</p>
        </Section>

        <Section title="Refunds" description="Rows marked refunded, by refund date.">
          <p>{current.refunds.count} marked in this period. Amount {current.refunds.amountLabel}.</p>
          <p className="text-helper">This app does not record refunds, so a count of zero does not mean there were none.</p>
          {current.refunds.undatedCount > 0 && <p>{current.refunds.undatedCount} more marked row(s) have no refund date, in any period.</p>}
        </Section>

        <Section title="Unpaid order rows" description={`Counts are ${current.localOrders.label}.`}>
          <p>Created and unpaid: {current.localOrders.createdCount}</p>
          <p>Failed: {current.localOrders.failedCount}</p>
        </Section>

        <Section title="Connections">
          <ul className="divide-y divide-line-soft">
            {data.sources.map((source) => (
              <li key={source.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="font-medium">{source.name}</span>
                  <span className="block text-xs text-helper">{source.note}{source.status === "connected" ? ` · ${dataThroughText(source.dataThrough)}` : ""}</span>
                </span>
                <span className="rounded-full border border-line bg-sage px-2 py-0.5 text-xs font-semibold">
                  {source.status === "connected" ? "Connected" : "Not connected"}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      </div>

      <Section title="Data limitations">
        <ul className="list-disc space-y-1 pl-5 text-helper">
          <li>College and department are the payer's current affiliation; the affiliation at the time of sale is not stored.</li>
          <li>This app does not record refunds and stores no refunded amount. Refunded payments are still counted in gross collections and entitlement coverage.</li>
          <li>Permanently deleting an account removes its payments, so figures for past periods can shrink.</li>
          <li>Capture dates and term start and end dates of older payments are estimates taken from when the row was last updated.</li>
          <li>Failed order rows include unpaid orders that were replaced by a newer order.</li>
          <li>Razorpay test-mode payments are not marked; only test departments are excluded.</li>
          <li>Entitlement coverage is not recognised revenue. GST and recognition policy are pending.</li>
          <li>{current.coverage.missingDatesCount} captured payment(s) have no term dates and are left out of coverage.</li>
        </ul>
      </Section>
    </>
  );
}

export function FinancePage() {
  const search = useSearch();
  const [, setLocation] = useLocation();
  const params = new URLSearchParams(search);
  const period = PERIODS.some(([value]) => value === params.get("period")) ? params.get("period")! : "month";
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const ready = period !== "custom" || (from !== "" && to !== "");
  const query = new URLSearchParams(period === "custom" ? { period, from, to } : { period }).toString();

  const [result, setResult] = useState<{ query: string; data?: Summary; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const load = () => apiGet<Summary>(`/api/superadmin/finance/summary?${query}`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setResult({ query, data }); })
      .catch((err) => { if (!controller.signal.aborted) setResult({ query, error: errorText(err) }); });
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, REFRESH_MS);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [query, ready, attempt]);

  const update = (next: Record<string, string>) => {
    const merged = new URLSearchParams({ period, ...(from ? { from } : {}), ...(to ? { to } : {}), ...next });
    if (merged.get("period") !== "custom") { merged.delete("from"); merged.delete("to"); }
    setLocation(`/admin/finance?${merged}`, { replace: true });
  };
  const retry = () => { setResult(null); setAttempt((value) => value + 1); };
  // Figures belonging to another period are never shown under this selection.
  const shown = ready && result?.query === query ? result : null;

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <p className="text-xs font-bold uppercase tracking-wider text-forest">Finance</p>
        <h1 className="text-xl font-bold tracking-tight text-ink">Collections and coverage</h1>
        <p className="text-sm text-helper">All colleges. The college selector above does not apply to these figures.</p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm font-medium text-ink">
          <span className="block">Period</span>
          <select aria-label="Period" className="h-9 rounded-md border border-input bg-white px-3" value={period} onChange={(event) => update({ period: event.target.value })}>
            {PERIODS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {period === "custom" && (
          <>
            <label className="space-y-1 text-sm font-medium text-ink">
              <span className="block">From</span>
              <Input type="date" value={from} onChange={(event) => update({ from: event.target.value })} />
            </label>
            <label className="space-y-1 text-sm font-medium text-ink">
              <span className="block">To</span>
              <Input type="date" value={to} onChange={(event) => update({ to: event.target.value })} />
            </label>
          </>
        )}
      </div>

      {!ready && <p className="text-sm text-helper">Choose both dates to see figures.</p>}
      {ready && !shown && <p role="status" className="text-sm text-helper">Loading finance figures…</p>}
      {shown?.error && <LoadError title="Finance data could not be loaded. No figures are shown." message={shown.error} onRetry={retry} />}
      {shown?.data && (
        <>
          <Report data={shown.data} />
          <Payments key={query} query={query} />
        </>
      )}
    </div>
  );
}
