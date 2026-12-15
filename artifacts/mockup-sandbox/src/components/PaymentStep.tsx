import * as React from "react";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiGet, apiPost } from "@/lib/apiClient";
import { loadRazorpayCheckout, openRazorpayCheckout, type RazorpaySuccessResponse } from "@/lib/razorpayCheckout";

interface CreateOrderResponse {
  orderId: string;
  amountPaise: number;
  currency: string;
  keyId: string;
}

interface Quote {
  currency: string;
  options: { years: number; amountPaise: number; perYearPaise: number }[];
  accessExpiresAt: string | null;
  renewalOpensAt: string | null;
}

type PaymentStepProps = { onPaid: () => void; onExit: () => void } &
  ({ paymentToken: string; accountId?: never } | { paymentToken?: never; accountId: number });

const PAYMENT_WINDOW_TIMEOUT_MS = 15 * 60 * 1000;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function signupAccountId(token: string): number | undefined {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return Number.isSafeInteger(payload.id) ? payload.id : undefined;
  } catch {
    return undefined;
  }
}

function formatAmount(amountPaise: number, currency: string) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(amountPaise / 100);
}

export function PaymentStep({ paymentToken, accountId, onPaid, onExit }: PaymentStepProps) {
  const isRenewal = paymentToken === undefined;
  const base = isRenewal ? "/api/payments/renewal" : "/api/payments";
  const owner = isRenewal ? accountId : signupAccountId(paymentToken);
  const storageKey = owner === undefined ? null : `elogbook-payment-order:${isRenewal ? "renewal" : "signup"}:${owner}`;
  const headers = React.useMemo(() => paymentToken ? { Authorization: `Bearer ${paymentToken}` } : undefined, [paymentToken]);

  const [quote, setQuote] = React.useState<Quote | null>(null);
  const [quoteError, setQuoteError] = React.useState<string | null>(null);
  const [quoteAttempt, setQuoteAttempt] = React.useState(0);
  const [years, setYears] = React.useState(1);
  const [phase, setPhase] = React.useState<"idle" | "checkout" | "verify" | "status">("idle");
  const [error, setError] = React.useState<string | null>(null);
  const [pendingOrder, setPendingOrder] = React.useState(() => storageKey ? sessionStorage.getItem(storageKey) : null);
  const timeout = React.useRef<number | undefined>(undefined);
  const mounted = React.useRef(false);

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(timeout.current);
    };
  }, []);

  React.useEffect(() => {
    const controller = new AbortController();
    apiGet<Quote>(`${base}/quote`, { headers, signal: controller.signal }).then(setQuote).catch((err: unknown) => {
      if (!controller.signal.aborted) setQuoteError(err instanceof Error ? err.message : "Could not load subscription prices.");
    });
    return () => controller.abort();
  }, [base, headers, quoteAttempt]);

  function forgetOrder() {
    if (storageKey) sessionStorage.removeItem(storageKey);
    setPendingOrder(null);
  }

  async function checkStatus() {
    if (!pendingOrder) return;
    setPhase("status");
    setError(null);
    try {
      const { status } = await apiGet<{ status: string }>(`${base}/status/${encodeURIComponent(pendingOrder)}`, { headers });
      if (!mounted.current) return;
      if (status === "paid") {
        forgetOrder();
        onPaid();
      } else {
        setError("Payment is still unconfirmed. Check again before making another payment.");
      }
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : "Could not check payment status.");
    } finally {
      if (mounted.current) setPhase("idle");
    }
  }

  async function verify(response: RazorpaySuccessResponse, orderId: string) {
    window.clearTimeout(timeout.current);
    setPhase("verify");
    setError(null);
    try {
      const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = response;
      await apiPost(`${base}/verify`, { razorpay_order_id, razorpay_payment_id, razorpay_signature }, { headers });
      if (!mounted.current) return;
      forgetOrder();
      onPaid();
    } catch {
      if (mounted.current) setPendingOrder(orderId);
    } finally {
      if (mounted.current) setPhase("idle");
    }
  }

  async function pay() {
    setError(null);
    setPhase("checkout");
    let order: CreateOrderResponse | undefined;
    try {
      await loadRazorpayCheckout();
      if (!mounted.current) return;
      order = await apiPost<CreateOrderResponse>(`${base}/create-order`, { years }, { headers });
      if (!mounted.current) return;
      const orderId = order.orderId;
      let verifying = false;
      let timedOut = false;
      const checkout = openRazorpayCheckout({
        key: order.keyId, amount: order.amountPaise, currency: order.currency, order_id: orderId,
        name: "Gothos Lab Electronic LogBook",
        description: isRenewal ? "Subscription renewal" : "Registration payment",
        handler: (response) => {
          if (!mounted.current || verifying) return;
          verifying = true;
          void verify(response, orderId);
        },
        modal: { ondismiss: () => {
          if (!mounted.current || verifying || timedOut) return;
          window.clearTimeout(timeout.current);
          forgetOrder();
          setPhase("idle");
          setError("Checkout closed. You can try again.");
        } },
      });
      checkout.on("payment.failed", () => {
        if (mounted.current && !verifying && !timedOut) setError("Payment failed. You can try again in the payment window.");
      });
      if (storageKey) sessionStorage.setItem(storageKey, orderId);
      timeout.current = window.setTimeout(() => {
        timedOut = true;
        setPendingOrder(orderId);
        setPhase("idle");
      }, PAYMENT_WINDOW_TIMEOUT_MS);
      checkout.open();
    } catch (err) {
      if (!mounted.current) return;
      window.clearTimeout(timeout.current);
      if (order) forgetOrder();
      setError(err instanceof Error ? err.message : "Could not open checkout.");
      setPhase("idle");
    }
  }

  const selection = quote?.options.find((option) => option.years === years);
  const busy = phase !== "idle";
  const opensAt = quote?.renewalOpensAt ? new Date(quote.renewalOpensAt) : null;
  const tooEarly = opensAt !== null && opensAt.getTime() > Date.now();

  return (
    <main className="medical-grid flex min-h-screen items-center justify-center p-4 md:p-8">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle role="heading" aria-level={1} className="text-2xl">{isRenewal ? "Renew your subscription" : "Complete your payment"}</CardTitle>
          <CardDescription>
            {isRenewal
              ? quote?.accessExpiresAt && <>Current access expires on {dateFormat.format(new Date(quote.accessExpiresAt))}.</>
              : "You can sign in after payment is confirmed and your HOD approves your account."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {pendingOrder && (
            <div role="status" className="rounded-md border border-status-border bg-status p-3 text-sm text-status-foreground">
              Check whether your payment went through before starting another one.
            </div>
          )}
          {error && <p role="alert" className="rounded-md border border-status-border bg-status p-3 text-sm text-status-foreground">{error}</p>}
          {pendingOrder ? (
            <Button className="h-11 w-full" onClick={() => void checkStatus()} disabled={busy}>
              {phase === "status" ? "Checking payment status…" : "Check payment status"}
            </Button>
          ) : quote ? (
            <>
              {tooEarly && <p role="status" className="text-sm text-soft-ink">Renewal opens on {dateFormat.format(opensAt)}.</p>}
              <fieldset disabled={busy || tooEarly} className="space-y-2">
                <legend className="mb-2 text-sm font-semibold text-ink">Subscription length</legend>
                {quote.options.map((option) => (
                  <label key={option.years} className="flex min-h-11 items-center gap-3 rounded-lg border border-line-soft px-3 py-2 has-checked:border-forest">
                    <input type="radio" name="subscription-years" checked={years === option.years}
                      onChange={() => setYears(option.years)} className="size-4 accent-forest" />
                    <span>{option.years} {option.years === 1 ? "year" : "years"}</span>
                    <span className="ml-auto text-right"><span className="block font-semibold tabular-nums">{formatAmount(option.amountPaise, quote.currency)}</span>
                      <span className="block text-xs text-soft-ink">{formatAmount(option.perYearPaise, quote.currency)} a year</span></span>
                  </label>
                ))}
              </fieldset>
              <Button type="button" className="h-11 w-full" onClick={() => void pay()} disabled={busy || tooEarly || !selection}>
                {busy && <Loader2 aria-hidden className="mr-2 h-4 w-4 motion-safe:animate-spin" />}
                {phase === "verify" ? "Confirming payment…" : busy ? "Checkout open…" :
                  selection ? `Pay ${formatAmount(selection.amountPaise, quote.currency)}` : "Pay"}
              </Button>
            </>
          ) : quoteError ? (
            <>
              <p role="alert" className="text-sm text-status-foreground">{quoteError}</p>
              <Button variant="outline" className="w-full" onClick={() => { setQuoteError(null); setQuoteAttempt((value) => value + 1); }}>
                Retry loading prices
              </Button>
            </>
          ) : <p role="status" className="text-sm text-soft-ink">Loading subscription prices…</p>}
          <Button type="button" variant="ghost" className="w-full" onClick={onExit} disabled={busy}>
            <ArrowLeft aria-hidden className="mr-2 h-4 w-4" /> {isRenewal ? "Back to logbook" : "Back to sign in"}
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
