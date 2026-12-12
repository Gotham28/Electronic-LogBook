import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { pickNextStep } from "@/lib/next-step";
import { MOBILE_ADD_LOG_EVENT } from "@/lib/mobile-ui";

type ProgressGap = { label: string; verified: number; target: number };
type GapsState = { gaps: ProgressGap[] } | { error: string } | null;

export function MochiCoachCard({ gaps, onRetry }: { gaps: GapsState; onRetry: () => void }) {
  const hasError = Boolean(gaps && "error" in gaps);
  const nextStep = gaps && "gaps" in gaps ? pickNextStep(gaps.gaps) : null;
  const base = import.meta.env.BASE_URL;
  return (
    <section className="relative overflow-visible rounded-[24px] bg-sage p-5 pr-28 text-ink shadow-sm md:hidden" aria-label="Mochi coaching">
      {!hasError && <img src={`${base}mochi/${!gaps || nextStep ? "clipboard" : "celebrate"}.png`} alt="" className="absolute -right-1 -top-5 h-24 w-24 object-contain" />}
      <p className="text-xs font-semibold uppercase tracking-[.12em] text-forest">Mochi</p>
      {!gaps ? (
        <p role="status" className="mt-2 text-sm font-medium">Loading your targets…</p>
      ) : "error" in gaps ? (
        <div className="mt-2">
          <MochiFetchError compact title="Unable to load shortfall breakdown" message={gaps.error} onRetry={onRetry} scope="dashboard-coach" />
        </div>
      ) : !nextStep ? (
        <p className="mt-2 text-sm font-semibold">Nothing due right now</p>
      ) : (
        <>
          <p className="mt-2 text-sm font-semibold">{nextStep.message}</p>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1">
            <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-full bg-forest px-4 text-sm font-semibold text-white" onClick={() => window.dispatchEvent(new CustomEvent(MOBILE_ADD_LOG_EVENT, { detail: { action: nextStep.action } }))}>
              {nextStep.button}<ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <Link href="/mochi" className="inline-flex min-h-11 items-center text-sm font-semibold text-forest underline underline-offset-2">Ask Mochi</Link>
          </div>
        </>
      )}
      {gaps && "error" in gaps && <Link href="/mochi" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-forest underline underline-offset-2">Ask Mochi</Link>}
    </section>
  );
}
