import type { CSSProperties } from "react";
import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { pickNextStep } from "@/lib/next-step";
import { MOBILE_ADD_LOG_EVENT } from "@/lib/mobile-ui";

type ProgressGap = { label: string; verified: number; target: number };
type GapsState = { gaps: ProgressGap[] } | { error: string } | null;

export function MochiCoachCard({ completion, gaps, onRetry }: { completion: number | null; gaps: GapsState; onRetry: () => void }) {
  const error = gaps && "error" in gaps ? gaps.error : null;
  const nextStep = gaps && "gaps" in gaps ? pickNextStep(gaps.gaps) : null;
  const pose = !gaps || nextStep ? "clipboard" : "celebrate";
  const base = import.meta.env.BASE_URL;
  return (
    <section className="fp-feature fp-home-coach md:hidden" aria-label="Mochi coaching">
      {error === null && (
        <img
          key={pose}
          src={`${base}fresh/mochi-${pose}.png`}
          alt=""
          className="fp-home-coach-mochi"
          onError={({ currentTarget: img }) => {
            const fallback = `${base}mochi/${pose}.png`;
            if (img.getAttribute("src") === fallback) img.hidden = true;
            else img.src = fallback;
          }}
        />
      )}
      <div className={error === null ? "fp-home-coach-copy" : undefined}>
        <h2 className="fp-home-coach-title">From Mochi</h2>
        {error !== null ? (
          <MochiFetchError compact title="Unable to load shortfall breakdown" message={error} onRetry={onRetry} scope="dashboard-coach" />
        ) : (
          <p className="fp-home-coach-message" role={gaps ? undefined : "status"}>
            {gaps ? nextStep?.message ?? "Nothing due right now" : "Loading your targets…"}
          </p>
        )}
      </div>
      {completion !== null && (
        <div className="fp-home-completion">
          <p>Overall completion</p>
          <div
            className="fp-progress fp-home-progress"
            role="progressbar"
            aria-label="Overall completion"
            aria-valuenow={completion}
            style={{ "--fp-progress": `${completion}%` } as CSSProperties}
          >
            <span aria-hidden="true">{completion}%</span>
          </div>
        </div>
      )}
      {(nextStep || error !== null) && (
        <div className="fp-home-coach-actions">
          {nextStep && (
            <button type="button" className="fp-btn" onClick={() => window.dispatchEvent(new CustomEvent(MOBILE_ADD_LOG_EVENT, { detail: { action: nextStep.action } }))}>
              {nextStep.button}<ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          <Link href="/mochi" className="fp-home-link">Ask Mochi</Link>
        </div>
      )}
    </section>
  );
}
